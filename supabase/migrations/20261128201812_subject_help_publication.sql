begin;

alter table public.site_settings
  add column subject_help_revision integer not null default 0 check (subject_help_revision >= 0),
  add column subject_help_show_now boolean not null default false;

create or replace function public.get_public_site_status()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'maintenanceEnabled', settings.maintenance_enabled,
    'updatedAt', settings.updated_at,
    'subjectHelp', jsonb_build_object(
      'revision', settings.subject_help_revision,
      'showNow', settings.subject_help_show_now
    )
  )
  from public.site_settings settings
  where settings.id = true;
$$;

create function public.publish_subject_help(p_show_now boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  result jsonb;
begin
  if not public.is_schoolpp_admin() then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;

  update public.site_settings
  set subject_help_revision = subject_help_revision + 1,
      subject_help_show_now = coalesce(p_show_now, false)
  where id = true
  returning jsonb_build_object(
    'revision', subject_help_revision,
    'showNow', subject_help_show_now
  ) into result;
  return result;
end;
$$;

revoke all on function public.publish_subject_help(boolean) from public, anon;
grant execute on function public.publish_subject_help(boolean) to authenticated;

commit;
