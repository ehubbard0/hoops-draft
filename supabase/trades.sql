-- Trades between teams in a season league. Run after custom.sql.
create table public.trades (
  id bigint generated always as identity primary key,
  league_id uuid not null references public.leagues(id) on delete cascade,
  from_team uuid not null references public.teams(id) on delete cascade,
  to_team uuid not null references public.teams(id) on delete cascade,
  give bigint[] not null,             -- players leaving from_team
  get bigint[] not null,              -- players leaving to_team
  status text not null default 'pending' check (status in ('pending','accepted','declined','canceled','void')),
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  check (from_team <> to_team),
  check (cardinality(give) between 1 and 3 and cardinality(give) = cardinality(get))
);
create index on public.trades (league_id, status);
alter table public.trades enable row level security;
-- Finished trades are public. Anything else is only for the two teams involved.
create policy read_own_or_done on public.trades for select using (
  status = 'accepted' or exists (select 1 from public.teams t where t.id in (from_team, to_team) and t.user_id = (select auth.uid())));
revoke insert, update, delete, truncate on public.trades from anon, authenticated;
grant select on public.trades to anon, authenticated;

-- When a player leaves a team, open offers that include them are off.
create function public.void_trades() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update trades set status = 'void', closed_at = now()
    where league_id = new.league_id and status = 'pending' and new.player_id = any(give || get);
  return null;
end $$;
create trigger void_trades_on_leave after update of to_date on public.roster_spots
  for each row when (old.to_date is null and new.to_date is not null) execute function public.void_trades();

create function public.trade_window(p_league uuid) returns public.leagues
language plpgsql security definer set search_path = public as $$
declare l leagues;
begin
  select * into l from leagues where id = p_league for update;
  if not found or l.status <> 'active' then raise exception 'Trades open after the draft'; end if;
  if l.mode <> 'season' then raise exception 'The tourney pool has no trades'; end if;
  if (now() at time zone 'America/New_York')::date >= date '2027-03-14' then raise exception 'The season is over'; end if;
  return l;
end $$;

-- Are all of these players on this team right now?
create function public.owns_all(p_team uuid, p_players bigint[]) returns boolean
language sql stable security definer set search_path = public as $$
  select count(distinct player_id) = cardinality(p_players) from roster_spots
  where team_id = p_team and to_date is null and player_id = any(p_players)
$$;

-- Robots say yes when neither their best 5 nor the players swapped get worse, by projection.
create function public.bot_accepts(p_team uuid, p_gain bigint[], p_lose bigint[]) returns boolean
language sql stable security definer set search_path = public as $$
  with now_on as (select player_id from roster_spots where team_id = p_team and to_date is null),
  d as (select id, proj, id in (select player_id from now_on) mine,
      id = any(p_gain) gain, id = any(p_lose) lose
    from draft_pool where id = any(p_gain) or id in (select player_id from now_on))
  select (select sum(proj) from d where gain) >= (select sum(proj) from d where lose)
    and (select sum(proj) from (select proj from d where not lose order by proj desc limit 5) a)
     >= (select sum(proj) from (select proj from d where mine order by proj desc limit 5) b)
$$;

-- Move the players. Like add/drop, it counts from the next day so finished games stay put.
-- added_at stays null, so a trade doesn't use up a team's weekly moves.
create function public.complete_trade(p_trade bigint) returns void
language plpgsql security definer set search_path = public as $$
declare t trades; eff date;
begin
  update trades set status = 'accepted', closed_at = now() where id = p_trade and status = 'pending' returning * into t;
  if not found then raise exception 'That offer is no longer open'; end if;
  if not owns_all(t.from_team, t.give) or not owns_all(t.to_team, t.get) then
    raise exception 'A player in this trade has changed teams'; end if;
  select greatest((now() at time zone 'America/New_York')::date + 1, starts_on) into eff from leagues where id = t.league_id;
  update roster_spots set to_date = eff
    where league_id = t.league_id and to_date is null and player_id = any(t.give || t.get);
  insert into roster_spots(league_id, team_id, player_id, from_date)
    select t.league_id, t.to_team, x, eff from unnest(t.give) x
    union all select t.league_id, t.from_team, x, eff from unnest(t.get) x;
end $$;

-- Returns 'pending' for a person, or a robot's answer: 'accepted' or 'declined'.
create function public.propose_trade(p_league uuid, p_to uuid, p_give bigint[], p_get bigint[]) returns text
language plpgsql security definer set search_path = public as $$
declare mine uuid; other teams; v bigint;
begin
  perform trade_window(p_league);
  select id into mine from teams where league_id = p_league and user_id = auth.uid();
  if mine is null then raise exception 'You do not have a team in this league'; end if;
  select * into other from teams where id = p_to and league_id = p_league;
  if not found or other.id = mine then raise exception 'Choose another team in this league'; end if;
  if coalesce(cardinality(p_give), 0) not between 1 and 3 or cardinality(p_give) is distinct from cardinality(p_get) then
    raise exception 'Trade the same number of players each way, up to 3'; end if;
  if not owns_all(mine, p_give) or not owns_all(other.id, p_get) then
    raise exception 'A player in this trade has changed teams'; end if;
  if other.is_bot and not bot_accepts(other.id, p_give, p_get) then return 'declined'; end if;
  if exists (select 1 from trades where from_team = mine and to_team = other.id and status = 'pending'
      and give @> p_give and give <@ p_give and get @> p_get and get <@ p_get) then
    raise exception 'You already sent that offer'; end if;
  if (select count(*) from trades where from_team = mine and status = 'pending') >= 10 then
    raise exception 'You have 10 open offers. Cancel one first'; end if;
  insert into trades(league_id, from_team, to_team, give, get)
    values (p_league, mine, other.id, p_give, p_get) returning id into v;
  if not other.is_bot then return 'pending'; end if;
  perform complete_trade(v);
  return 'accepted';
end $$;

-- p_action: the other team can 'accept' or 'decline'; the team that sent it can 'cancel'.
create function public.answer_trade(p_trade bigint, p_action text) returns void
language plpgsql security definer set search_path = public as $$
declare t trades; side uuid;
begin
  select * into t from trades where id = p_trade;
  select id into side from teams where user_id = auth.uid()
    and id = case when p_action = 'cancel' then t.from_team when p_action in ('accept','decline') then t.to_team end;
  if side is null then raise exception 'That offer is not yours to answer'; end if;
  perform 1 from leagues where id = t.league_id for update;
  if p_action = 'accept' then
    perform trade_window(t.league_id);
    perform complete_trade(p_trade);
  else
    update trades set status = case p_action when 'cancel' then 'canceled' else 'declined' end, closed_at = now()
      where id = p_trade and status = 'pending';
    if not found then raise exception 'That offer is no longer open'; end if;
  end if;
end $$;

revoke execute on function public.void_trades, public.trade_window, public.owns_all, public.bot_accepts, public.complete_trade
  from public, anon, authenticated;
revoke execute on function public.propose_trade, public.answer_trade from public, anon;
grant execute on function public.propose_trade, public.answer_trade to authenticated;
