// The weekly starting five. Uses the helpers in app.js, team.js and home.js.
const spotKind = (pos) => (["G", "PG", "SG"].includes(pos) ? "G" : ["F", "SF", "PF", "C"].includes(pos) ? "B" : "");
const fits = (list) => list.length <= 5 && ["G", "B"].every((k) => list.filter((p) => spotKind(p.position) === k).length <= 3);
const SPOTS = [["Guard", "G"], ["Guard", "G"], ["Forward or center", "B"], ["Forward or center", "B"], ["Any position", ""]];

// Put five players into the five named spots. A player with no listed position fits anywhere.
function seat(five) {
  const left = five.slice(), seats = SPOTS.map(([, kind]) => {
    const i = kind ? left.findIndex((p) => spotKind(p.position) === kind) : -1;
    return i < 0 ? null : left.splice(i, 1)[0];
  });
  for (const p of left) {
    const kind = spotKind(p.position);
    const i = kind ? 4 : seats.findIndex((x) => !x);
    seats[i] = p;
  }
  return seats;
}

async function lineupView(id, me) {
  const [league, teams, spots] = await Promise.all([
    q(sb.from("leagues").select("*").eq("id", id).single()),
    q(sb.from("teams").select("*").eq("league_id", id).order("slot")),
    currentRoster(id),
  ]);
  const team = teams.find((t) => t.user_id === user?.id);
  if (!team || league.status !== "active" || !league.lineup) { location.hash = "league-" + id; return; }
  const week = await q(sb.rpc("lineup_week", { p_starts: league.starts_on }));
  const start = day(week), stop = start + 6 * DAY, iso = (ms) => new Date(ms).toISOString().slice(0, 10);
  const back = `<p><a href="#league-${id}">&larr; ${esc(league.name)}</a></p>`;
  if (start > day("2027-03-14")) {
    if (me === run) $("app").innerHTML = `${back}<h1 class="small">Your lineup</h1><section><p>The last week has started, so lineups are locked.</p></section>`;
    return;
  }
  const ids = spots.filter((s) => s.team_id === team.id).map((s) => s.player_id);
  const [players, saved] = await Promise.all([
    q(sb.from("draft_pool").select("*").in("id", ids).order("proj", { ascending: false }).order("id")),
    q(sb.from("lineups").select("*").eq("team_id", team.id).lte("week", week).order("week", { ascending: false }).limit(1)),
  ]);
  const [games, colors] = await Promise.all([
    q(sb.from("team_games").select("*").in("team", [...new Set(players.map((p) => p.team))]).gte("game_date", week).lte("game_date", iso(stop)).order("game_date")),
    teamColors(players),
  ]);
  if (me !== run) return;

  const playing = (p) => games.filter((g) => g.team === p.team);
  const worth = (p) => Number(p.proj) * (games.length ? Math.min(playing(p).length, 2) : 1);
  const best = (keep = []) => {
    const five = keep.slice();
    for (const p of players.slice().sort((a, b) => worth(b) - worth(a) || b.proj - a.proj)) if (!five.includes(p) && fits([...five, p])) five.push(p);
    return five;
  };
  const top = (list) => list.reduce((a, b) => (worth(b) > worth(a) ? b : a));
  const find = (x) => players.find((p) => p.id === x);
  // Until it's changed, next week's lineup is the last one, with anyone who left replaced. The database does the same on Monday.
  let five = best((saved[0]?.starters || []).map(find).filter(Boolean));
  let captain = five.find((p) => p.id === saved[0]?.captain) || (five.length ? top(five) : null), swap = null, note = "";

  const when = (p) => {
    const g = playing(p);
    if (!games.length) return "Schedule not posted yet";
    if (!g.length) return `<b class="hot">No games this week</b>`;
    return `${g.length} game${g.length === 1 ? "" : "s"}: ${g.map((x) => `${new Date(day(x.game_date)).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" })} ${x.site === "away" ? "@" : "vs"} ${esc(x.opponent)}`).join(", ")}`;
  };
  const row = (p, button) => `<li>${playerLink(p, p.id, colors, true)}<span class="num"><b>${Number(p.proj).toFixed(1)}</b>Proj</span><small class="when">${spotKind(p.position) ? `${esc(p.position)} &middot; ` : ""}${when(p)}</small>${button}</li>`;
  const total = () => five.reduce((n, p) => n + worth(p) * (p === captain ? 1.5 : 1), 0);

  $("app").innerHTML = `${back}<h1 class="small">Your starting five</h1>
  <p class="dim">For ${shortDate(start)} to ${shortDate(stop)}. Locks Sunday night at midnight Eastern. Each starter's best 2 games count, and your captain earns 1.5 times.</p>
  <div id="five"></div>`;
  const paint = () => {
    const bench = players.filter((p) => !five.includes(p));
    const can = (out) => fits(five.map((p) => (p === out ? swap : p)));
    $("five").innerHTML = `<section class="starters"><h2 class="total">Starters <b>${total().toFixed(1)}</b></h2><p class="dim" id="saved" role="status">${note || (swap ? `Tap who sits for <b>${esc(swap.name)}</b>. <button type="button" class="link" data-cancel>Cancel</button>` : "Projected points for the week")}</p>
      <ul class="lineup">${seat(five).map((p, i) => `<li class="spot">${SPOTS[i][0]}${p && p === captain ? ` <b class="cap">Captain</b>` : ""}</li>${p
        ? row(p, swap ? (can(p) ? `<button type="button" data-out="${p.id}">Sit</button>` : `<span class="act">Can't swap</span>`)
          : p === captain ? `<span class="act">1.5&times;</span>` : `<button type="button" class="plain" data-cap="${p.id}" aria-label="Make ${esc(p.name)} captain">Captain</button>`)
        : `<li class="dim">Open spot. Start someone from your bench, or pick up a player who fits.</li>`}`).join("")}</ul></section>
      <section><h2>Bench</h2><ul class="lineup">${bench.map((p) => row(p, `<button type="button" class="${p === swap ? "" : "plain"}" data-in="${p.id}">Start</button>`)).join("")}</ul></section>
      <p><button type="button" class="plain" id="auto">Pick my best five</button></p>`;
  };
  const save = async () => {
    note = "Saving..."; paint();
    try { await q(sb.rpc("set_lineup", { p_league: id, p_starters: five.map((p) => p.id), p_captain: captain.id })); note = "Saved."; }
    catch (err) { note = ""; say(err.message); }
    if (me === run) paint();
    note = "";
  };
  $("five").onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    const d = b.dataset;
    say("");
    if (d.cap) { captain = find(Number(d.cap)); save(); }
    else if (d.in) {
      const p = find(Number(d.in));
      if (fits([...five, p])) { five.push(p); captain ||= p; save(); }
      else if (!five.some((out) => fits(five.map((x) => (x === out ? p : x))))) say("That player doesn't fit your lineup.");
      else { swap = p; paint(); document.querySelector(".starters").scrollIntoView({ block: "start", behavior: "smooth" }); }
    } else if (d.out) {
      const out = find(Number(d.out));
      five = five.map((p) => (p === out ? swap : p));
      if (captain === out) captain = top(five);
      swap = null; save();
    } else if ("cancel" in d) { swap = null; paint(); }
    else if (b.id === "auto") { five = best(); captain = top(five); swap = null; save(); }
  };
  paint();
}
