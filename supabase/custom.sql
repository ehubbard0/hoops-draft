-- Team colors and logos. Run after moves.sql.
alter table public.teams
  add column color text check (color ~ '^#[0-9a-fA-F]{6}$'),
  add column accent text check (accent ~ '^#[0-9a-fA-F]{6}$'),
  add column emblem text check (char_length(emblem) between 1 and 4);

create function public.update_team(p_team uuid, p_name text, p_color text, p_accent text, p_emblem text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  update teams set name = trim(p_name), color = p_color, accent = p_accent, emblem = nullif(trim(p_emblem), '')
  where id = p_team and user_id = auth.uid();
  if not found then raise exception 'You can only edit your own team'; end if;
end $$;
revoke execute on function public.update_team from public, anon;
grant execute on function public.update_team to authenticated;
