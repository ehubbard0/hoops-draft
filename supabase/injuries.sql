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
