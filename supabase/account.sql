-- Account page: change username, delete account. Run after trades.sql.
create function public.set_username(p_name text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if char_length(trim(coalesce(p_name, ''))) not between 1 and 24 then raise exception 'Usernames are 1 to 24 characters'; end if;
  update profiles set username = trim(p_name) where id = auth.uid();
  if not found then raise exception 'Sign in first'; end if;
end $$;

-- Delete my account without breaking anyone else's league:
--   before the draft, my team is removed; after it starts, a robot takes over my team;
--   leagues I run go to the next person, or are deleted when no one else is left.
create function public.delete_account() returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); l leagues; mine teams; heir uuid; r record; i int;
begin
  if me is null then raise exception 'Sign in first'; end if;
  for l in select * from leagues where owner = me or id in (select league_id from teams where user_id = me)
      order by id for update loop
    select user_id into heir from teams where league_id = l.id and user_id <> me order by slot limit 1;
    if heir is null then
      delete from leagues where id = l.id;
      continue;
    end if;
    if l.owner = me then update leagues set owner = heir where id = l.id; end if;
    select * into mine from teams where league_id = l.id and user_id = me;
    continue when not found;
    if l.status = 'open' then
      delete from teams where id = mine.id;
      i := 0;
      for r in select id from teams where league_id = l.id order by slot loop
        update teams set slot = i where id = r.id;
        i := i + 1;
      end loop;
    else
      update trades set status = 'void', closed_at = now()
        where status = 'pending' and mine.id in (from_team, to_team);
      update teams set user_id = null, is_bot = true, name = 'Robot ' || (mine.slot + 1),
        color = null, accent = null, emblem = null where id = mine.id;
      if l.status = 'drafting' then perform run_bots(l.id); end if;
    end if;
  end loop;
  delete from auth.users where id = me;   -- takes the profile, sign-ins and sessions with it
end $$;

revoke execute on function public.set_username, public.delete_account from public, anon;
grant execute on function public.set_username, public.delete_account to authenticated;
