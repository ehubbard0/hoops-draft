-- Starts the GitHub jobs on time, because GitHub's own timer can run hours late. Run after live-timer.sql.
-- First deploy functions/start-job (JWT checks off) and save a GitHub key as the function secret GITHUB_KEY.
-- The key only needs "Actions: read and write" on hoops-draft and heave-backups.

-- The password the database uses to call the function. Nobody can read it from the site.
create table public.job_timer (
  one boolean primary key default true check (one),
  key text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
);
alter table public.job_timer enable row level security;
revoke all on public.job_timer from anon, authenticated, service_role;
insert into public.job_timer default values;

create function public.timer_key_ok(p_key text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from job_timer where key = p_key)
$$;
create function public.start_job(p_job text) returns bigint language sql security definer set search_path = public as $$
  select net.http_post(
    url := 'https://xqgdfaobgkbdhpdrboia.supabase.co/functions/v1/start-job',
    headers := jsonb_build_object('x-timer-key', key, 'content-type', 'application/json'),
    body := jsonb_build_object('job', p_job), timeout_milliseconds := 30000) from job_timer
$$;
revoke execute on function public.timer_key_ok, public.start_job from public, anon, authenticated;
grant execute on function public.timer_key_ok to service_role;

-- Final scores every half hour, only while a game we're waiting on should be over. The morning sync at 5:17 AM and the backup at 3:37 AM, Eastern.
select cron.schedule('start-finals', '12,42 17-23,0-7 * * *', 'select public.start_job(''finals'') where cardinality(public.finals_due()) > 0');
select cron.schedule('start-morning', '17 10 * * *', 'select public.start_job(''morning'')');
select cron.schedule('start-backup', '37 8 * * *', 'select public.start_job(''backup'')');
