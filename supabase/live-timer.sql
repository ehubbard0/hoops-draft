-- Every minute, call the live-scores function if a game is on and it's time to look again. Run after live-feed.sql.
create extension if not exists pg_net;
create extension if not exists pg_cron;

create function public.live_tick() returns void language plpgsql security definer set search_path = public as $$
declare k text;
begin
  if not exists (select 1 from live_due()) then return; end if;
  update live_runs set next_at = now() + interval '50 seconds' where next_at <= now() returning key into k;
  if k is null then return; end if;
  perform net.http_post(
    url := 'https://xqgdfaobgkbdhpdrboia.supabase.co/functions/v1/live-scores',
    headers := jsonb_build_object('x-live-key', k, 'content-type', 'application/json'),
    body := '{}'::jsonb, timeout_milliseconds := 50000);
end $$;
revoke execute on function public.live_tick() from public, anon, authenticated;

select cron.schedule('live-scores', '* * * * *', 'select public.live_tick()');
