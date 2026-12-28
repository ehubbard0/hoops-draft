// Matchups, add/drop, and how to play. Uses the helpers in app.js.
const DAY = 864e5, WEEK = 7 * DAY;
const shortDate = (ms) => new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const currentRoster = (league) => q(sb.from("roster_spots").select("*, players!roster_spots_player_id_fkey(name, team, position, jersey)").eq("league_id", league).is("to_date", null).order("id"));

async function matchView(id, w, teamId, me) {
  const [league, teams, spots, scores] = await Promise.all([
    q(sb.from("leagues").select("*").eq("id", id).single()),
    q(sb.from("teams").select("*").eq("league_id", id).order("slot")),
    q(sb.from("roster_spots").select("*, players!roster_spots_player_id_fkey(name, team, position, jersey)").eq("league_id", id).order("id")),
    q(sb.from("player_week_scores").select("*").eq("league_id", id)),
  ]);
  const totals = league.lineup ? await q(sb.from("team_week_scores").select("*").eq("league_id", id)) : [];
  const weekly = league.mode === "season", plan = weekly ? season(league, teams, totals) : null;
  const first = day(league.starts_on), last = weekly ? plan.total - 1 : 0;
  w = Math.min(Math.max(w || 0, 0), last);
  const start = first + w * WEEK, stop = weekly ? start + 6 * DAY : Infinity;
  const team = teams.find((t) => t.id === teamId) || teams[0];
  const pairs = weekly ? plan.pairs(w) : [[team]];
  const pair = pairs?.find((m) => m.includes(team)) || [team];
  const sides = pair.slice(0, 2).filter(Boolean);
  const lineups = league.lineup ? await q(sb.from("lineups").select("*").in("team_id", sides.map((t) => t.id)).eq("week", new Date(start).toISOString().slice(0, 10))) : [];
  const colors = await teamColors(spots.map((s) => s.players));
  if (me !== run) return;

  const column = (t) => {
    // Everyone who was on the team at some point during this week.
    const rows = new Map();
    for (const s of spots) {
      if (s.team_id !== t.id || day(s.from_date) > stop) continue;
      if (s.to_date && (day(s.to_date) <= start || s.to_date <= s.from_date)) continue;
      const score = scores.find((x) => x.team_id === t.id && x.player_id === s.player_id && (!weekly || day(x.week) === start));
      rows.set(s.player_id, { s, points: Number(score?.points || 0), games: score?.games || 0 });
    }
    const five = lineups.find((x) => x.team_id === t.id), starts = (x) => five?.starters.includes(x.s.player_id);
    if (league.lineup && !five) return `<section><h2 class="total">${teamTag(t)}</h2><p class="dim">${start > Date.now() ? "This lineup shows up when the week starts." : "No lineup for this week yet. It fills in with the morning update."}</p></section>`;
    for (const x of rows.values()) if (five && x.s.player_id === five.captain) { x.captain = true; x.points *= 1.5; }
    const list = [...rows.values()].sort((a, b) => (five ? starts(b) - starts(a) : 0) || b.points - a.points);
    const counts = (x, i) => (five ? starts(x) : x.games > 0 && (!weekly || i < 5));
    const total = list.reduce((n, x, i) => n + (counts(x, i) ? x.points : 0), 0);
    return `<section><h2 class="total">${teamTag(t)} <b>${total.toFixed(1)}</b></h2><ul class="lineup">${list.map((x, i) =>
      `<li class="${counts(x, i) ? "" : "bench"}">${playerLink(x.s.players, x.s.player_id, colors, true)}<span class="num"><b>${x.points.toFixed(1)}</b>${x.captain ? "Captain, " : ""}${x.games} game${x.games === 1 ? "" : "s"}</span></li>`).join("")}</ul></section>`;
  };
  const nav = (k, label) => (k >= 0 && k <= last ? `<a href="#match/${id}/${k}/${team.id}">${label}</a>` : "<span></span>");
  $("app").innerHTML = `<p><a href="#league-${id}">&larr; ${esc(league.name)}</a></p>
  <h1 class="small">${weekly ? weekName(plan, w) : "Tournament points"}</h1>${pair[2] ? `<p class="dim">${pair[2]}</p>` : ""}
  ${weekly ? `<div class="weeks">${nav(w - 1, "&larr; Last week")}<span class="dim">${shortDate(start)} to ${shortDate(stop)}</span>${nav(w + 1, "Next week &rarr;")}</div>` : ""}
  <div class="versus">${sides.map(column).join("")}</div>
  ${weekly ? `<p class="dim">${league.lineup ? "Each starter's best 2 games count, and the captain earns 1.5 times." : "Each team's best 5 count."} Faded players don't add to the total.${pairs ? (sides.length === 1 ? " This is a bye week." : "") : " Playoff matchups are set when the week before ends."}</p>` : ""}`;
}

let wanted = "";
async function movesView(id, me) {
  const [league, teams, spots] = await Promise.all([
    q(sb.from("leagues").select("*").eq("id", id).single()),
    q(sb.from("teams").select("*").eq("league_id", id)),
    currentRoster(id),
  ]);
  const myTeam = teams.find((t) => t.user_id === user?.id);
  if (!myTeam || league.status !== "active" || league.mode !== "season") { location.hash = "league-" + id; return; }
  let query = sb.from("draft_pool").select("*").order("proj", { ascending: false }).order("id").limit(30);
  query = query.not("id", "in", `(${spots.map((s) => s.player_id).join(",")})`);
  if (wanted) query = query.ilike("name", `%${wanted}%`);
  const [pool, used] = await Promise.all([q(query), q(sb.rpc("moves_this_week", { p_team: myTeam.id }))]);
  const mine = spots.filter((s) => s.team_id === myTeam.id);
  const colors = await teamColors([...pool, ...mine.map((s) => s.players)]);
  if (me !== run) return;
  const left = Math.max(0, 2 - used);
  $("app").innerHTML = `<p><a href="#league-${id}">&larr; ${esc(league.name)}</a></p><h1 class="small">Add / drop</h1>
  <p class="dim">${left} of 2 moves left this week. ${league.lineup ? "You can start a new player from the next Monday." : "A new player starts counting the next day."}</p>
  <section><form id="swap"><label class="drop">Player to drop<select name="drop" required><option value="">Choose one</option>${mine.map((s) =>
    `<option value="${Number(s.player_id)}">${esc(s.players.name)} (${esc(s.players.team)}${s.players.position ? `, ${esc(s.players.position)}` : ""})</option>`).join("")}</select></label></form></section>
  <section><h2>Free agents</h2><form id="seek"><input name="s" placeholder="Search players" aria-label="Search players" value="${esc(wanted)}"><button class="plain">Search</button></form>
  <ul class="lineup">${pool.map((p) => `<li>${playerLink(p, p.id, colors, true)}<span class="num"><b>${Number(p.proj).toFixed(1)}</b>Proj</span>
    <button form="swap" name="add" value="${Number(p.id)}" data-name="${esc(p.name)}"${left ? "" : " disabled"}>Add</button></li>`).join("") || `<li class="dim">No players match.</li>`}</ul></section>`;
  onSubmit("seek", async (v) => { wanted = v.s.trim(); render(); });
  $("swap").addEventListener("submit", async (e) => {
    e.preventDefault(); say("");
    const add = e.submitter, drop = e.target.elements.drop;
    if (!add || !drop.value) return say("Choose a player to drop first.");
    if (!confirm(`Add ${add.dataset.name} and drop ${drop.selectedOptions[0].text}?`)) return;
    try {
      await q(sb.rpc("add_drop", { p_league: id, p_add: Number(add.value), p_drop: Number(drop.value) }));
      wanted = ""; location.hash = "league-" + id;
    } catch (err) { say(err.message); }
  });
}

function helpView() {
  const card = (title, body) => `<section><h2>${title}</h2>${body}</section>`;
  $("app").innerHTML = `<h1>How to play</h1>
  ${card("Start", "<p>Create an account, then start a league or open a friend's invite link. You can fill empty spots with robots. The commissioner (whoever made the league) starts the draft.</p>")}
  ${card("Draft", "<p>Teams take turns picking 10 players, or 8 in Takeover. The order reverses each round. Tap a star to save players you want to My list.</p><p>If the pick clock runs out, you get the first player left on your list, or the highest projected player if it's empty.</p>")}
  ${card("Scoring", table(["Stat", "Fantasy points"], [["Point", "1"], ["Rebound", "1.2"], ["Assist", "1.5"], ["Steal", "3"], ["Block", "3"], ["Turnover", "-1"]]))}
  ${card("Starting Five", "<p>Each Monday to Sunday you play one other team. Start 2 guards, 2 forwards or centers, and 1 player of any position. Each starter's best 2 games of the week count, and your captain earns 1.5 times.</p><p>Set your lineup before Monday. If you forget, last week's lineup plays again. Nobody else can see it until the week starts. Stats update each morning.</p><p>You get 2 add/drops a week. A new player can start from the next Monday.</p>")}
  ${card("Playoffs", "<p>The top 4 teams play off in the last two weeks, and the final ends March 14, during conference tournament week. Leagues with 2 or 3 teams go straight to a final. The better record wins a tie.</p>")}
  ${card("Older leagues", "<p>Leagues that started before lineups keep their rules: 8 players, and your best 5 of the week count.</p>")}
  ${card("Trades", "<p>During the season, offer another team 1, 2 or 3 players for the same number of theirs. If they accept, the trade is final and counts from the next day. If a player in an offer leaves their team first, the offer is called off.</p><p>Robots answer right away, based on projections.</p>")}
  ${card("Takeover", "<p>The March game, for 8 teams. After the bracket comes out on March 14, everyone drafts 8 tournament players. Robots fill empty spots.</p><p>There are three weekends. Each one, you play one other team. Start 5 players, and every fantasy point they score that weekend counts. Players lock at noon Eastern on the day of their first game.</p><p>If you win, you take all of their players who are still in the tournament. If you lose, you join the winner's side and suggest who they should start. If a robot beats you, you run its side.</p><p>Players move the morning after each weekend. The last side standing on April 5 wins.</p>")}
  ${card("Add Heave to your phone", "<p><b>iPhone:</b> open this site in Safari, tap Share, then Add to Home Screen.</p><p><b>Android:</b> open it in Chrome, tap the three dots, then Add to Home screen.</p>")}`;
}
