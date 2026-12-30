// The frame around every page: the league switcher, the menu, and pop-up cards. Uses the helpers in app.js and home.js.
const ICONS = {
  home: '<path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z"/>',
  team: '<path d="M8 4l-4 3 2 4 1-1v10h10V10l1 1 2-4-4-3c-1 3-7 3-8 0z"/>',
  versus: '<path d="M4 6h16v12H4zM12 6v12M7.5 10v4M16.5 10v4"/>',
  find: '<circle cx="11" cy="11" r="6"/><path d="M16 16l4 4"/>',
  cup: '<path d="M7 4h10v6a5 5 0 01-10 0zM12 15v4M8 20h8M7 6H4c0 3 1 4 3 4M17 6h3c0 3-1 4-3 4"/>',
  hoop: '<path d="M9 14H4V4h16v10h-5M8 11h8M9 11l1.5 9h3L15 11"/>',
  swap: '<path d="M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4"/>',
  help: '<path d="M8 9a4 4 0 118 0c0 3-4 3-4 6M12 19v.5"/>',
  chat: '<path d="M4 5h16v11H11l-5 4v-4H4z"/>',
  person: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-5 3-7 8-7s8 2 8 7"/>',
  down: '<path d="M6 9.5l6 6 6-6"/>',
  check: '<path d="M5 12.5l5 5 9-11"/>',
  next: '<path d="M9 5l7 7-7 7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
};
const icon = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[k]}</svg>`;

// What the menus know: my teams with their leagues, offers waiting for me, and leagues I'm only visiting.
const shell = { mine: null, cards: null, busy: null, offers: [], unread: new Map(), at: 0, guests: new Map(), last: {}, key: "" };
const forgetShell = () => { shell.at = 0; shell.busy = null; };

// PREVIEW ONLY: three sets of titles to choose from, with ?menu=1, 2 or 3. Keep the one Emmett picks and delete the rest.
const LOOK = new URLSearchParams(location.search).get("menu") || "1";
const TITLES = {
  1: { home: "Home", leagues: "Leagues", find: "Join", practice: "Practice", help: "Rules", account: "Account", team: "Team" },
  2: { home: "Home", leagues: "My leagues", find: "Find a league", practice: "Practice", help: "How to play", account: "Account", team: "My team" },
  3: { home: "Today", leagues: "Leagues", find: "New league", practice: "Practice", help: "How to play", account: "You", team: "My team" },
};
const DRILLS = { "practice-games": 1, practice: 1, mock: 1, "practice-takeover": 1 };

// What's waiting on me in a league, or one kind of it. Inviting people can take days, so it stays on Home and gets no dot.
const needsMe = (id, kind = "") => !!shell.cards?.find((c) => c.team.league_id === id)?.needs.some((n) => n.button !== "Invite" && n.href.startsWith(kind));
// The line under a league's name: my score first, or what the league is up to.
function scoreLine(l) {
  const c = shell.cards?.find((x) => x.team.league_id === l.id);
  if (!c) return "&nbsp;";
  if (c.game) return c.game.x || c.game.y ? `<b>${c.game.x.toFixed(1)}</b> to ${c.game.y.toFixed(1)}` : "No scores yet";
  return l.status === "open" ? `${c.all.length} of ${l.max_teams} teams in` : /bye week$/.test(c.line) ? "Bye week" : c.line;
}

// Which league and tab an address belongs to.
const TAB_OF = { match: "matchup", clash: "matchup", squad: "team", lineup: "team", five: "team", players: "players", moves: "players", table: "table", trades: "trades", chat: "chat", recap: "recap" };
function place(hash) {
  const [head, id] = hash.split("/");
  if (hash.startsWith("league-")) return { league: hash.slice(7), tab: "matchup" };
  if (TAB_OF[head] && id) return { league: id, tab: TAB_OF[head] };
  if (head === "team") return { league: shell.mine?.find((t) => t.id === id)?.league_id, tab: "team" };
  if (hash.startsWith("player-")) return { ...shell.last, tab: "", page: "" }; // a profile keeps the league you came from
  return { page: hash in MODES ? "season" : hash === "teams" ? "home" : hash };
}

// Leagues have no logo of their own, so each gets initials on a color that never changes.
function leagueLogo(l) {
  const n = [...String(l.id)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 9973, 7);
  return `<span class="logo-badge" style="background:${SWATCHES[[2, 3, 4, 5, 1, 7][n % 6]]};color:#fff" aria-hidden="true">${esc(initials(l.name))}</span>`;
}

function paintShell(hash) {
  const at = place(hash), mine = shell.mine || [];
  shell.last = at;
  pageLights();
  const team = mine.find((t) => t.league_id === at.league), league = team?.leagues || shell.guests.get(at.league);
  const live = league?.status === "active", offers = shell.offers.filter((o) => o.league_id === at.league).length;
  document.body.classList.toggle("side", !!user || !!at.league);
  document.body.classList.toggle("in-league", !!at.league);
  const link = (href, on, k, text, note = "", cls = "") => `<a href="#${href}" class="${cls}${on ? " on" : ""}"${on ? ' aria-current="page"' : ""}>${icon(k)}<span>${text}</span>${note}</a>`;
  const T = TITLES[LOOK], id = at.league, away = !at.league || !live;

  // Orange means something needs you. News that can wait, like chat, stays white.
  const offerDot = (cls = "") => (offers ? `<i class="dot ${cls}">${offers}<span class="sr"> trade offer${offers === 1 ? "" : "s"}</span></i>` : "");
  const pip = (on) => (on ? `<i class="pip"><span class="sr"> needs you</span></i>` : "");
  const trading = at.tab === "trades", talk = at.tab === "chat" ? 0 : shell.unread.get(id) || 0;
  const chatDot = talk ? `<i class="dot calm">${talk > 9 ? "9+" : talk}<span class="sr"> unread</span></i>` : "";
  const elsewhere = mine.some((t) => t.league_id !== id && needsMe(t.league_id));

  const home = link("home", at.page === "home", "home", user ? T.home : "Home"), find = link("season", at.page === "season", "cup", user ? T.find : "Leagues");
  const practice = link("practice-games", at.page in DRILLS, "hoop", T.practice), help = (cls) => link("help", at.page === "help", "help", T.help, "", cls);
  const account = (cls) => (user ? link("account", at.page === "account", "person", T.account, "", cls) : link("signin", at.page in AUTH, "person", "Sign in", "", cls));
  const matchup = live ? link(`league-${id}`, at.tab === "matchup", "versus", "Matchup") + (team ? link(`squad/${id}`, at.tab === "team", "team", T.team, pip(at.tab !== "team" && needsMe(id, "squad/"))) : "") : "";
  const rest = live ? link(`players/${id}`, at.tab === "players", "find", "Players")
    + `<a href="#table/${id}" class="${at.tab === "table" ? "on" : trading ? "under" : ""}"${at.tab === "table" ? ' aria-current="page"' : ""}>${icon("cup")}<span>League</span>${offerDot("narrow-only")}</a>`
    + (team && league.mode === "season" ? link(`trades/${id}`, trading, "swap", "Trades", offerDot(), "wide-only") : "") + (team ? link(`chat/${id}`, at.tab === "chat", "chat", "Chat", chatDot) : "") : "";
  const part = (text) => `<h2 class="menu-part">${text}</h2>`;

  // My leagues, each a tap from its matchup. Only the first three, so the menu stays short.
  const row = (t, l, tabs = "") => `<a href="#league-${l.id}" class="menu-league${l.id === id && !tabs ? " on" : ""}"${l.id === id && !tabs ? ' aria-current="page"' : ""}><span><b>${esc(l.name)}</b><small>${scoreLine(l)}</small></span>${pip(needsMe(l.id))}</a>${tabs ? `<div class="menu-tabs">${tabs}</div>` : ""}`;
  const top3 = mine.slice(0, 3), here = mine.find((t) => t.league_id === id);
  if (here && !top3.includes(here)) top3[2] = here;
  const hidden = mine.filter((t) => !top3.includes(t));
  const list = (tabs = "") => top3.map((t) => row(t, t.leagues, t === here ? tabs : "")).join("") + (tabs && !here && league ? row(null, league, tabs) : "")
    + (hidden.length ? `<button type="button" class="menu-all" data-switch aria-haspopup="dialog">See all ${mine.length}${pip(hidden.some((t) => needsMe(t.league_id)))}</button>` : "");
  const block = (html) => (html ? `<div class="menu-leagues">${part("Your leagues")}${html}</div>` : "");
  // Phones have no room for that list in the bar, so a button opens it.
  const leagues = mine.length ? `<button type="button" class="narrow-only" data-switch="bar" aria-haspopup="dialog">${icon("versus")}<span>${T.leagues}</span>${pip(mine.some((t) => needsMe(t.league_id)))}</button>` : "";
  const foot = (extra = "") => `<div class="menu-foot">${extra}${help()}${account()}</div>`;

  // The league's name opens the list of leagues.
  const pickOne = (text) => `<button type="button" class="switch" data-switch aria-haspopup="dialog"><b>${esc(text)}</b>${icon("down")}${pip(elsewhere)}</button>`;
  const top = at.league
    ? `${pickOne(league?.name || "League")}<a href="#home" class="home" aria-label="Home">${icon("home")}</a>`
    : `<a href="#home" class="logo">Heave</a>${user ? `<nav class="top-extras" aria-label="Help and account">${help("home")}${account("home")}</nav>` : `<nav class="toplinks" aria-label="Main">${home}${find}${practice}${help()}</nav><a href="#signin" class="mine">Sign in</a>`}`;
  const head = (more = "") => `<div class="menu-head"><a href="#home" class="logo">Heave</a>${more}</div>`;
  const guest = user ? "" : help("narrow-only"); // someone signed out has Sign in at the top, so How to play fits in the bar
  const menu = LOOK === "3" ? head() + (away ? home + leagues : `<div class="wide-only">${home}</div>`) + block(list(matchup + rest)) + (away ? "" : `<div class="narrow-only bar-tabs">${matchup}${rest}</div>`)
      + (away ? link("season", at.page === "season", "plus", user ? T.find : "Leagues") + practice + guest : `<div class="wide-only">${link("season", false, "plus", T.find)}${practice}</div>`) + foot()
    : LOOK === "2" ? head(live ? pickOne(league.name) : "") + (away ? part("Play") + home + leagues + find + practice + guest + block(list()) : part("This week") + matchup + part("Around the league") + rest) + foot(part("More") + (away ? "" : home))
    : head(live ? pickOne(league.name) : "") + (away ? home + leagues + find + practice + guest + block(list()) : matchup + rest) + foot(away ? "" : home + practice);

  // Only touch the page when something changed, so a refresh never steals a tap.
  const key = top + menu;
  if (key === shell.key) return;
  shell.key = key;
  // Someone using a keyboard keeps their place when a score changes.
  const spot = document.activeElement, box = spot?.closest?.("#menu,#top"), mark = spot?.getAttribute("href"), way = mark ? `a[href="${CSS.escape(mark)}"]` : "[data-switch]";
  $("top").innerHTML = top; $("menu").innerHTML = menu;
  if (box) [...box.querySelectorAll(way)].find((x) => x.offsetParent)?.focus({ preventScroll: true });
}

// Bring the menus up to date in the background, at most once a minute.
async function refreshShell(hash) {
  const who = user?.id, id = place(hash).league, jobs = [];
  if (who && (!shell.mine || Date.now() - shell.at > 60000)) {
    shell.at = Date.now();
    jobs.push(Promise.all([myLeagues(), q(sb.rpc("chat_unread")).catch(() => [])]).then(([, unread]) => {
      if (who === user?.id) shell.unread = new Map(unread.map((x) => [x.league_id, x.n]));
    }));
  }
  if (id && !shell.guests.has(id) && !shell.mine?.some((t) => t.league_id === id)) {
    jobs.push(q(sb.from("leagues").select("*").eq("id", id).maybeSingle()).then((l) => l && shell.guests.set(id, l)));
  }
  if (!jobs.length) return;
  try { await Promise.all(jobs); } catch { shell.at = 0; } // the page itself reports problems
  paintShell(location.hash.slice(1) || "home");
}
// Keep the scores in the side menu fresh while someone stays on a page.
setInterval(() => { if (user && !document.hidden && wide.matches && !document.body.classList.contains("drafting")) refreshShell(location.hash.slice(1) || "home"); }, 120000);
const wide = matchMedia("(min-width:960px)");
const sortTeams = (mine) => {
  const rank = { drafting: 0, active: 1, open: 2 };
  return mine.sort((a, b) => rank[a.leagues.status] - rank[b.leagues.status] || a.leagues.name.localeCompare(b.leagues.name));
};
// A league page has fresher news than the menus, such as a league I just joined or a draft that just ended.
function knowLeague(league, myTeam) {
  shell.guests.set(league.id, league);
  const known = shell.mine?.find((t) => t.league_id === league.id);
  if (known && myTeam) known.leagues = league;
  else if (shell.mine && myTeam) shell.mine = sortTeams([...shell.mine, { ...myTeam, leagues: league }]);
  paintShell(location.hash.slice(1) || "home");
}

// A card that slides up on phones and sits in the middle on computers.
function openSheet(label, html) {
  $("sheet")?.remove();
  const box = document.createElement("dialog");
  box.id = "sheet"; box.setAttribute("aria-label", label);
  box.innerHTML = `<button type="button" class="plain" id="shut" aria-label="Close">&times;</button>${html}`;
  document.body.append(box);
  $("shut").onclick = () => box.close();
  box.onclick = (e) => { if (e.target === box) box.close(); };
  box.onclose = () => box.remove();
  box.showModal();
  return box;
}

// The list of leagues drops down from the name you tapped.
async function switchList(button) {
  const here = shell.last.league, list = shell.mine || [];
  const row = (href, name, line = "", on = false, hot = false) => `<a class="row${on ? " on" : ""}" href="#${href}"${on ? ' aria-current="true"' : ""}><span><b>${name}</b>${line ? `<small${hot ? ' class="hot"' : ""}>${line}</small>` : ""}</span>${on ? icon("check") : ""}</a>`;
  const short = (line) => { const m = line.match(/(losing|winning|tied) [\d.]+ to [\d.]+/); return m ? m[0][0].toUpperCase() + m[0].slice(1) : line; }; // just the score
  const leagues = (all) => all.map((x) => row(`league-${x.team.league_id}`, esc(x.team.leagues.name), x.line, x.team.league_id === here, x.hot)).join("");
  const bar = button.dataset.switch === "bar"; // the phone's bottom bar opens a card that slides up instead
  const lines = (teams) => leagues(teams.map((x) => ({ team: x.team, line: x.needs[0]?.text || short(x.line), hot: x.needs.length })));
  const box = openSheet("Your leagues", `${bar ? "<h2>Your leagues</h2>" : ""}<div id="leagues">${shell.cards ? lines(shell.cards) : leagues(list.map((team) => ({ team, line: "&nbsp;" })))}</div>
    <div class="more">${user ? row("start", "Start or join a league") : row("signup", "Start playing") + row("signin", "Sign in")}<div class="narrow-only"${bar ? " hidden" : ""}>${row("help", "How to play")}${user ? row("account", "Account") : ""}</div></div>`);
  box.classList.add("picks");
  if (!bar) {
    const at = button.getBoundingClientRect(), low = at.bottom > innerHeight / 2; // near the bottom of the screen, open upward
    box.classList.add("drop");
    box.style.left = `${Math.max(8, at.left - 8)}px`;
    box.style[low ? "bottom" : "top"] = `${low ? innerHeight - at.top + 6 : at.bottom + 6}px`;
    box.style[low ? "top" : "bottom"] = "auto";
    box.style.maxHeight = `${(low ? at.top : innerHeight - at.bottom) - 22}px`;
  }
  // Tapping the league you're already in changes nothing, so close it here.
  box.addEventListener("click", (e) => { if (e.target.closest("a")) box.close(); });
  if (!list.length) return;
  try {
    const { teams } = await myLeagues();
    if (box.isConnected) box.querySelector("#leagues").innerHTML = lines(teams);
  } catch { /* the names alone still work */ }
}
addEventListener("click", (e) => { const b = e.target.closest?.("[data-switch]"); if (b) switchList(b); });
