begin;

alter table public.site_settings
  add column subject_help_include_seen boolean not null default false;

create or replace function public.get_public_site_status()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'maintenanceEnabled', settings.maintenance_enabled,
    'updatedAt', settings.updated_at,
    'subjectHelp', jsonb_build_object(
      'revision', settings.subject_help_revision,
      'showNow', settings.subject_help_show_now,
      'includeSeen', settings.subject_help_include_seen
    )
  ) from public.site_settings settings where settings.id = true;
$$;

create function public.publish_subject_help(p_show_now boolean, p_include_seen boolean)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare result jsonb;
begin
  if not public.is_schoolpp_admin() then
    raise exception 'ADMIN_REQUIRED' using errcode = '42501';
  end if;
  update public.site_settings
  set subject_help_revision = subject_help_revision + 1,
      subject_help_show_now = coalesce(p_show_now, false),
      subject_help_include_seen = coalesce(p_include_seen, false)
  where id = true
  returning jsonb_build_object('revision', subject_help_revision,
    'showNow', subject_help_show_now, 'includeSeen', subject_help_include_seen)
  into result;
  return result;
end;
$$;

-- The one-argument RPC remains available to existing admin clients.
create or replace function public.publish_subject_help(p_show_now boolean)
returns jsonb language sql security definer set search_path = ''
as $$ select public.publish_subject_help(p_show_now, true); $$;

revoke all on function public.publish_subject_help(boolean, boolean) from public, anon;
grant execute on function public.publish_subject_help(boolean, boolean) to authenticated;
revoke all on function public.publish_subject_help(boolean) from public, anon;
grant execute on function public.publish_subject_help(boolean) to authenticated;

commit;
