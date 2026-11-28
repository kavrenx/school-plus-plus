begin;

alter table schoolpp_surveys.responses
  add column review_text_override text check (length(trim(review_text_override)) between 1 and 3000),
  add column review_account jsonb,
  add column review_linked_at timestamptz,
  add column review_revision bigint not null default 0 check (review_revision >= 0),
  add column review_edited_at timestamptz,
  add column review_edited_by uuid;
create index survey_review_account_idx on schoolpp_surveys.responses(version,(review_account->>'id'));

-- Thanks belong to the pupil/version, so replacement or unlinking cannot show them twice.
create table schoolpp_surveys.thanks (
  identity_key text not null,
  version text not null,
  primary key(identity_key,version)
);
alter table schoolpp_surveys.thanks enable row level security;
revoke all on schoolpp_surveys.thanks from public,anon,authenticated;
insert into schoolpp_surveys.thanks(identity_key,version)
  select identity_key,version from schoolpp_surveys.responses where thanks_claimed;

-- An account means the existing source pupil identity, which can have several browser owners.
create function schoolpp_surveys.review_accounts()
returns table(profile_key text, name text, class_name text)
language sql stable security definer set search_path = '' as $$
  with candidates as (
    select case when identity.student_key is not null then 'student:'||md5(identity.student_key::text)
      else 'owner:'||snapshot.owner_id::text end as profile_key,
      regexp_replace(coalesce(nullif(trim(snapshot.payload #>> '{profile,label}'),''), labels.name),'\s+',' ','g') as label,
      labels.class_name, snapshot.updated_at
    from public.diary_snapshots snapshot
    cross join lateral schoolpp_admin.snapshot_identity(snapshot.payload) identity
    left join lateral (
      select page.value #>> '{studentIdentity,name}' as name, page.value #>> '{studentIdentity,classTitle}' as class_name
      from jsonb_each(case when jsonb_typeof(snapshot.payload->'pages')='object' then snapshot.payload->'pages' else '{}'::jsonb end) page
      where page.value #>> '{studentIdentity,name}' is not null
      order by page.value->>'capturedAt' desc nulls last,page.key limit 1
    ) labels on true
    where snapshot.source='e-schools.by'
  )
  select distinct on (profile_key) profile_key,split_part(label,' ',1)||' '||split_part(label,' ',2) as name,class_name
  from candidates
  where split_part(label,' ',1) ~ '^[[:alpha:]][[:alpha:]’''.-]*$'
    and split_part(label,' ',2) ~ '^[[:alpha:]][[:alpha:]’''.-]*$'
    and split_part(label,' ',1) not in ('Ученик','Пользователь')
  order by profile_key,updated_at desc,name;
$$;

-- Explicit assignment chooses the displayed review; older research answers stay intact.
create function schoolpp_surveys.review_winners()
returns table(id uuid) language sql stable security definer set search_path = '' as $$
  select distinct on (coalesce(review_account->>'id',participant->>'profileId',identity_key)) id
  from schoolpp_surveys.responses where answers #>> '{10,status}'='answered'
  order by coalesce(review_account->>'id',participant->>'profileId',identity_key),
    review_linked_at desc nulls last,completed_at desc,id desc;
$$;

create or replace function public.get_my_survey_completion()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id',id,'completedAt',completed_at) from schoolpp_surveys.responses
  where version='2026-11-28-v3' and (identity_key=schoolpp_surveys.actor()->>'actor'
    or review_account->>'id'=schoolpp_surveys.actor()->>'actor')
  order by review_linked_at desc nulls last,completed_at desc,id desc limit 1;
$$;

create or replace function public.claim_survey_thanks(p_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare identity text; changed integer;
begin
  identity := schoolpp_surveys.actor()->>'actor';
  if not exists(select 1 from schoolpp_surveys.responses where id=p_id and
    (identity_key=identity or (review_account->>'id'=identity and id=(public.get_my_survey_completion()->>'id')::uuid))) then
    return false;
  end if;
  insert into schoolpp_surveys.thanks(identity_key,version) values(identity,'2026-11-28-v3') on conflict do nothing;
  get diagnostics changed = row_count;
  if changed=1 then
    update schoolpp_surveys.responses set thanks_claimed=true where identity_key=identity and version='2026-11-28-v3';
  end if;
  return changed=1;
end;
$$;

create or replace function public.submit_schoolpp_survey(p_record jsonb,p_identity text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare who jsonb; person jsonb; cleaned jsonb; saved schoolpp_surveys.responses; rid uuid;
begin
  who := schoolpp_surveys.actor();
  if p_identity is distinct from who->>'actor' then raise exception 'SURVEY_IDENTITY_CHANGED' using errcode='42501'; end if;
  if p_record->>'surveyId' is distinct from 'diary-experience' or p_record->>'version' is distinct from '2026-11-28-v3'
    or octet_length(p_record::text)>45000 then raise exception 'SURVEY_INVALID_VERSION'; end if;
  rid := (p_record->>'id')::uuid;
  if rid is null then raise exception 'SURVEY_INVALID_ID'; end if;
  person := who->'profile';
  if person is not null and person<>'null'::jsonb then
    person := jsonb_build_object('profileId',who->>'actor','nameSource','profile',
      'lastName',person->>'lastName','firstName',person->>'firstName');
  else
    person := jsonb_build_object('profileId',null,'nameSource','manual',
      'lastName',trim(p_record #>> '{participant,lastName}'),'firstName',trim(p_record #>> '{participant,firstName}'));
    if coalesce(person->>'lastName','') !~ '^[[:alpha:]][[:alpha:] .’''-]*$'
      or coalesce(person->>'firstName','') !~ '^[[:alpha:]][[:alpha:] .’''-]*$'
      or length(person->>'lastName')>80 or length(person->>'firstName')>80 then raise exception 'SURVEY_INVALID_NAME'; end if;
  end if;
  cleaned := schoolpp_surveys.clean_answers(p_record->'answers');
  perform pg_advisory_xact_lock(hashtextextended('survey:'||(who->>'actor'),0));
  select * into saved from schoolpp_surveys.responses where version='2026-11-28-v3'
    and (identity_key=who->>'actor' or review_account->>'id'=who->>'actor')
    order by review_linked_at desc nulls last,completed_at desc,id desc limit 1;
  if found then return jsonb_build_object('id',saved.id,'completedAt',saved.completed_at); end if;
  if exists(select 1 from schoolpp_surveys.responses where id=rid) then raise exception 'SURVEY_ID_CONFLICT'; end if;
  insert into schoolpp_surveys.responses(id,version,identity_key,submitted_by,participant,answers)
    values(rid,'2026-11-28-v3',who->>'actor',auth.uid(),person,cleaned) returning * into saved;
  return jsonb_build_object('id',saved.id,'completedAt',saved.completed_at);
end;
$$;

create function public.get_review_link_accounts()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_schoolpp_admin() then raise exception 'ADMIN_REQUIRED' using errcode='42501'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id',profile_key,'name',name,'className',class_name) order by name,profile_key),'[]'::jsonb)
    from schoolpp_surveys.review_accounts());
end;
$$;

create function public.edit_schoolpp_review(p_id uuid,p_text text,p_expected_revision bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare lock_key text;
begin
  if not public.is_schoolpp_admin() then raise exception 'ADMIN_REQUIRED' using errcode='42501'; end if;
  if p_text is null or length(trim(p_text)) not between 1 and 3000 then raise exception 'REVIEW_INVALID_TEXT'; end if;
  select coalesce(review_account->>'id',participant->>'profileId',identity_key) into lock_key
    from schoolpp_surveys.responses where id=p_id;
  if lock_key is not null then perform pg_advisory_xact_lock(hashtextextended('survey:'||lock_key,0)); end if;
  update schoolpp_surveys.responses set review_text_override=trim(p_text),
    review_revision=review_revision+1,review_edited_at=now(),review_edited_by=auth.uid()
  where id=p_id and not review_deleted and answers #>> '{10,status}'='answered' and review_revision=p_expected_revision
    and id in(select id from schoolpp_surveys.review_winners());
  if not found then raise exception 'REVIEW_CHANGED'; end if;
end;
$$;

create function public.link_schoolpp_review(p_id uuid,p_profile_key text,p_expected_revision bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare account jsonb; prior schoolpp_surveys.responses; lock_key text;
begin
  if not public.is_schoolpp_admin() then raise exception 'ADMIN_REQUIRED' using errcode='42501'; end if;
  select * into prior from schoolpp_surveys.responses where id=p_id;
  for lock_key in select distinct k from unnest(array[prior.review_account->>'id',p_profile_key]) k where k is not null order by k loop
    perform pg_advisory_xact_lock(hashtextextended('survey:'||lock_key,0));
  end loop;
  if p_profile_key is not null then
    select jsonb_build_object('id',profile_key,'name',name,'className',class_name) into account
      from schoolpp_surveys.review_accounts() where profile_key=p_profile_key;
    if account is null then raise exception 'REVIEW_ACCOUNT_NOT_FOUND'; end if;
  end if;
  update schoolpp_surveys.responses set review_account=account,review_revision=review_revision+1,
    review_linked_at=case when account is not null then clock_timestamp() end
  where id=p_id and not review_deleted and answers #>> '{10,status}'='answered'
    and participant->>'profileId' is null and review_revision=p_expected_revision;
  if not found then raise exception 'REVIEW_CHANGED'; end if;
end;
$$;

create or replace function public.get_public_schoolpp_reviews()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'author',case when (answers #>> '{10,publishName}')::boolean then coalesce(review_account->>'name',participant->>'lastName'||' '||(participant->>'firstName')) else 'Аноним' end,
    'text',coalesce(review_text_override,answers #>> '{10,text}'),'rating',(answers #>> '{10,rating}')::integer,'completedAt',completed_at)
    order by completed_at desc,id),'[]'::jsonb)
  from (select r.* from schoolpp_surveys.responses r join schoolpp_surveys.review_winners() winners using(id) where not review_hidden and not review_deleted
    and answers #>> '{10,status}'='answered' order by completed_at desc,id limit 500) visible;
$$;

create or replace function public.get_admin_schoolpp_surveys()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_schoolpp_admin() then raise exception 'ADMIN_REQUIRED' using errcode='42501'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id',id,'version',version,'surveyId','diary-experience',
    'participant',participant,'answers',answers,'completedAt',completed_at,
    'reviewState',jsonb_build_object('hidden',review_hidden,'deleted',review_deleted,'revision',review_revision,
      'textOverride',review_text_override,'linkedProfile',review_account,'editedAt',review_edited_at,
      'replaced',answers #>> '{10,status}'='answered' and id not in(select id from schoolpp_surveys.review_winners()))) order by completed_at desc,id),'[]'::jsonb)
    from schoolpp_surveys.responses);
end;
$$;

-- Keep the existing visibility/deletion RPC compatible, while invalidating stale editing dialogs.
create or replace function public.moderate_schoolpp_review(p_id uuid,p_action text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_schoolpp_admin() then raise exception 'ADMIN_REQUIRED' using errcode='42501'; end if;
  if p_action not in ('hide','show','delete') or p_action is null then raise exception 'SURVEY_INVALID_ACTION'; end if;
  update schoolpp_surveys.responses set
    review_hidden=case p_action when 'hide' then true when 'show' then false else review_hidden end,
    review_deleted=review_deleted or p_action='delete',review_revision=review_revision+1
    where id=p_id and answers #>> '{10,status}'='answered';
  if not found then raise exception 'REVIEW_NOT_FOUND'; end if;
end;
$$;

revoke all on function schoolpp_surveys.review_accounts() from public,anon,authenticated;
revoke all on function schoolpp_surveys.review_winners() from public,anon,authenticated;
revoke all on function public.get_review_link_accounts(),public.edit_schoolpp_review(uuid,text,bigint),
  public.link_schoolpp_review(uuid,text,bigint) from public,anon,authenticated;
grant execute on function public.get_review_link_accounts(),public.edit_schoolpp_review(uuid,text,bigint),
  public.link_schoolpp_review(uuid,text,bigint) to authenticated;

commit;
