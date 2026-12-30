-- Injury tags, marked by hand. Run after collection.sql.
-- ESPN's college feed has a place for injuries but leaves it empty, so there's nothing to load.

create table public.injuries (
  player_id bigint primary key references public.players(id) on delete cascade,
  status text not null check (status in ('out', 'questionable')),
  note text not null default '' check (length(note) <= 80),
  marked_at timestamptz not null default now()
);
alter table public.injuries enable row level security;
create policy read_all on public.injuries for select using (true);
revoke all on public.injuries from anon, authenticated;
grant select on public.injuries to anon, authenticated;

-- A tag stops showing once the player gets into a game that tipped off after it was set.
create view public.injuries_now with (security_invoker = true) as
  select i.* from injuries i where not exists (
    select from game_stats s join players p on p.id = s.player_id left join team_games g on g.game_id = s.game_id and g.team = p.team
    where s.player_id = i.player_id and coalesce(s.minutes, 1) > 0
      and coalesce(g.starts_at, (s.game_date + time '12:00') at time zone 'America/New_York') > i.marked_at);
revoke all on public.injuries_now from anon, authenticated;
grant select on public.injuries_now to anon, authenticated;

-- Leave out the status to take a tag off.
create function public.set_injury(p_player bigint, p_status text default null, p_note text default '') returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only for Heave admins'; end if;
  if p_status is null then delete from injuries where player_id = p_player; return; end if;
  if p_status not in ('out', 'questionable') then raise exception 'Pick Out or Questionable'; end if;
  if not exists (select from players where id = p_player) then raise exception 'That player is not in Heave'; end if;
  insert into injuries (player_id, status, note) values (p_player, p_status, left(trim(trailing '.' from trim(coalesce(p_note, ''))), 80))
  on conflict (player_id) do update set status = excluded.status, note = excluded.note, marked_at = now();
end $$;
revoke execute on function public.set_injury from public, anon, authenticated;
grant execute on function public.set_injury to authenticated;

-- Players who missed their team's last two games, by the same rule as missed_games, which decides who can go on IR.
-- Worked out for everyone every 10 minutes, so pages only have to look it up.
create materialized view public.inactive as
with last_on as (select player_id, max(game_date) d from game_stats group by 1),
games as (
  select distinct p.team, g.game_id, g.game_date from game_stats g join players p on p.id = g.player_id
  where g.game_date < et_now()::date or exists (select from final_games f where f.game_id = g.game_id)
)
select p.id player_id from players p left join last_on l on l.player_id = p.id join games g on g.team = p.team and g.game_date > coalesce(l.d, '-infinity')
group by p.id having count(distinct g.game_id) >= 2;
create unique index on public.inactive (player_id);
revoke all on public.inactive from public, anon, authenticated;

-- One list, because there can be more of them than the 1,000 rows a page can ask for.
create function public.inactive_players() returns json language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(player_id), '[]') from inactive $$;
revoke execute on function public.inactive_players from public, anon, authenticated;
grant execute on function public.inactive_players to anon, authenticated;
select cron.schedule('inactive', '*/10 * * * *', 'refresh materialized view concurrently public.inactive');
