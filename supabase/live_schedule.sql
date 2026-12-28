-- Every 2 minutes, if a game that matters is on, ask the live-scores function to update it.
-- Change the address below if you run your own copy.
create extension if not exists pg_cron;
create extension if not exists pg_net;

create function public.live_tick() returns void language plpgsql security definer set search_path = public as $$
begin
  -- A game we lost track of shouldn't look live forever.
  update live_games set state = 'post' where state = 'in' and updated_at < now() - interval '3 hours';
  if exists (select 1 from live_due()) then
    perform net.http_post(url := 'https://xqgdfaobgkbdhpdrboia.supabase.co/functions/v1/live-scores',
      headers := jsonb_build_object('x-live-key', (select key from live_runs)), body := '{}'::jsonb, timeout_milliseconds := 60000);
  end if;
end $$;
revoke execute on function public.live_tick() from public, anon, authenticated;
select cron.schedule('live-scores', '*/2 * * * *', 'select public.live_tick()');
