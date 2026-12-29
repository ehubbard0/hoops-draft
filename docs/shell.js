// The frame around every page: the league switcher, the menu, and pop-up cards. Uses the helpers in app.js and home.js.
const ICONS = {
  home: '<path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z"/>',
  team: '<path d="M8 4l-4 3 2 4 1-1v10h10V10l1 1 2-4-4-3c-1 3-7 3-8 0z"/>',
  versus: '<path d="M4 6h16v12H4zM12 6v12M7.5 10v4M16.5 10v4"/>',
  find: '<circle cx="11" cy="11" r="6"/><path d="M16 16l4 4"/>',
  cup: '<path d="M7 4h10v6a5 5 0 01-10 0zM12 15v4M8 20h8M7 6H4c0 3 1 4 3 4M17 6h3c0 3-1 4-3 4"/>',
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
const shell = { mine: null, offers: [], unread: new Map(), at: 0, guests: new Map(), last: {}, key: "" };
const forgetShell = () => { shell.at = 0; };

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
  pageLights(at);
  const team = mine.find((t) => t.league_id === at.league), league = team?.leagues || shell.guests.get(at.league);
  const live = league?.status === "active", offers = shell.offers.filter((o) => o.league_id === at.league).length;
  document.body.classList.toggle("side", !!user || !!at.league);
  document.body.classList.toggle("in-league", !!at.league);
  const link = (href, on, k, text, note = "") => `<a href="#${href}"${on ? ' class="on" aria-current="page"' : ""}>${icon(k)}<span>${text}</span>${note}</a>`;
  const dot = offers ? `<i class="dot">${offers}<span class="sr"> trade offer${offers === 1 ? "" : "s"}</span></i>` : "";
  const pages = link("home", at.page === "home", "home", "Home") + link("season", at.page === "season", "cup", user ? "Find a league" : "Leagues")
    + link("help", at.page === "help", "help", "How to play") + (user ? link("account", at.page === "account", "person", "Account") : link("signin", at.page in AUTH, "person", "Sign in"));
  const id = at.league, trading = at.tab === "trades", talk = at.tab === "chat" ? 0 : shell.unread.get(id) || 0;
  const chatDot = talk ? `<i class="dot">${talk > 9 ? "9+" : talk}<span class="sr"> unread</span></i>` : "";
  const tabs = live ? link(`league-${id}`, at.tab === "matchup", "versus", "Matchup") + (team ? link(`squad/${id}`, at.tab === "team", "team", "My team") : "")
    + link(`players/${id}`, at.tab === "players", "find", "Players")
    + `<a href="#table/${id}" class="${at.tab === "table" ? "on" : trading ? "under" : ""}"${at.tab === "table" ? ' aria-current="page"' : ""}>${icon("cup")}<span>League</span>${dot}</a>`
    + (team && league.mode === "season" ? `<a href="#trades/${id}" class="wide-only${trading ? " on" : ""}"${trading ? ' aria-current="page"' : ""}>${icon("swap")}<span>Trades</span>${dot}</a>` : "") + (team ? link(`chat/${id}`, at.tab === "chat", "chat", "Chat", chatDot) : "") : "";

  // The league's name opens the list of leagues. Away from a league, computers still offer the list.
  const pickOne = (text) => `<button type="button" class="switch" data-switch aria-haspopup="dialog"><b>${esc(text)}</b>${icon("down")}</button>`;
  const top = at.league
    ? `${pickOne(league?.name || "League")}<a href="#home" class="home" aria-label="Home">${icon("home")}</a>`
    : `<a href="#home" class="logo">Heave</a>${user ? "" : `<nav class="toplinks" aria-label="Main">${pages}</nav><a href="#signin" class="mine">Sign in</a>`}`;
  const menu = `<div class="menu-head"><a href="#home" class="logo">Heave</a>${league ? pickOne(league.name) : mine.length ? pickOne("Your leagues") : ""}</div>${tabs || pages}${tabs ? `<div class="menu-foot">${link("home", false, "home", "Home")}${link("help", false, "help", "How to play")}${user ? link("account", false, "person", "Account") : link("signin", false, "person", "Sign in")}</div>` : ""}`;

  // Only touch the page when something changed, so a refresh never steals a tap.
  const key = top + menu;
  if (key === shell.key) return;
  shell.key = key;
  $("top").innerHTML = top; $("menu").innerHTML = menu;
}

// Bring the menus up to date in the background, at most once a minute.
async function refreshShell(hash) {
  const who = user?.id, id = place(hash).league, jobs = [];
  if (who && (!shell.mine || Date.now() - shell.at > 60000)) {
    shell.at = Date.now();
    jobs.push(q(sb.from("teams").select("*, leagues(*)").eq("user_id", who)).then(async (mine) => {
      const [offers, unread] = await Promise.all([waitingFor(mine.map((t) => t.id)), q(sb.rpc("chat_unread")).catch(() => [])]);
      if (who === user?.id) Object.assign(shell, { mine: sortTeams(mine), offers, unread: new Map(unread.map((x) => [x.league_id, x.n])) });
    }));
  }
  if (id && !shell.guests.has(id) && !shell.mine?.some((t) => t.league_id === id)) {
    jobs.push(q(sb.from("leagues").select("*").eq("id", id).maybeSingle()).then((l) => l && shell.guests.set(id, l)));
  }
  if (!jobs.length) return;
  try { await Promise.all(jobs); } catch { shell.at = 0; } // the page itself reports problems
  paintShell(location.hash.slice(1) || "home");
}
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
  const box = openSheet("Your leagues", `<div id="leagues">${leagues(list.map((team) => ({ team, line: "&nbsp;" })))}</div>
    <div class="more">${user ? row("start", "Start or join a league") : row("signup", "Start playing") + row("signin", "Sign in")}<div class="narrow-only">${row("help", "How to play")}${user ? row("account", "Account") : ""}</div></div>`);
  box.classList.add("drop");
  const at = button.getBoundingClientRect();
  box.style.left = `${Math.max(8, at.left - 8)}px`;
  box.style.top = `${at.bottom + 6}px`;
  box.style.maxHeight = `${innerHeight - at.bottom - 22}px`;
  // Tapping the league you're already in changes nothing, so close it here.
  box.addEventListener("click", (e) => { if (e.target.closest("a")) box.close(); });
  if (!list.length) return;
  try {
    const { teams } = await myLeagues();
    if (box.isConnected) box.querySelector("#leagues").innerHTML = leagues(teams.map((x) => ({ team: x.team, line: x.needs[0]?.text || short(x.line), hot: x.needs.length })));
  } catch { /* the names alone still work */ }
}
addEventListener("click", (e) => { const b = e.target.closest?.("[data-switch]"); if (b) switchList(b); });
