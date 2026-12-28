-- A private list of players each team wants next in the draft. Run after account.sql.
create table public.draft_queues (
  team_id uuid primary key references public.teams(id) on delete cascade,
  players bigint[] not null default '{}'
);
alter table public.draft_queues enable row level security;
create policy read_own on public.draft_queues for select using (
  exists (select 1 from public.teams t where t.id = team_id and t.user_id = (select auth.uid())));
revoke all on public.draft_queues from anon, authenticated;
grant select on public.draft_queues to authenticated;

create function public.set_queue(p_league uuid, p_players bigint[]) returns void
language plpgsql security definer set search_path = public as $$
declare mine uuid;
begin
  select t.id into mine from teams t join leagues l on l.id = t.league_id
    where t.league_id = p_league and t.user_id = auth.uid() and l.status <> 'active';
  if mine is null then raise exception 'You have no draft in this league'; end if;
  if cardinality(p_players) > 40 then raise exception 'Your list can hold 40 players'; end if;
  insert into draft_queues values (mine, coalesce(p_players, '{}'))
    on conflict (team_id) do update set players = excluded.players;
end $$;

-- Who a team gets without choosing: the first player left on their list, or the highest projection.
create function public.auto_choice(p_league uuid, p_team uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select d.id from draft_pool d join leagues l on l.id = p_league
  left join draft_queues u on u.team_id = p_team
  where (l.mode = 'season' or d.in_tournament)
    and d.id not in (select player_id from picks where league_id = p_league)
  order by array_position(u.players, d.id) nulls last, d.proj desc, d.fp_avg desc, d.id limit 1
$$;

create or replace function public.make_pick(p_league uuid, p_player bigint default null) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues; t teams; chosen bigint;
begin
  select * into l from leagues where id = p_league for update;
  if not found or l.status <> 'drafting' then raise exception 'No draft in progress'; end if;
  t := team_on_clock(p_league);
  if auth.uid() is null or (auth.uid() is distinct from t.user_id and auth.uid() <> l.owner) then
    raise exception 'It is not your turn'; end if;
  if p_player is not null and auth.uid() is distinct from t.user_id then
    raise exception 'The commissioner can only autopick for others'; end if;
  if p_player is null then
    chosen := auto_choice(p_league, t.id);
  else
    select id into chosen from players
      where id = p_player and (l.mode = 'season' or in_tournament)
        and id not in (select player_id from picks where league_id = p_league);
  end if;
  if chosen is null then raise exception 'That player is not available'; end if;
  perform record_pick(p_league, t.id, chosen);
  perform run_bots(p_league);
end $$;

create or replace function public.expire_pick(p_league uuid) returns void
language plpgsql security definer set search_path = public as $$
declare l leagues; t teams; chosen bigint;
begin
  select * into l from leagues where id = p_league for update;
  if not found or l.status <> 'drafting' or l.pick_deadline is null or l.pick_deadline > clock_timestamp() then return; end if;
  if l.owner is distinct from auth.uid()
    and not exists (select 1 from teams where league_id = p_league and user_id = auth.uid()) then return; end if;
  t := team_on_clock(p_league);
  chosen := auto_choice(p_league, t.id);
  if chosen is null then return; end if;
  perform record_pick(p_league, t.id, chosen);
  perform run_bots(p_league);
end $$;

revoke execute on function public.auto_choice from public, anon, authenticated;
revoke execute on function public.set_queue from public, anon;
grant execute on function public.set_queue to authenticated;
