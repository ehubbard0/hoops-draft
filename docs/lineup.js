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
    const i = kind && !seats[4] ? 4 : seats.findIndex((x) => !x);
    seats[i] = p;
  }
  return seats;
}

// My team: this league's players, and the five for next week in leagues with lineups.
async function squadView(id, me) {
  const [league, teams, spots] = await Promise.all([
    q(sb.from("leagues").select("*").eq("id", id).single()),
    q(sb.from("teams").select("*").eq("league_id", id).order("slot")),
    currentRoster(id),
  ]);
  const team = teams.find((t) => t.user_id === user?.id);
  if (!team || league.status !== "active") { location.hash = "league-" + id; return; }
  if (league.mode === "takeover") return fiveView(league, teams, spots, me);
  const ids = spots.filter((s) => s.team_id === team.id).map((s) => s.player_id);
  const week = league.lineup ? await q(sb.rpc("lineup_week", { p_starts: league.starts_on })) : mondayOf(easternDay());
  const start = day(week), stop = start + 6 * DAY;
  const [players, saved] = await Promise.all([
    q(sb.from("draft_pool").select("*").in("id", ids).order("proj", { ascending: false }).order("id")),
    league.lineup ? q(sb.from("lineups").select("*").eq("team_id", team.id).lte("week", week).order("week", { ascending: false }).limit(1)) : [],
  ]);
  const [games, colors] = await Promise.all([
    q(sb.from("team_games").select("*").in("team", [...new Set(players.map((p) => p.team))]).gte("game_date", week).lte("game_date", isoDay(stop)).order("game_date")),
    teamColors(players),
  ]);
  if (me !== run) return;

  const playing = (p) => games.filter((g) => g.team === p.team);
  const small = (p) => (!games.length ? "No schedule yet" : playing(p).length ? count(playing(p).length, "game") : `<b class="hot">No games</b>`);
  const tiles = (p) => [["Projected", Number(p.proj).toFixed(1)], ["Average", Number(p.fp_avg).toFixed(1)], ["Points", Number(p.ppg).toFixed(1)], [league.lineup ? "Games that week" : "Games this week", games.length ? playing(p).length : "-"]];
  const head = (text) => squadHead(team, text, id);

  // Older leagues have no lineup to set, and neither does the last week of the season.
  if (!league.lineup || start > day("2027-03-14")) {
    $("app").innerHTML = `${head(league.lineup ? "The last week has started, so lineups are locked." : "There's no lineup to set in this league. Your best 5 of the week count.")}
    <div class="bench-grid" id="squad">${players.map((p) => benchCard(p, colors, Number(p.proj).toFixed(1), league.lineup ? esc(spotName(p.position)) : small(p))).join("")}</div>`;
    $("squad").onclick = (e) => {
      const p = players.find((x) => x.id === Number(e.target.closest("button")?.dataset.p));
      if (p) memberSheet(p, { colors, tiles: tiles(p), games: playing(p), buttons: rosterButtons(id) });
    };
    return;
  }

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
  let captain = five.find((p) => p.id === saved[0]?.captain) || (five.length ? top(five) : null);
  const boost = (p) => worth(p) * (p === captain ? 1.5 : 1);
  const total = () => five.reduce((n, p) => n + boost(p), 0);

  $("app").innerHTML = `${head(`Your five for <b>${shortDate(start)} to ${shortDate(stop)}</b>. Locks Sunday night at midnight Eastern.`)}
  <div id="five"></div>
  <p class="actions"><button type="button" class="plain" id="auto">Pick my best five</button></p>
  <p class="dim">Each starter's best 2 games count, and your captain earns 1.5 times. Tap a player to swap them, make them captain, trade or drop them.</p>`;
  const save = async () => {
    paint("Saving...");
    let note = "";
    try { await q(sb.rpc("set_lineup", { p_league: id, p_starters: five.map((p) => p.id), p_captain: captain.id })); note = "Saved."; }
    catch (err) { say(err.message); }
    if (me === run) paint(note);
  };
  const paint = courtBoard($("five"), {
    players, colors, five: () => five, ok: fits, captain: () => captain,
    tip: () => `Projected for the week: <b>${total().toFixed(1)}</b>`,
    value: (p) => boost(p).toFixed(1), small, idle: (p) => games.length && !playing(p).length, tiles, games: playing, buttons: rosterButtons(id),
    swap: (comes, sits) => {
      five = [...five.filter((p) => p !== sits), comes];
      if (!captain || captain === sits) captain = top(five);
      save();
    },
    setCaptain: (p) => { captain = p; save(); },
  });
  $("auto").onclick = () => { five = best(); captain = top(five); save(); };
}
const squadHead = (team, text, id) => `<div class="squad-head">${teamLogo(team, true)}<div><h1 class="small">${esc(team.name)}</h1><p>${text}</p></div></div>
  <p class="plain-links"><a href="#team/${team.id}">Name, colors and logo</a>${id ? `<a href="#players/${id}">Add players</a><a href="#trades/${id}">Trade</a>` : ""}</p>`;
