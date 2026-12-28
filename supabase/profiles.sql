-- Player profiles: team colors, roster details and a fuller game log. Run after schema.sql.
alter table public.players add column jersey text, add column height int, add column hometown text;
alter table public.game_stats
  add column opponent text, add column site text, add column minutes int,
  add column fgm int, add column fga int, add column tpm int, add column tpa int,
  add column ftm int, add column fta int;
create table public.team_colors (team text primary key, color text, secondary text);
alter table public.team_colors enable row level security;
create policy read_all on public.team_colors for select using (true);
revoke insert, update, delete, truncate on public.team_colors from anon, authenticated;
grant select on public.team_colors to anon, authenticated;
