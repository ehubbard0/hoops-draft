// Pages open right away with the last answers from the database, then update if anything changed. Uses the helpers in app.js, shell.js and swipe.js.
// Every read goes through `q` in app.js, which asks here first. Drafts, lobbies and chat always wait for the real answer.
const quick = { kept: new Map(), asking: new Map(), turn: 0, saving: 0, changed: false, late: false, touching: 0, who: "", timer: null, ahead: new Set() };
const FRESH = 10e3, OLDEST = 864e5; // an answer this new isn't asked for again, and one a day old isn't shown
const QUICK_RPCS = new Set(["spots_now", "lock_check", "moves_this_week", "inactive_players", "public_next", "chat_unread", "live_behind", "league_pool", "league_scouting"]);
// These change nothing on a page, so what we have stays good. Any other call to the database makes the next page wait for fresh answers.
const QUIET_RPCS = new Set(["chat", "draft_clock", "my_reminders", "is_admin", "open_reports", "open_chat_reports", "owner_stats", "manager_home", "manager_scores", "manager_leagues", "manager_league", "manager_people", "manager_players", "manager_get_scores", "manager_feedback", "feedback_count", "settle_feedback", "send_feedback", "week_question", "answer_week", "shared_collection", "is_locked", "save_push", "drop_push"]);
const QUICK_TABS = new Set(["matchup", "team", "players", "table", "trades", "recap"]);
const NEVER = new Set(["picks", "draft_queues"]);

const quickPage = (hash = location.hash.slice(1) || "home") => {
  if (document.body.classList.contains("drafting") || hash.startsWith("rules/")) return false; // half-made changes there stay put
  const at = place(hash);
  return at.page === "home" || QUICK_TABS.has(at.tab) || hash.startsWith("player-") || at.page === "collection";
};
// What a request is: "read" can be kept, "change" makes what we have old, and "" is left alone.
function quickKind(ask) {
  if (!(ask?.url instanceof URL)) return ""; // signing in and the like
  const [, rpc, name] = ask.url.pathname.match(/\/rest\/v1\/(rpc\/)?([^/]+)$/) || [];
  if (rpc) return QUICK_RPCS.has(name) ? "read" : QUIET_RPCS.has(name) ? "" : "change";
  return ask.method !== "GET" ? "change" : NEVER.has(name) ? "" : "read";
}
const quickKey = (ask) => `${ask.url.pathname}${ask.url.search} ${JSON.stringify(ask.body ?? "")} ${new Headers(ask.headers).get("accept") || ""}${ask.isMaybeSingle ? "?" : ""}`;
// A league that's filling up or drafting changes by the second, so it's never kept.
const keepable = (data) => !(data?.status && data.mode && data.status !== "active") && !(Array.isArray(data) && data.some((x) => x?.leagues?.status === "drafting"));
// The database doesn't promise an order, so the same rows in another order are no news.
const sameAnswer = (a, b) => a === b || (a[0] === "[" && b[0] === "[" && a.length === b.length && JSON.stringify(JSON.parse(a).map((x) => JSON.stringify(x)).sort()) === JSON.stringify(JSON.parse(b).map((x) => JSON.stringify(x)).sort()));

// Ask the database, and keep the answer. Two parts of a page asking the same thing at once share it.
function quickAsk(key, ask) {
  const same = quick.asking.get(key);
  if (same?.turn === quick.turn) return same.answer;
  const turn = quick.turn, mine = { turn };
  mine.answer = (async () => {
    try {
      const { data, error, status } = await ask;
      if (error) throw Object.assign(error, { offline: !status });
      const text = JSON.stringify(data ?? null);
      if (turn === quick.turn && !quick.saving) {
        quick.kept.delete(key); // so the newest is last
        if (keepable(data)) quick.kept.set(key, { text, at: Date.now(), turn });
        if (quick.kept.size > 400) quick.kept.delete(quick.kept.keys().next().value);
      }
      return text;
    } finally { if (quick.asking.get(key) === mine) quick.asking.delete(key); }
  })();
  quick.asking.set(key, mine);
  return mine.answer;
}
async function quickRead(ask) {
  const key = quickKey(ask), old = quick.kept.get(key), age = old ? Date.now() - old.at : Infinity;
  if (!old || old.turn !== quick.turn || quick.saving || age > OLDEST || !quickPage()) return JSON.parse(await quickAsk(key, ask));
  if (age > FRESH) {
    const turn = quick.turn;
    quickAsk(key, ask).then((text) => { if (turn === quick.turn && !sameAnswer(text, old.text)) quick.changed = true; },
      (err) => { if (turn !== quick.turn) return; if (err.offline) quick.late = true; else { quick.kept.delete(key); quick.changed = true; } }).finally(quickSettle);
  }
  return JSON.parse(old.text);
}
async function quickChange(ask) {
  quick.saving++;
  try { return await ask; } finally { quick.saving--; quick.turn++; quickSettle(); }
}

// Once every answer is in, draw the page again if any of them were news. It waits while someone is in the middle of something.
const handsFull = () => !!(quick.saving || quick.asking.size || Date.now() - quick.touching < 3000 || swipe.busy || swipe.on || slide.on || $("sheet") || document.querySelector(".spots .picked") || document.body.matches(".walk-in") || document.querySelector(".rise") || /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName));
function quickSettle() {
  clearTimeout(quick.timer);
  if (quick.asking.size) return;
  if (quick.late) { quick.late = false; say("Heave can't reach its server, so these scores may be old."); quick.told = true; }
  else if (quick.told) { quick.told = false; say(""); }
  if (!quick.changed) return;
  if (handsFull()) { quick.timer = setTimeout(quickSettle, 300); return; }
  quick.changed = false;
  forgetShell(); hurt.at = 0; // the menu and the injury tags may be old too
  if (quickPage()) render(); else refreshShell(location.hash.slice(1) || "home");
}
addEventListener("touchstart", () => { quick.touching = Date.now(); }, { passive: true });
for (const x of ["touchend", "touchcancel"]) addEventListener(x, () => { quick.touching = 0; }, { passive: true });

// Get my team, this week's matchup and the players ready while someone looks at another page. The pages stop before drawing when they aren't the one open.
function quickAhead() {
  clearTimeout(quick.next);
  if (!user || navigator.connection?.saveData) return;
  quick.next = setTimeout(async () => {
    const at = place(location.hash.slice(1) || "home"), team = shell.mine?.find((t) => t.league_id === at.league) || (at.page === "home" && shell.mine?.find((t) => t.leagues.status === "active"));
    if (!team || team.leagues.status !== "active" || team.leagues.mode !== "season" || !quickPage()) return;
    const id = team.league_id, l = team.leagues, off = -1; // no page has this number, so nothing is drawn
    const jobs = { team: () => squadView(id, off), matchup: async () => { const [league, teams] = await leagueFirst(id); await matchView(league, teams, null, "", off); }, players: () => playersView(id, off) };
    for (const [tab, get] of Object.entries(jobs)) {
      const name = `${id}/${tab}`;
      if (tab === at.tab) { quick.ahead.add(name); continue; }
      if (quick.ahead.has(name) || document.hidden) continue;
      quick.ahead.add(name);
      try { await get(); } catch { quick.ahead.delete(name); return; }
    }
  }, 1200);
}
// Every league page starts with these two.
const leagueFirst = (id) => Promise.all([q(sb.from("leagues").select("*").eq("id", id).single()), q(sb.from("teams").select("*").eq("league_id", id).order("slot"))]);

// The answers stay in this browser between visits, for the person they belong to. Signing out clears them.
function quickSave() {
  let room = 12e5; const list = [];
  for (const [key, x] of [...quick.kept].reverse()) if (x.turn === quick.turn && x.text.length < 2e5 && (room -= x.text.length + key.length) > 0) list.push([key, x.at, x.text]);
  try { localStorage.setItem("heave-quick", JSON.stringify({ who: quick.who, list })); } catch { try { localStorage.removeItem("heave-quick"); } catch { /* private browsing */ } }
}
function quickFor(id) {
  if (id === quick.who) return;
  Object.assign(quick, { who: id, changed: false }); quick.turn++; quick.kept.clear(); quick.ahead.clear();
  try { localStorage.removeItem("heave-quick"); } catch { /* private browsing */ }
}
function quickLoad(id) {
  quick.who = id;
  try {
    const { who, list } = JSON.parse(localStorage.getItem("heave-quick")) || {};
    if (who === id) for (const [key, at, text] of list.reverse()) if (Date.now() - at < OLDEST) quick.kept.set(key, { text, at, turn: quick.turn });
  } catch { /* nothing kept yet */ }
}
addEventListener("pagehide", quickSave);
document.addEventListener("visibilitychange", () => { if (document.hidden) quickSave(); });

// Who was signed in last time, so their page can start before the sign in is checked. The database still checks it on every request.
function lastUser() {
  try { return JSON.parse(localStorage.getItem(`sb-${new URL(cfg.url).hostname.split(".")[0]}-auth-token`))?.user || null; } catch { return null; }
}
