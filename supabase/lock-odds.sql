-- Lock or wait: what waiting is worth, checked against this season's box scores. Run after lock-in.sql. Safe to run again.
-- A player's usual next game is their projection, pulled down a little for the biggest averages, because those cool off. Games swing by about
-- twice the square root of the average. Robots, reminders and Fill my starters all use this. docs/lockin.js has the same sum in rideValue.
create or replace function public.ride_value(p_proj numeric, p_left int) returns numeric language sql immutable set search_path = public as $$
  select case when p_left > 0 then round(least(p_proj, 5.6 + 0.75 * p_proj) + (array[0, 0.4, 0.63, 0.79])[least(p_left, 4)] * 2 * sqrt(greatest(p_proj, 1)), 1) else 0 end $$;
