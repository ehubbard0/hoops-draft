// Reports, the admin's list of them, and the privacy and fair play pages. Uses the helpers in app.js and shell.js.
const SAFE_LINKS = `<p class="plain-links safe-links"><a href="#fair-play">Fair play</a><a href="#privacy">Privacy</a></p>`;
const REASONS = { name: "The name is rude or hateful", unfair: "Cheating or teaming up", other: "Something else" };

// A small Report button. Robots, my own team and visitors don't get one.
const reportTeam = (t) => (user && !isManager() && t.user_id && t.user_id !== user.id ? `<button type="button" class="link report" data-report="${t.league_id}/${t.id}" data-said="${esc(t.name)}">Report</button>` : "");
const reportLeague = (l) => (user && !isManager() && !l.is_public && l.owner !== user.id ? `<p><button type="button" class="link report" data-report="${l.id}/" data-said="${esc(l.name)}">Report this league's name</button></p>` : "");

addEventListener("click", (e) => {
  const from = e.target.closest?.("[data-report]");
  if (!from) return;
  const [league, team] = from.dataset.report.split("/"), said = from.dataset.said;
  const reasons = team ? REASONS : { name: REASONS.name, other: REASONS.other };
  const box = openSheet("Report", `<h2>Report ${esc(said)}</h2><form id="report"><fieldset><legend>What's wrong?</legend>${Object.entries(reasons).map(([k, text], i) =>
    `<label class="choice"><input type="radio" name="reason" value="${k}"${i ? "" : " checked"}><span>${text}</span></label>`).join("")}</fieldset>
    <label class="more">Anything to add? (optional)<textarea name="note" maxlength="300" rows="3"></textarea></label><p class="dim">They won't be told who reported them.</p><p class="note bad" role="alert" hidden></p><button>Send report</button></form>`);
  const form = box.querySelector("form"), note = form.querySelector(".note"), go = form.querySelector("button");
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault(); go.disabled = true; note.hidden = true;
    const v = Object.fromEntries(new FormData(form));
    try {
      await q(sb.rpc("send_report", { p_league: league, p_team: team || null, p_reason: v.reason, p_note: v.note }));
      form.outerHTML = `<p role="status"><b>Thanks, we got it.</b> We'll take a look.</p>`;
      from.replaceWith(Object.assign(document.createElement("span"), { className: "dim", textContent: "Reported" }));
    } catch (err) { note.textContent = err.message; note.hidden = false; go.disabled = false; }
  });
});

// Whether I manage Heave. Remembered on this device so other people's visits don't ask every time.
// This only picks which screens to draw. The database checks again before it answers a manager.
const isManager = () => !!user && recall("admin") === user.id;
async function checkAdmin() {
  const who = user.id;
  let yes;
  try { yes = await q(sb.rpc("is_admin")); } catch { return isManager(); } // no signal isn't a no
  if (user?.id !== who) return false;
  remember("admin", yes ? who : ""); remember("admin-asked", who);
  return yes;
}
// After someone signs in, find out once whether they get the manager view. A manager is asked again every visit.
async function findManager() {
  const was = isManager();
  if (desk.asked === user?.id) return;
  desk.asked = user?.id;
  if (user && (was || recall("admin-asked") !== user.id) && (await checkAdmin()) !== was) { shell.key = ""; render(); }
}
async function reportAlert() {
  if (!user || recall("admin") !== user.id) return "";
  const n = (await Promise.all(["open_reports", "open_chat_reports"].map((x) => q(sb.rpc(x)).catch(() => [])))).flat().length;
  return n ? `<a class="alert" href="#reports">${count(n, "report")} to review &rarr;</a>` : "";
}

async function reportsView(me) {
  const [list, talk] = await Promise.all([q(sb.rpc("open_reports")), chatReports(() => { forgetShell(); desk.at = 0; render(); })]);
  if (me !== run) return;
  const kind = (r) => (r.team_id ? `Team in <a href="#league-${r.league_id}">${esc(r.league)}</a>` : `<a href="#league-${r.league_id}">League name</a>`);
  $("app").innerHTML = `<h1 class="small">Reports</h1>${reportTabs("reports")}${list.length || talk.n ? "" : `<section><h2>All clear</h2><p>Nothing to review right now.</p></section>`}${list.map((r) => `<section class="case" data-id="${Number(r.id)}">
    <h2>${esc(r.said)}</h2><p class="dim">${kind(r)}. ${count(r.people, "person").replace("persons", "people")} reported it, first on ${new Date(r.since).toLocaleDateString("en-US", { month: "short", day: "numeric" })}.</p>
    <p><b>${REASONS[r.reason]}</b></p>${r.notes.map((x) => `<blockquote>${esc(x)}</blockquote>`).join("")}
    ${r.hidden ? `<p>Hidden for now, because three people reported it. It shows as <b>${esc(r.now_named)}</b>.</p>` : r.now_named !== r.said ? `<p>They already changed it to <b>${esc(r.now_named)}</b>.</p>` : ""}
    ${r.removed_before ? `<p>${count(r.removed_before, "earlier report")} about this person ${r.removed_before === 1 ? "was" : "were"} upheld.</p>` : ""}${r.is_suspended ? `<p>Already kept out of public leagues.</p>` : ""}
    <div class="ctas"><button type="button" data-do="keep" class="plain">${r.reason === "name" ? "Name is fine" : "No problem here"}</button><button type="button" data-do="remove">${r.reason === "name" ? "Remove the name" : "Agree with report"}</button>${r.is_suspended ? "" : `<button type="button" data-do="suspend" class="stop">${r.reason === "name" ? "Remove it and block" : "Agree and block"} from public leagues</button>`}</div></section>`).join("")}`;
  $("app").append(talk.box);
  $("app").querySelectorAll(":scope > .case [data-do]").forEach((b) => b.onclick = async () => {
    const all = b.closest(".ctas").querySelectorAll("button");
    all.forEach((x) => (x.disabled = true));
    try { await q(sb.rpc("settle_report", { p_id: Number(b.closest(".case").dataset.id), p_action: b.dataset.do })); forgetShell(); desk.at = 0; render(); }
    catch (err) { all.forEach((x) => (x.disabled = false)); say(err.message); }
  });
}

const CONTACT = () => (cfg.contact ? `Email <a href="mailto:${esc(cfg.contact)}">${esc(cfg.contact)}</a>.` : "");
const pageOf = (title, lead, parts) => { $("app").innerHTML = `<h1 class="small">${title}</h1><p class="dim">${lead}</p>${parts.filter((x) => x[1]).map(([h, b]) => `<section><h2>${h}</h2>${b}</section>`).join("")}${SAFE_LINKS}`; };

function fairPlayView() {
  pageOf("Fair play", "The short list of rules for playing on Heave.", [
    ["Keep names clean", "<p>No slurs, hate, threats, sexual names, or names that single out a real person to hurt them. This covers your username, team, logo and league.</p>"],
    ["Keep chat kind", "<p>Trash talk is fine. Hate, threats, harassment and sexual messages aren't. Tap a message to report it or hide that person.</p>"],
    ["Play it straight", "<ul><li>One team per person in each league.</li><li>Don't team up with someone to help one of you win.</li><li>Don't use bots or scripts to play for you.</li></ul>"],
    ["Be who you are", "<p>Don't pretend to be Heave, a school or another person.</p>"],
    ["See something?", "<p>Tap <b>Report</b> next to a team before the draft, or open the team in the League tab after it. They won't be told who reported them.</p>"],
    ["What happens next", "<p>We can remove a name, delete a message, limit someone to ready-made lines, and keep someone out of public leagues. A name or message that three people report is hidden until we look at it.</p>"],
    ["No prizes, no betting", "<p>Heave is free and just for fun. There's no entry fee and no prize money.</p>"],
    ["Age", "<p>You need to be at least 13 to have an account.</p>"],
    ["Questions", CONTACT() && `<p>${CONTACT()}</p>`],
  ]);
}

function privacyView() {
  pageOf("Privacy", "What Heave keeps about you, in plain words. Last updated December 31, 2026.", [
    ["The short version", "<p>We keep what we need to run your leagues. We don't sell your information, show ads, or track you on other sites.</p>"],
    ["What we keep", "<ul><li><b>Your account:</b> your email, username and password. Your password is scrambled, so we can't read it.</li><li><b>If you use Google:</b> the name, email and picture link Google sends us. We don't show your Google name or picture to anyone.</li><li><b>If you use Apple:</b> the email Apple sends us. You can choose to hide your real one.</li><li><b>What you do in the game:</b> teams, leagues, picks, lineups, trades, reactions and the player cards you earn.</li><li><b>The last day you visited,</b> so a robot can take over a team nobody is using.</li><li><b>Visit totals:</b> how many people open Heave each day, which pages they open, what kind of site sent them, and if they're on a phone or a computer. These are only totals, with nothing that says who you are.</li><li><b>If you turn on reminders:</b> the address your browser gives us to reach that phone or computer. Turning them off deletes it.</li><li><b>Chat messages</b> you send, until you delete them or your account.</li><li><b>Reports</b> you send, and reports about you.</li><li><b>Feedback</b> you send, with your username, the last few pages you opened and whether you were on a phone. Only the person who runs Heave can read it. It's deleted with your account.</li></ul>"],
    ["What other people can see", "<p>Treat your username, team name, league names, picks, trades and past lineups as public. Leagues with friends stay off our lists, but anyone with the link can look at them. Your email is never shown.</p><p>Your card collection is private until you make a link for it. Then anyone with the link can see your username and your cards, until you stop sharing.</p><p>Only the people in a league can see its chat. Someone from Heave reads a message only when a person reports it.</p>"],
    ["Companies that help us", "<ul><li><b>Supabase</b> stores accounts and leagues.</li><li><b>Cloudflare</b> delivers the site.</li><li><b>Google</b> handles Continue with Google, sends our emails and provides our lettering.</li><li><b>Apple</b> handles Continue with Apple, if you use it.</li><li><b>Your browser's maker</b> (Google, Apple, Mozilla or Microsoft) passes along reminders, if you turn them on. They're locked so only your device can read them.</li><li><b>jsDelivr</b> delivers a piece of code the site needs.</li></ul><p>Like any website, they can see your internet address when your browser connects to them.</p>"],
    ["On your device", "<p>Your browser remembers that you're signed in, which tips you've closed, the last day you visited, your practice team, and the last scores you saw so pages open faster. Signing out clears those scores. We don't use advertising cookies.</p>"],
    ["Your choices", `<p>You can change your username, email and password, or delete your account, on the <a href="#account">Account</a> page. Deleting removes your email, username and sign in right away. Our nightly backups keep a copy for up to 30 days, then that's gone too. A robot takes over your teams in leagues that already started, and their past results stay.</p>`],
    ["Children", "<p>Heave isn't for anyone under 13. If we learn that a younger child has an account, we'll delete it.</p>"],
    ["Changes", "<p>If this page changes in a way that matters, we'll say so on the site.</p>"],
    ["Questions", CONTACT() && `<p>${CONTACT()}</p>`],
  ]);
}
