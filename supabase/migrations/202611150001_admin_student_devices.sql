begin;

create schema schoolpp_admin;
revoke all on schema schoolpp_admin from public, anon, authenticated;

create table schoolpp_admin.student_syncs (
  owner_id uuid not null,
  source text not null,
  student_key text[],
  mobile_at timestamptz,
  desktop_at timestamptz,
  primary key (owner_id, source),
  foreign key (owner_id, source) references public.diary_snapshots on delete cascade
);

alter table schoolpp_admin.student_syncs enable row level security;
revoke all on schoolpp_admin.student_syncs from public, anon, authenticated;

create function schoolpp_admin.snapshot_identity(payload jsonb)
returns table (student_key text[], device text)
language sql
immutable
set search_path = ''
as $$
  select (
    select case when count(distinct ids) = 1 then array[min(ids[1]), min(ids[2])] end
    from jsonb_each(case when jsonb_typeof(payload -> 'network') = 'object'
      then payload -> 'network' else '{}'::jsonb end) as record
    cross join lateral (
      select regexp_match(record.value ->> 'url',
        '^(?:https://diary\.e-schools\.by)?/api/v1/education/diary/schools/([^/?#]+)/classes/[^/?#]+/students/([^/?#]+)(?:/|\?|$)') as ids
      union all
      select regexp_match(record.value ->> 'url',
        '^(?:https://diary\.e-schools\.by)?/api/v1/education/diary/schools/([^/?#]+)/students/([^/?#]+)/classes(?:/|\?|$)') as ids
    ) as matched
    where record.value ->> 'status' ~ '^2[0-9]{2}$' and ids is not null
  ), case
    when payload #>> '{import,transport}' in ('userscript', 'ios-shortcut', 'android')
      then 'mobile'
    when payload #>> '{import,transport}' is null and exists (
      select 1 from jsonb_each(case when jsonb_typeof(payload -> 'pages') = 'object'
        then payload -> 'pages' else '{}'::jsonb end) as page
      where page.value ->> 'kind' = 'diary'
        and page.value ->> 'route' like '/%'
        and page.value ->> 'url' like 'https://diary.e-schools.by/%'
    ) then 'desktop'
  end;
$$;

create function schoolpp_admin.stamp_student_sync()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into schoolpp_admin.student_syncs as prior (owner_id, source, student_key, mobile_at, desktop_at)
  select new.owner_id, new.source, identity.student_key,
    case when identity.device = 'mobile' then new.updated_at end,
    case when identity.device = 'desktop' then new.updated_at end
  from schoolpp_admin.snapshot_identity(new.payload) as identity
  on conflict (owner_id, source) do update set
    student_key = excluded.student_key,
    mobile_at = coalesce(excluded.mobile_at, case when prior.student_key = excluded.student_key then prior.mobile_at end),
    desktop_at = coalesce(excluded.desktop_at, case when prior.student_key = excluded.student_key then prior.desktop_at end);
  return new;
end;
$$;

revoke all on function schoolpp_admin.snapshot_identity(jsonb), schoolpp_admin.stamp_student_sync()
  from public, anon, authenticated;

create trigger diary_snapshot_student_sync
  after insert or update of payload on public.diary_snapshots
  for each row execute function schoolpp_admin.stamp_student_sync();

insert into schoolpp_admin.student_syncs (owner_id, source, student_key, mobile_at, desktop_at)
select snapshot.owner_id, snapshot.source, identity.student_key,
  case when identity.device = 'mobile' then snapshot.updated_at end,
  case when identity.device = 'desktop' then snapshot.updated_at end
from public.diary_snapshots as snapshot
cross join lateral schoolpp_admin.snapshot_identity(snapshot.payload) as identity;

create or replace function public.get_admin_registered_students()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_schoolpp_admin() then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;

  return (
    with candidates as (
      select sync.owner_id, labels.name, labels.class_name, snapshot.updated_at,
        coalesce(sync.student_key, array[sync.owner_id::text]) as student_key,
        max(sync.mobile_at) over student as mobile_at,
        max(sync.desktop_at) over student as desktop_at
      from schoolpp_admin.student_syncs as sync
      join public.diary_snapshots as snapshot using (owner_id, source)
      cross join lateral (
        with pages as (
          select entry.key, entry.value ->> 'capturedAt' as captured_at,
            coalesce(nullif(trim(entry.value #>> '{studentIdentity,name}'), ''),
            nullif(trim(entry.value #>> '{profile,label}'), '')) as name,
            nullif(trim(entry.value #>> '{studentIdentity,classTitle}'), '') as class_name
          from jsonb_each(case when jsonb_typeof(snapshot.payload -> 'pages') = 'object'
            then snapshot.payload -> 'pages' else '{}'::jsonb end) as entry
        )
        select coalesce(nullif(trim(snapshot.payload #>> '{profile,label}'), ''), (
          select name from pages where name is not null order by captured_at desc nulls last, key limit 1
        )) as name, (
          select class_name from pages where class_name is not null order by captured_at desc nulls last, key limit 1
        ) as class_name
      ) as labels
      window student as (partition by coalesce(sync.student_key, array[sync.owner_id::text]))
    ), registered as (
      select distinct on (student_key) name, class_name, updated_at, mobile_at, desktop_at
      from candidates
      where name is not null and class_name is not null
      order by student_key, updated_at desc, owner_id
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'name', name,
      'className', class_name,
      'updatedAt', updated_at,
      'mobileUpdatedAt', mobile_at,
      'desktopUpdatedAt', desktop_at
    ) order by updated_at desc, name), '[]'::jsonb)
    from registered
  );
end;
$$;

revoke all on function public.get_admin_registered_students() from public, anon;
grant execute on function public.get_admin_registered_students() to authenticated;

commit;
