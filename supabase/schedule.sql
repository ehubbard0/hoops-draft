-- Swaps in a fresh schedule all at once. Run after injuries.sql, and before the sync script that calls it goes live.
-- If anything goes wrong, the old schedule stays as it was, and nobody ever sees a half-loaded one.
create or replace function public.replace_schedule(p_from date, p_games jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if p_from is null or coalesce(jsonb_array_length(p_games), 0) = 0 then raise exception 'No games to load'; end if;
  delete from team_games where game_date >= p_from;
  insert into team_games(game_id, team, opponent, game_date, site, starts_at)
    select game_id, team, opponent, game_date, site, starts_at
    from jsonb_to_recordset(p_games) x(game_id bigint, team text, opponent text, game_date date, site text, starts_at timestamptz)
    on conflict (game_id, team) do update set opponent = excluded.opponent, game_date = excluded.game_date, site = excluded.site, starts_at = excluded.starts_at;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.replace_schedule from public, anon, authenticated;
grant execute on function public.replace_schedule to service_role;
