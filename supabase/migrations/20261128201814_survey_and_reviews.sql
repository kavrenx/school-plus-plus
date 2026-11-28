begin;

create schema schoolpp_surveys;
revoke all on schema schoolpp_surveys from public, anon, authenticated;

create table schoolpp_surveys.settings (
  id boolean primary key default true check (id),
  invitation_enabled boolean not null default true
);
insert into schoolpp_surveys.settings default values;

create table schoolpp_surveys.responses (
  id uuid primary key,
  version text not null check (version = '2026-11-28-v3'),
  identity_key text not null,
  submitted_by uuid not null references auth.users(id) on delete cascade,
  participant jsonb not null,
  answers jsonb not null,
  completed_at timestamptz not null default now(),
  thanks_claimed boolean not null default false,
  review_hidden boolean not null default false,
  review_deleted boolean not null default false,
  unique (version, identity_key)
);
create index survey_responses_public_idx on schoolpp_surveys.responses (completed_at desc)
  where not review_hidden and not review_deleted;
alter table schoolpp_surveys.settings enable row level security;
alter table schoolpp_surveys.responses enable row level security;
revoke all on all tables in schema schoolpp_surveys from public, anon, authenticated;

-- Identity comes from the caller's existing diary/device access, never a submitted profile ID or name.
create function schoolpp_surveys.actor()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_owner_id uuid;
  snapshot jsonb;
  student_ids text[];
  identity text;
  label text;
  profile jsonb;
begin
  if auth.uid() is null then raise exception 'SURVEY_AUTH_REQUIRED' using errcode='42501'; end if;
  select link.owner_id into v_owner_id from public.diary_device_links link
    where link.member_id=auth.uid() and link.revoked_at is null;
  v_owner_id := coalesce(v_owner_id, auth.uid());
  select payload into snapshot from public.diary_snapshots
    where diary_snapshots.owner_id=v_owner_id and source='e-schools.by';
  identity := 'guest:' || auth.uid()::text;
  if snapshot is not null then
    select student_key into student_ids from schoolpp_admin.snapshot_identity(snapshot);
    identity := case when student_ids is not null then 'student:' || md5(student_ids::text)
      else 'owner:' || v_owner_id::text end;
    label := nullif(trim(snapshot #>> '{profile,label}'), '');
    if label is null then
      select nullif(trim(page.value #>> '{studentIdentity,name}'), '') into label
      from jsonb_each(case when jsonb_typeof(snapshot->'pages')='object' then snapshot->'pages' else '{}'::jsonb end) page
      where nullif(trim(page.value #>> '{studentIdentity,name}'), '') is not null
      order by page.value->>'capturedAt' desc nulls last, page.key limit 1;
    end if;
    label := regexp_replace(coalesce(label,''), '\s+', ' ', 'g');
    if split_part(label,' ',1) ~ '^[[:alpha:]][[:alpha:]’''.-]*$'
      and split_part(label,' ',2) ~ '^[[:alpha:]][[:alpha:]’''.-]*$'
      and length(split_part(label,' ',1)) <= 80 and length(split_part(label,' ',2)) <= 80
      and split_part(label,' ',1) not in ('Ученик','Пользователь') then
      profile := jsonb_build_object('id',identity,'synced',true,
        'lastName',split_part(label,' ',1),'firstName',split_part(label,' ',2));
    end if;
  end if;
  return jsonb_build_object('actor',identity,'profile',profile,'userId',auth.uid());
end;
$$;

-- Validate all branches and rebuild an explicit answer envelope on the server.
create function schoolpp_surveys.clean_answers(input jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  result jsonb := '{}'; a jsonb; choices jsonb; status text; q integer;
  q1 text; q8 text; excluded boolean; reason text;
  allowed text[]; maximum integer; txt text;
begin
  if jsonb_typeof(input) is distinct from 'object' or octet_length(input::text)>40000 then
    raise exception 'SURVEY_INVALID_ANSWERS';
  end if;
  q1 := case when input #>> '{1,status}'='answered' then input #>> '{1,choices,0}' end;
  q8 := case when input #>> '{8,status}'='answered' then input #>> '{8,choices,0}' end;
  for q in 1..10 loop
    a := input -> q::text; status := a->>'status';
    excluded := (q between 2 and 6 and (q1 is null or q1='never'))
      or (q in (9,10) and (q8 is null or q8 not in ('tried','regular')));
    if excluded then
      reason := case when (q<7 and q1 is null) then 'missing_q1'
        when (q>8 and q8 is null) then 'missing_q8' else 'not_applicable' end;
      result := result || jsonb_build_object(q::text,jsonb_build_object('status','not_asked','reason',reason));
      continue;
    end if;
    if status='unanswered' and q<>10 then
      result := result || jsonb_build_object(q::text,jsonb_build_object('status','unanswered'));
      continue;
    end if;
    if q in (5,10) then
      if status not in ('answered','empty_optional') or status is null
        or jsonb_typeof(a->'text') is distinct from 'string' then raise exception 'SURVEY_INVALID_ANSWERS'; end if;
      txt := trim(a->>'text');
      if length(txt)>3000 or (q=10 and (txt='' or status<>'answered'
        or jsonb_typeof(a->'rating') is distinct from 'number'
        or (a->>'rating') !~ '^[1-5]$'
        or jsonb_typeof(a->'publishName') is distinct from 'boolean')) then
        raise exception 'SURVEY_INVALID_REVIEW';
      end if;
      result := result || jsonb_build_object(q::text,jsonb_build_object(
        'status',case when txt='' then 'empty_optional' else 'answered' end,'text',txt)
        || case when q=10 then jsonb_build_object('rating',(a->>'rating')::integer,'publishName',(a->>'publishName')::boolean) else '{}'::jsonb end);
      continue;
    end if;
    if status is distinct from 'answered' or jsonb_typeof(a->'choices') is distinct from 'array' then
      raise exception 'SURVEY_INVALID_ANSWERS'; end if;
    choices := a->'choices';
    allowed := case q
      when 1 then array['daily','weekly','rarely','never']
      when 2 then array['phone','desktop','tablet','several']
      when 3 then array['homework','grades','finals','schedule','materials','other']
      when 4 then array['homework','grades','changes','mobile','loading','login','other','none','unsure']
      when 7 then array['subject','average','goal','changes','devices','other','none']
      when 8 then array['unaware','heard','tried','regular']
      else array['1','2','3','4','5','unsure'] end;
    maximum := case q when 3 then 3 when 4 then 9 when 7 then 5 else 1 end;
    if jsonb_array_length(choices) not between 1 and maximum
      or exists(select 1 from jsonb_array_elements(choices) c where jsonb_typeof(c)<>'string' or not ((c#>>'{}')=any(allowed)))
      or (select count(distinct c) from jsonb_array_elements(choices) c)<>jsonb_array_length(choices)
      or (q in (4,7) and jsonb_array_length(choices)>1 and (choices ? 'none' or (q=4 and choices ? 'unsure'))) then
      raise exception 'SURVEY_INVALID_CHOICES';
    end if;
    a := jsonb_build_object('status','answered','choices',choices);
    if choices ? 'other' then
      txt := trim(input #>> array[q::text,'other']);
      if txt is null or length(txt) not between 1 and 3000 then raise exception 'SURVEY_INVALID_OTHER'; end if;
      a := a || jsonb_build_object('other',txt);
    end if;
    result := result || jsonb_build_object(q::text,a);
  end loop;
  return result;
end;
$$;

create function public.get_survey_context()
returns jsonb language sql stable security definer set search_path = '' as $$
  select schoolpp_surveys.actor();
$$;

create function public.get_survey_settings()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('invitationEnabled', invitation_enabled) from schoolpp_surveys.settings where id;
$$;

create function public.get_my_survey_completion()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id',id,'completedAt',completed_at) from schoolpp_surveys.responses
  where identity_key=schoolpp_surveys.actor()->>'actor' and version='2026-11-28-v3';
$$;

create function public.submit_schoolpp_survey(p_record jsonb,p_identity text)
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
  select * into saved from schoolpp_surveys.responses where version='2026-11-28-v3' and identity_key=who->>'actor';
  if found then return jsonb_build_object('id',saved.id,'completedAt',saved.completed_at); end if;
  if exists(select 1 from schoolpp_surveys.responses where id=rid) then raise exception 'SURVEY_ID_CONFLICT'; end if;
  insert into schoolpp_surveys.responses(id,version,identity_key,submitted_by,participant,answers)
    values(rid,'2026-11-28-v3',who->>'actor',auth.uid(),person,cleaned) returning * into saved;
  return jsonb_build_object('id',saved.id,'completedAt',saved.completed_at);
end;
$$;

create function public.claim_survey_thanks(p_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare changed integer;
begin
  update schoolpp_surveys.responses set thanks_claimed=true
  where id=p_id and identity_key=schoolpp_surveys.actor()->>'actor' and not thanks_claimed;
  get diagnostics changed = row_count;
  return changed=1;
end;
$$;

create function public.get_public_schoolpp_reviews()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'author',case when (answers #>> '{10,publishName}')::boolean then participant->>'lastName'||' '||(participant->>'firstName') else 'Аноним' end,
    'text',answers #>> '{10,text}','rating',(answers #>> '{10,rating}')::integer,'completedAt',completed_at)
    order by completed_at desc,id),'[]'::jsonb)
  from (select * from schoolpp_surveys.responses where not review_hidden and not review_deleted
    and answers #>> '{10,status}'='answered' order by completed_at desc,id limit 500) visible;
$$;

create function public.get_admin_schoolpp_surveys()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_schoolpp_admin() then raise exception 'ADMIN_REQUIRED' using errcode='42501'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id',id,'version',version,'surveyId','diary-experience',
    'participant',participant,'answers',answers,'completedAt',completed_at,
    'reviewState',jsonb_build_object('hidden',review_hidden,'deleted',review_deleted)) order by completed_at desc,id),'[]'::jsonb)
    from schoolpp_surveys.responses);
end;
$$;

create function public.set_survey_invitation(p_enabled boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_schoolpp_admin() then raise exception 'ADMIN_REQUIRED' using errcode='42501'; end if;
  update schoolpp_surveys.settings set invitation_enabled=coalesce(p_enabled,false) where id;
end;
$$;

create function public.moderate_schoolpp_review(p_id uuid,p_action text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_schoolpp_admin() then raise exception 'ADMIN_REQUIRED' using errcode='42501'; end if;
  if p_action not in ('hide','show','delete') or p_action is null then raise exception 'SURVEY_INVALID_ACTION'; end if;
  update schoolpp_surveys.responses set
    review_hidden=case p_action when 'hide' then true when 'show' then false else review_hidden end,
    review_deleted=review_deleted or p_action='delete'
    where id=p_id and answers #>> '{10,status}'='answered';
  if not found then raise exception 'REVIEW_NOT_FOUND'; end if;
end;
$$;

revoke all on all functions in schema schoolpp_surveys from public,anon,authenticated;
revoke all on function public.get_survey_context(), public.get_survey_settings(), public.get_my_survey_completion(),
  public.submit_schoolpp_survey(jsonb,text),public.claim_survey_thanks(uuid),public.get_public_schoolpp_reviews(),
  public.get_admin_schoolpp_surveys(),public.set_survey_invitation(boolean),public.moderate_schoolpp_review(uuid,text)
  from public,anon,authenticated;
grant execute on function public.get_survey_settings(),public.get_public_schoolpp_reviews() to anon,authenticated;
grant execute on function public.get_survey_context(),public.get_my_survey_completion(),public.submit_schoolpp_survey(jsonb,text),
  public.claim_survey_thanks(uuid),public.get_admin_schoolpp_surveys(),public.set_survey_invitation(boolean),
  public.moderate_schoolpp_review(uuid,text) to authenticated;

commit;
