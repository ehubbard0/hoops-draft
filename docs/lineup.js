// Starting spots, dates and games, and the way into My team. Uses the helpers in app.js, team.js and home.js.
const spotKind = (pos) => (["G", "PG", "SG"].includes(pos) ? "G" : ["F", "SF", "PF", "C"].includes(pos) ? "B" : "");
const SPOTS = [["Guard", "G"], ["Guard", "G"], ["Forward or center", "B"], ["Forward or center", "B"], ["Any position", ""]];
const FIVE_LABELS = ["G", "G", "F/C", "F/C", "Any"];

// Put the starters into the named spots. A player with no listed position fits anywhere.
function seat(five, spots = SPOTS) {
  const left = five.slice(), seats = spots.map(([, kind]) => {
    const i = kind ? left.findIndex((p) => spotKind(p.position) === kind) : -1;
    return i < 0 ? null : left.splice(i, 1)[0];
  });
  for (const p of left) {
    const any = spotKind(p.position) ? spots.findIndex(([, kind], i) => !kind && !seats[i]) : -1;
    seats[any < 0 ? seats.findIndex((x) => !x) : any] = p;
  }
  return seats;
}

const lastDay = "2027-03-14";
const weekDays = (monday) => Array.from({ length: 7 }, (_, i) => isoDay(day(monday) + i * DAY)).filter((d) => d <= lastDay);
const weekday = (d, how = "short") => new Date(day(d)).toLocaleDateString("en-US", { weekday: how, timeZone: "UTC" });
// The five a Takeover side has in place on a day: its latest row, without anyone who isn't on the team that day.
const fiveOn = (rows, spots, d) => {
  const row = rows.filter((x) => x.week <= d).sort((a, b) => (a.week < b.week ? 1 : -1))[0];
  return (row?.starters || []).filter((id) => spots.some((s) => s.player_id === id && s.from_date <= d && (!s.to_date || s.to_date > d)));
};
const captainOn = (rows, monday) => rows.filter((x) => x.week <= monday).sort((a, b) => (a.week < b.week ? 1 : -1))[0]?.player_id;
// Whether a game has tipped off. The database has the last word when a lineup is saved.
const tippedOff = (g, today, now) => {
  if (g.game_date !== today) return g.game_date < today;
  if (/postpone|cancel|abandon/i.test(now?.state || "")) return false;
  return g.starts_at ? new Date(g.starts_at) <= Date.now() : Number(new Date().toLocaleString("en-US", { hour: "numeric", hourCycle: "h23", timeZone: "America/New_York" })) >= 12;
};
const gameLine = (g, today, now) => {
  if (!g) return "No game";
  const who = `${g.site === "away" ? "at" : "vs"} ${esc(g.opponent)}`;
  if (g.game_date === today && now) return `${who}, ${todayNote(now)}`;
  if (g.game_date <= today) return who;
  return `${who}${g.starts_at ? `, ${new Date(g.starts_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : ""}`;
};
// My team. A finished season just lists the players.
async function squadView(id, me) {
  const [league, teams, spots] = await Promise.all([
    q(sb.from("leagues").select("*").eq("id", id).single()),
    q(sb.from("teams").select("*").eq("league_id", id).order("slot")),
    currentRoster(id),
  ]);
  const team = teams.find((t) => t.user_id === user?.id);
  if (!team || league.status !== "active") { location.hash = "league-" + id; return; }
  if (league.mode === "takeover") return fiveView(league, teams, spots, me);
  const today = easternDay();
  if (today <= lastDayOf(league)) return lockView(league, teams, team, today, me);

  const week = mondayOf(today), ids = spots.filter((s) => s.team_id === team.id).map((s) => s.player_id);
  const players = await q(poolOf(league).in("id", ids).order("proj", { ascending: false }).order("id"));
  const [games, colors, form] = await Promise.all([
    q(sb.from("team_games").select("*").in("team", [...new Set(players.map((p) => p.team))]).gte("game_date", week).lte("game_date", isoDay(day(week) + 6 * DAY)).order("game_date")),
    teamColors(players),
    seasonStats(ids),
  ]);
  if (me !== run) return;
  const playing = (p) => games.filter((g) => g.team === p.team);
  $("app").innerHTML = `${squadHead(team, "The season is over, so lineups are locked.", id)}
  <ul class="spots" id="squad">${statHead}${players.map((p) => `<li><button type="button" class="spot-row" data-p="${Number(p.id)}"><i class="spot">${esc(spotName(p.position))}</i>${badge(p, colors)}<span><b>${esc(p.name)}</b>${hurtTag(p.id)}<small>${esc(p.team)}</small><small>${!games.length ? "" : playing(p).length ? `${count(playing(p).length, "game")} this week` : "No games this week"}</small></span><strong>${Number(p.proj).toFixed(1)}<small>proj</small></strong></button>${statRow({ avg: form.find((x) => Number(x.id) === p.id) })}</li>`).join("")}</ul>`;
  $("squad").onclick = (e) => {
    const p = players.find((x) => x.id === Number(e.target.closest("button")?.dataset.p));
    if (p) memberSheet(p, { colors, tiles: playerTiles(p), games: playing(p), buttons: rosterButtons(id) });
  };
}
const playerTiles = (p) => [["Projected", Number(p.proj).toFixed(1)], ["Average", Number(p.fp_avg).toFixed(1)], ["Points", Number(p.ppg).toFixed(1)], ["Position", esc(spotName(p.position)) || "-"]];

// The buttons under a team's name. March teams can't add or trade, so they only get the first.
const teamLinks = (team, id) => `<nav class="team-links" aria-label="Your team">${[["team/" + team.id, "edit", "Edit team"], ...(id ? [["players/" + id, "plus", "Add players"], ["trades/" + id, "swap", "Trade"]] : [])].map(([to, k, text]) => `<a href="#${to}">${icon(k)}${text}</a>`).join("")}</nav>`;
const squadHead = (team, text, id) => `<div class="squad-head">${teamLogo(team, true)}<div><h1 class="small">${esc(team.name)}</h1><p>${text}</p></div></div>
  ${teamLinks(team, id)}`;
