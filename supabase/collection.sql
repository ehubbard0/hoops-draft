-- My collection: every card a person earns is saved to their account, so it outlasts trades, robots and the league itself. Run after faces.sql.

-- The player's school, position and number are kept as they were that week, since players change schools.
create table public.collected (
  user_id uuid not null references public.profiles(id) on delete cascade,
  player_id bigint not null references public.players(id),
  week date not null,
  game_id bigint not null, game_date date not null, fp numeric not null, pts int, reb int, ast int, stl int, blk int, opponent text, site text,
  name text not null, school text not null, position text, jersey text, team_name text not null,
  primary key (user_id, player_id, week)
);
alter table public.collected enable row level security;
create policy "My own cards" on public.collected for select using (user_id = (select auth.uid()));
revoke all on public.collected from anon, authenticated;
grant select on public.collected to authenticated;

-- Saves new cards. For the last two weeks it also follows a better game or a corrected box score. Nothing older ever changes.
-- Starting the same player in two leagues makes one card.
create function public.save_cards() returns void language plpgsql security definer set search_path = public as $$
begin
  update collected c set fp = g.fp, pts = g.pts, reb = g.reb, ast = g.ast, stl = g.stl, blk = g.blk from game_stats g
    where c.week >= et_now()::date - 14 and g.game_id = c.game_id and g.player_id = c.player_id and (g.fp, g.pts, g.reb, g.ast, g.stl, g.blk) is distinct from (c.fp, c.pts, c.reb, c.ast, c.stl, c.blk);
  delete from collected where week >= et_now()::date - 14 and fp < 40;
  insert into collected as c (user_id, player_id, week, game_id, game_date, fp, pts, reb, ast, stl, blk, opponent, site, name, school, position, jersey, team_name)
  select distinct on (t.user_id, e.player_id, e.week) t.user_id, e.player_id, e.week, e.game_id, e.game_date, e.fp, e.pts, e.reb, e.ast, e.stl, e.blk, e.opponent, e.site,
    p.name, p.team, p.position, p.jersey, t.name
  from earned_cards e join teams t on t.id = e.team_id join players p on p.id = e.player_id
  where t.user_id is not null
  order by t.user_id, e.player_id, e.week, e.fp desc, t.id
  on conflict (user_id, player_id, week) do update set game_id = excluded.game_id, game_date = excluded.game_date, fp = excluded.fp, pts = excluded.pts, reb = excluded.reb,
      ast = excluded.ast, stl = excluded.stl, blk = excluded.blk, opponent = excluded.opponent, site = excluded.site, team_name = excluded.team_name
    where c.week >= et_now()::date - 14 and excluded.fp > c.fp;
end $$;
revoke execute on function public.save_cards from public, anon, authenticated;
select cron.schedule('collection', '12,42 * * * *', 'select public.save_cards()');
select public.save_cards();

-- Sharing is off until someone asks for a link, and turning it off kills the old link.
create table public.collection_links (user_id uuid primary key references public.profiles(id) on delete cascade, code text not null unique);
alter table public.collection_links enable row level security;
create policy "My own link" on public.collection_links for select using (user_id = (select auth.uid()));
revoke all on public.collection_links from anon, authenticated;
grant select on public.collection_links to authenticated;

create function public.share_collection(p_on boolean) returns text language plpgsql security definer set search_path = public as $$
declare made text;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if p_on is not true then delete from collection_links where user_id = auth.uid(); return null; end if;
  insert into collection_links values (auth.uid(), left(replace(gen_random_uuid()::text, '-', ''), 12)) on conflict (user_id) do nothing;
  select code into made from collection_links where user_id = auth.uid();
  return made;
end $$;
revoke execute on function public.share_collection from public, anon;
grant execute on function public.share_collection to authenticated;

-- What anyone with the link sees: the username and the cards, nothing else about the account.
create function public.shared_collection(p_code text) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('username', p.username, 'cards', coalesce((select jsonb_agg(to_jsonb(c) - 'user_id' order by c.fp desc, c.game_date desc) from collected c where c.user_id = l.user_id), '[]'))
  from collection_links l join profiles p on p.id = l.user_id where l.code = p_code;
$$;
revoke execute on function public.shared_collection from public;
grant execute on function public.shared_collection to anon, authenticated;
