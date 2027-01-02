// Joining a friend's league in one go: name a team, make an account, and you're in. Uses the helpers in app.js, rules.js, invite.js and reminders.js.
// The team name waits on this device while someone signs up, even if they leave for Google or a confirmation email.
const JOIN_WAIT = 864e5; // a day
function joinWaiting(id) {
  try { const j = JSON.parse(recall("joining")); return j.league === id && Date.now() - j.at < JOIN_WAIT ? j.team : ""; } catch { return ""; }
}
// Back from signing up: join with the name they picked. True if the page is being drawn again.
// Signing in draws the page more than once, so everyone waits for the same join.
let joiningNow = null;
async function finishJoin(league, teams, myTeam, me) {
  const team = user && joinWaiting(league.id);
  if (!joiningNow) {
    if (!team) return false;
    remember("joining", ""); // first, so it only happens once
    if (myTeam || league.status !== "open" || teams.length >= league.max_teams || isManager()) return false;
    joiningNow = joinLeague(league.id, team).catch((err) => { carry.team = team; setTimeout(() => say(err.message), 300); }).finally(() => { joiningNow = null; });
  }
  await joiningNow;
  if (me === run) render();
  return true;
}
async function joinLeague(id, team) { await q(sb.rpc("join_league", { p_league: id, p_team: team })); forgetShell(); }

const paceWords = (s) => (s < 60 || s === 90 ? `${s} seconds` : s < 3600 ? count(s / 60, "minute") : count(s / 3600, "hour"));
const joinSteps = (l, cut) => `<ol class="steps"><li><i>1</i><span><b>Draft ${l.roster_size} players together</b><span>Take turns picking.${l.pick_seconds ? ` You get ${paceWords(l.pick_seconds)} a pick.` : ""}</span></span></li>
  <li><i>2</i><span><b>Each starter gets one score a week</b><span>Lock in a good game, or wait for a better one.</span></span></li>
  <li><i>3</i><span><b>Most points by Sunday wins the week</b><span>${cut ? `The top ${cut} teams play for the title.` : `The season ends ${shortDate(day(lastDayOf(l)))}.`}</span></span></li></ol>
  <details class="fold"><summary>All the rules</summary><ul class="rule-list">${lockInRules(l, l.max_teams, cut).map((x) => `<li>${x}</li>`).join("")}</ul></details>`;
const roomTeams = (l, teams, mine) => teams.map((t) => `<h3 class="teamhead">${teamTag(t)}${t === mine ? ` <a class="pill small" href="#team/${t.id}">Customize</a>` : ""}${t.is_bot ? ' <span class="tag">Robot</span>' : ""}${reportTeam(t)}</h3>`).join("");
const draftLine = (l) => (!l.drafts_at ? "" : new Date(l.drafts_at) <= new Date() ? "The draft is about to start." : `The draft starts by itself <b>${draftTime(l.drafts_at)}</b>.`);

// Someone with the link who isn't in yet.
function inviteRoom(league, teams, cut) {
  const typed = $("join")?.elements.team.value, fresh = TEAM_NAMES.filter((x) => !teams.some((t) => t.name === x)), name = typed || carry.team || fresh[Math.floor(Math.random() * fresh.length)] || "";
  carry.team = name; // so the page can redraw without changing it
  $("app").innerHTML = `<p class="eyebrow">You're invited to</p><h1>${esc(league.name)}</h1><p>Draft college basketball players, and face a new team every week.</p>
  <section><h2>Name your team</h2><form id="join" class="join-form"><input name="team" value="${esc(name)}" aria-label="Team name" minlength="2" maxlength="30" autocomplete="off" required><button class="cta">Join this league</button></form>
  <p class="dim">${user ? "It's free, and you can change the name later." : `Free. Next, you'll make an account, and then you're in. Have one already? <a href="#signin">Sign in</a>.`}</p></section>
  <section><h2>How it works</h2>${joinSteps(league, cut)}<p><a class="pill" href="#practice">Try it in one minute</a></p></section>
  <section><h2>${teams.length} of ${count(league.max_teams, "team")} ${teams.length === 1 ? "is" : "are"} here</h2>${league.drafts_at ? `<p>${draftLine(league)}</p>` : ""}${roomTeams(league, teams)}${reportLeague(league)}</section>`;
  onSubmit("join", async (v) => {
    const team = v.team.trim();
    if (!user) { remember("joining", JSON.stringify({ league: league.id, team, at: Date.now() })); location.hash = "signup"; return; }
    await joinLeague(league.id, team); render();
  });
}

// In, and waiting for the draft. Whoever runs the league has their own page with the controls.
function waitingRoom(league, teams, mine, cut) {
  const at = league.drafts_at, n = teams.length, full = n >= league.max_teams, runs = teams.find((t) => t.user_id === league.owner);
  $("app").innerHTML = `<p class="eyebrow">You're in</p><h1>${esc(league.name)}</h1>
  <section><h2>${n} of ${count(league.max_teams, "team")} are here</h2>${roomTeams(league, teams, mine)}
  ${at ? `<strong id="until" class="until" role="timer"></strong>` : ""}<p>${at ? `${draftLine(league)} ${full ? "" : "Robots take any empty spots. "}Come back to this page a few minutes early.` : `The draft begins when ${runs ? esc(runs.name) : "the person running the league"} starts it.`}</p>
  <div id="nudge"></div><div class="room-buttons">${full ? "" : `<button id="invite" class="plain">Invite another friend</button>`}<a class="btn alt" href="#chat/${league.id}">League chat${shell.unread.get(league.id) ? ` (${shell.unread.get(league.id)})` : ""}</a>${at && new Date(at) > new Date() ? `<button type="button" class="plain" id="remind">Add to my calendar</button>` : ""}</div></section>
  <section><h2>While you wait</h2><p>Play a practice week, or try out your picks in a mock draft. Neither one counts.</p><div class="room-buttons"><a class="btn alt" href="#practice">Practice week</a><a class="btn alt" href="#mock">Mock draft</a></div></section>
  <section><h2>How it works</h2>${joinSteps(league, cut)}${reportLeague(league)}</section>`;
  remindMe($("nudge"), at ? "We'll remind you 15 minutes before." : "We'll tell you when the draft starts.");
  if ($("invite")) $("invite").onclick = () => inviteSheet(league);
  if ($("remind")) $("remind").onclick = () => calendarFile(league);
  if (at) countTo(at);
}
