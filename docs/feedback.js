// Send feedback, the one question after someone's first week, and the manager's list of both. Uses the helpers in app.js, shell.js, practice.js and manager.js.
const feedback = { trail: [], words: "", ask: "" };
const onPhone = () => matchMedia("(max-width:767px)").matches;

// The last few pages, so a note about "this page" can be understood. They stay in this tab unless someone sends feedback.
function trailAdd(hash) {
  const page = hash.startsWith("collection/") ? "collection" : hash; // someone's private link stays private
  if (page === "account" || !/^[a-z0-9/-]{1,100}$/.test(page) || feedback.trail[0] === page) return;
  feedback.trail = [page, ...feedback.trail.filter((x) => x !== page)].slice(0, 4);
}
// A league's front page is a waiting room, then a draft, then the matchup.
const trailNow = () => feedback.trail.map((x) => {
  const id = x.startsWith("league-") && x.slice(7), status = id && (shell.guests.get(id) || shell.mine?.find((t) => t.league_id === id)?.leagues)?.status;
  return status === "open" ? `lobby/${id}` : status === "drafting" ? `draft/${id}` : x;
});

// One box and a button. `send` gets the words, and `thanks` is what they see after.
function wordsSheet(title, html, label, button, send, thanks, words = "") {
  const box = openSheet(title, `<h2>${title}</h2>${html}<form id="words"><label class="more">${label}<textarea name="words" maxlength="1000" rows="5" required>${esc(words)}</textarea></label><p class="note bad" role="alert" hidden></p><button>${button}</button></form>`);
  const form = box.querySelector("form"), note = form.querySelector(".note"), go = form.querySelector("button");
  form.addEventListener("submit", async (e) => {
    e.preventDefault(); go.disabled = true; note.hidden = true;
    try { await send(form.words.value.trim()); form.outerHTML = `<p role="status"><b>Thanks, we got it.</b> ${thanks}</p>`; }
    catch (err) { note.textContent = err.message; note.hidden = false; go.disabled = false; }
  });
  return form;
}
addEventListener("click", (e) => {
  if (!e.target.closest?.("[data-feedback]")) return;
  const form = wordsSheet("Send feedback", "", "What confused you or bugged you?", "Send feedback",
    async (words) => { await q(sb.rpc("send_feedback", { p_words: words, p_pages: trailNow(), p_phone: onPhone() })); feedback.words = ""; }, "Every note gets read.", feedback.words);
  form.querySelector("button").insertAdjacentHTML("beforebegin", `<p class="dim">Only the person who runs Heave sees this. It comes with your username, the last few pages you opened and whether you're on a phone.</p>`);
  form.words.oninput = () => { feedback.words = form.words.value; }; // closing the card by accident doesn't lose it
});
const feedbackBox = () => `<section><h2>Help make Heave better</h2><p>Did something confuse you or bug you? Tell us. It's private.</p><button type="button" class="plain" data-feedback>Send feedback</button></section>`;

// "Would you play again next week?" shows on Today once, after the first week of a season league. The database decides; this only avoids asking it every time.
const weekHtml = () => (user && feedback.ask === user.id ? `<section id="week-ask"><h2>Would you play again next week?</h2><p class="dim">You finished your first week. Be honest, it helps us most.</p>
  <div class="actions"><button type="button" class="plain" data-again="yes">Yes</button><button type="button" class="plain" data-again="no">No</button><button type="button" class="link" data-again="">Skip</button></div></section>` : "");
async function weekAsk(teams, me) {
  const today = day(easternDay()), first = teams.some(({ team: { leagues: l } }) => l.status === "active" && l.mode === "season" && today - day(l.starts_on) >= 7 * DAY && today - day(l.starts_on) <= 20 * DAY);
  if (!first || feedback.ask === user.id || recall("week-asked") === user.id) return;
  const who = user.id;
  if (!(await q(sb.rpc("week_question")))) { remember("week-asked", who); return; }
  if (user?.id !== who) return;
  feedback.ask = who;
  if (me === run && $("week-spot")) $("week-spot").innerHTML = weekHtml();
}
addEventListener("click", async (e) => {
  const b = e.target.closest?.("[data-again]");
  if (!b) return;
  const all = b.parentElement.querySelectorAll("button"), again = b.dataset.again ? b.dataset.again === "yes" : null;
  all.forEach((x) => (x.disabled = true));
  try { await q(sb.rpc("answer_week", { p_again: again })); } catch (err) { all.forEach((x) => (x.disabled = false)); return say(err.message); }
  remember("week-asked", user.id); feedback.ask = "";
  $("week-ask")?.remove();
  if (again === null) return;
  wordsSheet(again ? "Good to hear" : "Thanks for being honest", `<p>Your answer is saved. You can add to it or close this.</p>`, again ? "What would make it even better?" : "What would bring you back?", "Send",
    (words) => q(sb.rpc("answer_week", { p_again: again, p_words: words })), "Every note gets read.");
});

// The manager's list.
const reportTabs = (on) => (isManager() ? `<nav class="segment" aria-label="Reports or feedback">${[["reports", "Reports"], ["feedback", "Feedback"]].map(([k, t]) => `<a href="#${k}"${k === on ? ' class="on" aria-current="page"' : ""}>${t}</a>`).join("")}</nav>` : "");
const PAGE_NAMES = { home: "Today", season: "New league", takeover: "Takeover", start: "Start a league", help: "How to play", privacy: "Privacy", "fair-play": "Fair play", collection: "My collection", mock: "Mock draft", practice: "Practice week", "practice-games": "Practice", "practice-takeover": "Practice Takeover",
  lobby: "Waiting room", draft: "Draft room", squad: "My team", lineup: "My team", five: "My team", team: "Customize team", plan: "Game plan", match: "Matchup", clash: "Matchup", players: "Players", moves: "Players", table: "League", rules: "League rules", trades: "Trades", chat: "Chat", recap: "Recap" };
const pageName = (x) => (x.startsWith("league-") ? "Matchup" : x.startsWith("player-") ? "A player's page" : PAGE_NAMES[x.split("/")[0]] || "Another page");
async function feedbackDesk(me, done = false) {
  const s = await q(sb.rpc("manager_feedback", { p_done: done }));
  if (me !== run) return;
  const row = (r) => {
    const id = r.pages.map((x) => x.match(/[0-9a-f]{8}-[0-9a-f-]{27}/)?.[0]).find((x) => s.leagues[x]), names = [...new Set(r.pages.map(pageName))];
    const facts = [r.kind === "week" ? "After their first week" : names.length ? `Was on ${names[0]}${names.length > 1 ? `, and before that ${names.slice(1).join(", ")}` : ""}` : "", id ? `In <a href="#manage-league/${id}">${esc(s.leagues[id])}</a>` : "", r.phone === null ? "" : r.phone ? "On a phone" : "On a computer"];
    return `<section class="case fb" data-id="${Number(r.id)}"><h2>${esc(r.username)}${r.again === null ? "" : ` <span class="tag">${r.again ? "Would play again" : "Wouldn't play again"}</span>`}</h2><p class="fb-words">${esc(r.words)}</p>
      <p class="dim">${[...facts, ago(r.created_at)].filter(Boolean).join(". ")}.</p><button type="button" class="plain">${done ? "Move back to new" : "Mark as done"}</button></section>`;
  };
  $("app").innerHTML = `<h1 class="small">Reports</h1>${reportTabs("feedback")}
  ${s.yes + s.no ? `<section><h2>Would you play again next week?</h2><p class="dim">Everyone gets asked once, after their first week.</p><div class="tiles">${deskTile(s.yes, "Said yes")}${deskTile(s.no, "Said no")}</div></section>` : ""}
  <nav class="chips" aria-label="Which feedback"><button type="button" class="chip" aria-pressed="${!done}">New (${s.new})</button><button type="button" class="chip" aria-pressed="${done}">Done (${s.done})</button></nav>
  ${s.rows.map(row).join("") || `<section><p class="dim">${done ? "Nothing marked as done yet." : "No new feedback right now."}</p></section>`}${s[done ? "done" : "new"] > s.rows.length ? `<p class="dim">Showing the newest ${s.rows.length}.</p>` : ""}`;
  const again = (to) => feedbackDesk(me, to).catch((err) => say(err.message));
  document.querySelectorAll(".chips .chip").forEach((b, i) => { b.onclick = () => again(!!i); });
  document.querySelectorAll(".fb button").forEach((b) => { b.onclick = async () => {
    b.disabled = true;
    try { await q(sb.rpc("settle_feedback", { p_id: Number(b.closest(".fb").dataset.id), p_done: !done })); desk.at = 0; refreshDesk(); await again(done); }
    catch (err) { b.disabled = false; say(err.message); }
  }; });
}
