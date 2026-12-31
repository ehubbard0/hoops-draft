// Public leagues: strangers join one all day, and it drafts itself at 9 PM Eastern. Uses the helpers in app.js.
const publicNext = async () => { try { return (await q(sb.rpc("public_next")))[0] || {}; } catch { return {}; } }; // the page still works without it
const clockTime = (at) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
// "tonight at 9:00 PM", in the reader's own time zone.
const draftTime = (at) => `${draftDay(at)} at ${clockTime(at)}`;
function draftDay(at) {
  const d = new Date(at), days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5);
  return days === 0 ? (d.getHours() >= 17 ? "tonight" : "today") : days === 1 ? (d.getHours() >= 17 ? "tomorrow night" : "tomorrow") : d.toLocaleDateString("en-US", days > 6 ? { weekday: "long", month: "short", day: "numeric" } : { weekday: "long" });
}
const peopleIn = (n) => (n ? `${n} ${n === 1 ? "person is" : "people are"} in so far.` : "Be the first one in.");

// The invitation, for any page that offers it. Pass a button to use instead of the link.
function publicCard(next, button = `<a class="btn" href="#start">Join a public league</a>`) {
  if (!next.at) return "";
  return next.mine ? `<section><h2>Your public league</h2><p>It drafts ${draftTime(next.at)}.</p><a class="btn" href="#league-${next.mine}">Open it</a></section>`
    : `<section><h2>Play new people</h2><p>Join a public league of 8 teams. The draft is <b>${draftTime(next.at)}</b>, and robots take any empty spots. ${peopleIn(next.people)}</p>${button}</section>`;
}

// The room before the draft.
function publicRoom(league, teams, myTeam) {
  const people = teams.length, late = new Date(league.drafts_at) <= new Date();
  $("app").innerHTML = `<h1>${esc(league.name)}</h1>
  <section class="count"><p>${late ? "The draft is about to start" : `The draft starts ${draftTime(league.drafts_at)}`}</p><strong id="until" role="timer"></strong>
  <p>${myTeam ? "Come back to this page a few minutes early. You get 60 seconds for each pick, so set aside about an hour." : "You'll get 60 seconds for each pick."}</p>
  ${myTeam ? `<div id="nudge"></div><div class="ctas"><button type="button" class="plain" id="remind">Add to my calendar</button><button type="button" class="plain" id="invite">Invite friends</button></div><p class="plain-links"><a href="#chat/${league.id}">League chat</a><a href="#mock">Practice with a mock draft</a></p>` : user ? `<form id="join"><input name="team" placeholder="Your team name" aria-label="Your team name" minlength="2" maxlength="30" required><button>Join</button></form>` : `<a class="cta" href="#signup">Create an account to join</a>`}</section>
  <section><h2>Teams (${people} of ${league.max_teams})</h2>${teams.map((t) => `<h3 class="teamhead">${teamTag(t)}${t === myTeam ? ` <a class="pill small" href="#team/${t.id}">Customize</a>` : ""}${reportTeam(t)}</h3>`).join("")}${people < league.max_teams ? `<p class="dim">Robots take the ${count(league.max_teams - people, "empty spot")} if nobody else joins.</p>` : ""}</section>
  <section><h2>Good to know</h2><ul class="adds"><li>If you miss the draft, Heave picks good players for you.</li><li>Your first week starts the Monday after the draft.</li><li>Trades have to be close in projected points.</li><li>If you don't open Heave for two weeks, a robot takes over your team.</li></ul>${myTeam ? `<button type="button" class="plain" id="leave">Leave this league</button>` : ""}</section>`;
  countTo(league.drafts_at);
  if (myTeam) {
    $("invite").onclick = () => inviteSheet(league);
    remindMe($("nudge"), "We'll remind you 15 minutes before.");
    $("remind").onclick = () => calendarFile(league);
    $("leave").onclick = async () => {
      if (!confirm(`Leave ${league.name}?`)) return;
      try { await q(sb.rpc("leave_league", { p_league: league.id })); forgetShell(); shell.mine = null; location.hash = "home"; } catch (err) { say(err.message); }
    };
  }
  onSubmit("join", async (v) => { await q(sb.rpc("join_league", { p_league: league.id, p_team: v.team })); forgetShell(); render(); });
}

// Count down to a draft, second by second. Days away, the hours are enough.
function countTo(at) {
  const paint = () => {
    const el = $("until"); if (!el) return clearInterval(draft.tick);
    const s = (new Date(at) - Date.now()) / 1000, days = Math.floor(s / 86400);
    el.textContent = s <= 0 ? "Any second now" : days ? `${count(days, "day")}, ${count(Math.floor((s % 86400) / 3600), "hour")}` : clockText(s);
  };
  clearInterval(draft.tick); draft.tick = setInterval(paint, 1000); paint();
}

// A calendar event for the draft, with a reminder 10 minutes before.
function calendarFile(league) {
  const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]|\.\d+/g, ""), at = Date.parse(league.drafts_at);
  const text = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Heave//EN", "BEGIN:VEVENT", `UID:${league.id}@heavehoops.app`, `DTSTAMP:${stamp(Date.now())}`, `DTSTART:${stamp(at)}`, `DTEND:${stamp(at + 60 * 6e4)}`,
    `SUMMARY:Heave draft: ${league.name}`, `URL:${location.href}`, `DESCRIPTION:${location.href}`, "BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:Your Heave draft starts soon", "TRIGGER:-PT10M", "END:VALARM", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/calendar" })); a.download = "heave-draft.ics"; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// Once a day, note that this person is still around, so a robot doesn't take their team.
function stillHere() {
  keepReminders();
  const today = easternDay();
  if (!user || recall("seen") === user.id + today) return;
  sb.rpc("seen").then(({ error }) => { if (!error) remember("seen", user.id + today); });
}
