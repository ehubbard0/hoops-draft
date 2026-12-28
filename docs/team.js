// Matchups, add/drop, how to play and password reset. Uses the helpers in app.js.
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
  const season = league.mode === "season";
  const first = day(league.starts_on), last = season ? Math.floor((day("2027-03-14") - first) / WEEK) : 0;
  w = Math.min(Math.max(w || 0, 0), last);
  const start = first + w * WEEK, stop = season ? start + 6 * DAY : Infinity;
  const team = teams.find((t) => t.id === teamId) || teams[0];
  const pair = season ? matchups(teams, w).find((m) => m.includes(team)) : [team];
  const sides = pair.filter(Boolean);
  const colors = await teamColors(spots.map((s) => s.players));
  if (me !== run) return;

  const column = (t) => {
    // Everyone who was on the team at some point during this week.
    const rows = new Map();
    for (const s of spots) {
      if (s.team_id !== t.id || day(s.from_date) > stop) continue;
      if (s.to_date && (day(s.to_date) <= start || s.to_date <= s.from_date)) continue;
      const score = scores.find((x) => x.team_id === t.id && x.player_id === s.player_id && (!season || day(x.week) === start));
      rows.set(s.player_id, { s, points: Number(score?.points || 0), games: score?.games || 0 });
    }
    const list = [...rows.values()].sort((a, b) => b.points - a.points);
    const counts = (x, i) => x.games > 0 && (!season || i < 5);
    const total = list.reduce((n, x, i) => n + (counts(x, i) ? x.points : 0), 0);
    return `<section><h2 class="total">${teamTag(t)} <b>${total.toFixed(1)}</b></h2><ul class="lineup">${list.map((x, i) =>
      `<li class="${counts(x, i) ? "" : "bench"}">${playerLink(x.s.players, x.s.player_id, colors, true)}<span class="num"><b>${x.points.toFixed(1)}</b>${x.games} game${x.games === 1 ? "" : "s"}</span></li>`).join("")}</ul></section>`;
  };
  const nav = (k, label) => (k >= 0 && k <= last ? `<a href="#match/${id}/${k}/${team.id}">${label}</a>` : "<span></span>");
  $("app").innerHTML = `<p><a href="#league-${id}">&larr; ${esc(league.name)}</a></p>
  <h1 class="small">${season ? `Week ${w + 1}` : "Tournament points"}</h1>
  ${season ? `<div class="weeks">${nav(w - 1, "&larr; Last week")}<span class="dim">${shortDate(start)} to ${shortDate(stop)}</span>${nav(w + 1, "Next week &rarr;")}</div>` : ""}
  <div class="versus">${sides.map(column).join("")}</div>
  ${season ? `<p class="dim">Each team's best 5 count. Faded players don't add to the total.${sides.length === 1 ? " This is a bye week." : ""}</p>` : ""}`;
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
  <p class="dim">${left} of 2 moves left this week. A new player starts counting the next day.</p>
  <section><form id="swap"><label class="drop">Player to drop<select name="drop" required><option value="">Choose one</option>${mine.map((s) =>
    `<option value="${Number(s.player_id)}">${esc(s.players.name)} (${esc(s.players.team)})</option>`).join("")}</select></label></form></section>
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
  ${card("Draft", "<p>Teams take turns picking 8 players. The order reverses each round. If the pick clock runs out, you get the highest projected player left.</p>")}
  ${card("Scoring", table(["Stat", "Fantasy points"], [["Point", "1"], ["Rebound", "1.2"], ["Assist", "1.5"], ["Steal", "3"], ["Block", "3"], ["Turnover", "-1"]]))}
  ${card("Season Draft", "<p>Each Monday to Sunday you play one other team. Your best 5 players of the week count, so there is no lineup to set. Stats update each morning.</p><p>You get 2 add/drops a week. A new player starts counting the next day.</p>")}
  ${card("Trades", "<p>In a Season Draft league, offer another team 1, 2 or 3 players for the same number of theirs. If they accept, the trade is final and counts from the next day. If a player in an offer leaves their team first, the offer is called off.</p><p>Robots answer right away, based on projections.</p>")}
  ${card("Tourney Pool", "<p>Draft tournament players after Selection Sunday. Every point from all 8 counts until they're knocked out. No add/drop or trades.</p>")}
  ${card("Add Buzzer to your phone", "<p><b>iPhone:</b> open this site in Safari, tap Share, then Add to Home Screen.</p><p><b>Android:</b> open it in Chrome, tap the three dots, then Add to Home screen.</p>")}`;
}

function newPasswordView() {
  $("app").innerHTML = `<section><h2>Choose a new password</h2><form id="newpass">
  <input name="password" type="password" placeholder="New password (8+ characters)" autocomplete="new-password" minlength="8" required><button>Save</button></form></section>`;
  onSubmit("newpass", async ({ password }) => {
    await q(sb.auth.updateUser({ password }));
    location.hash = "season";
  });
}
