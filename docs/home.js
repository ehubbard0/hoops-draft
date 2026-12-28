// Home page, My Teams and team customization. Uses the helpers in app.js.
const SWATCHES = ["#d7ff3e", "#ff5a36", "#1d6fe0", "#7a1230", "#0f7a4f", "#6b34c9", "#f2b705", "#e7398a", "#101820", "#f4f6f8"];
const LOGOS = ["🏀", "🔥", "⚡", "🐺", "🦅", "🐻", "🐯", "🦈", "🐐", "👑", "💀", "🚀"];
const inkOn = (bg) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(bg.slice(i, i + 2), 16));
  return r * 0.299 + g * 0.587 + b * 0.114 > 150 ? "#0b0d10" : "#ffffff";
};
const initials = (name) => name.split(/\s+/).filter(Boolean).map((w) => Array.from(w)[0]).join("").slice(0, 2).toUpperCase();

// A team's logo: its own colors and emblem, or a default based on its place in the league.
function teamStyle(t) {
  const bg = hex(t.color) || SWATCHES[[2, 3, 4, 5, 1, 7][t.slot % 6]];
  return { bg, edge: hex(t.accent) || "#ffffff", ink: inkOn(bg), mark: t.emblem || (t.is_bot ? "🤖" : initials(t.name)) };
}
function teamLogo(t, big) {
  const s = teamStyle(t);
  return `<span class="logo-badge${big ? " big" : ""}" style="background:${s.bg};border-color:${s.edge};color:${s.ink}" aria-hidden="true">${esc(s.mark)}</span>`;
}
const teamTag = (t) => `<span class="teamtag">${teamLogo(t)}<span>${esc(t.name)}</span></span>`;

// A card for each of my teams, the ones that need attention first. Also returns this week's score for the signs on the home page.
async function teamCards() {
  const mine = await q(sb.from("teams").select("*, leagues(*)").eq("user_id", user.id));
  const ids = mine.map((t) => t.league_id);
  const [teams, scores, results, offers] = ids.length ? await Promise.all([
    q(sb.from("teams").select("*").in("league_id", ids).order("slot")),
    q(sb.from("team_week_scores").select("*").in("league_id", ids)),
    q(sb.from("takeovers").select("*").in("league_id", ids)),
    waitingFor(mine.map((t) => t.id)),
  ]) : [[], [], [], []];
  const rank = { drafting: 0, active: 1, open: 2 };
  mine.sort((a, b) => rank[a.leagues.status] - rank[b.leagues.status]);

  let game = null;
  const card = (t) => {
    const l = t.leagues, all = teams.filter((x) => x.league_id === l.id);
    const own = all.find((x) => x.id === t.id) || t;
    let line = "", act = l.status === "active" && l.lineup ? `<a href="#lineup/${l.id}">Set lineup</a>` : "";
    if (l.status === "drafting") line = `<b class="hot">Draft in progress</b>`;
    else if (l.status === "open") line = `Waiting for teams (${all.length}/${l.max_teams})`;
    else if (l.mode === "takeover") {
      const s = takeover(all, scores, results.filter((r) => r.league_id === l.id)), side = s.side(own), foe = s.champion ? null : s.pairs(s.k).find((m) => m.includes(side)).find((x) => x !== side);
      if (foe && !game) game = { href: `#clash/${l.id}/${s.k}/${side.id}`, sides: [side, foe].map((x) => [x.name, s.pts(x, s.k).toFixed(1)]) };
      line = `${side === own ? "" : `You're on ${esc(side.name)}'s side. `}${s.champion ? (side === own ? `<b class="hot">You took over everything</b>` : "Your side won it all") : `${WEEKENDS[s.k].name}: ${s.pts(side, s.k).toFixed(1)} to ${s.pts(foe, s.k).toFixed(1)} vs ${esc(foe.name)}`}`;
      act = s.champion ? "" : `<a href="#five/${l.id}">${s.captain(side).id === own.id ? "Set your five" : "Help pick the five"}</a>`;
    }
    else {
      const s = season(l, all, scores.filter((x) => x.league_id === l.id)), r = s.rec.get(t.id);
      const pair = s.over ? null : s.pairs(s.w).find((m) => m.some((x) => x?.id === t.id));
      const opp = pair?.slice(0, 2).find((x) => x && x.id !== t.id);
      if (opp && !game) game = { href: `#match/${l.id}/${s.w}/${t.id}`, sides: [own, opp].map((x) => [x.name, s.pts(x, s.w).toFixed(1)]) };
      line = s.champion?.id === t.id ? `<b class="hot">You won the title</b>` : s.over ? `Season complete &middot; ${r.w}-${r.l}-${r.t}` : `${r.w}-${r.l}-${r.t} &middot; ${weekName(s, s.w)}: ${opp ? `${s.pts(own, s.w).toFixed(1)} to ${s.pts(opp, s.w).toFixed(1)} vs ${esc(opp.name)}` : "bye week"}`;
    }
    return `<section class="card" style="border-left-color:${teamStyle(own).bg}">${teamLogo(own, true)}<div><h2>${esc(own.name)}</h2><p class="dim">${esc(l.name)} &middot; ${rules(l)[0]}</p><p>${line}</p>${offers.some((o) => o.to_team === t.id) ? `<p><a class="hot" href="#trades/${l.id}"><b>Trade offer waiting &rarr;</b></a></p>` : ""}
      <p class="actions"><a class="btn" href="#league-${l.id}">${l.status === "drafting" ? "Go to draft" : "Open league"}</a>${act}<a href="#team/${t.id}">Customize</a></p></div></section>`;
  };
  const html = mine.length ? mine.map(card).join("") : `<section><h2>No teams yet</h2><p>Start a league or open a friend's invite link.</p><a class="btn" href="#season">Find a league</a></section>`;
  return { html, game };
}

async function teamsView(me) {
  const { html } = await teamCards();
  if (me !== run) return;
  $("app").innerHTML = `<h1 class="small">My Teams</h1>${html}`;
}

async function homeView(me) {
  const [mine, open] = await Promise.all([
    user ? teamCards() : null,
    q(sb.from("leagues").select("*, teams(user_id)").eq("status", "open").order("created_at", { ascending: false }).limit(30)),
  ]);
  if (me !== run) return;
  const joinable = open.filter((l) => l.teams.length < l.max_teams && !l.teams.some((t) => t.user_id === user?.id)).slice(0, 5);
  const title = (text, href, link) => `<div class="sub"><h2>${text}</h2><a href="${href}">${link} &rarr;</a></div>`;
  const sign = ([name, big]) => (mine?.game ? `<a class="sign" href="${mine.game.href}">${esc(name)}<b>${big}</b></a>` : `<div class="sign">${name}<b>${big}</b></div>`);
  $("app").innerHTML = `<div class="front${user ? " in" : ""}"><div><h1>Take the<br>long shot. <em>Win the week.</em></h1><p>College hoops fantasy with your friends. Free to play.</p>
  ${user ? "" : `<a class="cta" href="#signup">Start playing</a>`}</div>
  <div class="signs${mine?.game ? "" : " plain"}">${(mine?.game?.sides || [["Draft your", "10"], ["Start your", "5"]]).map(sign).join("")}</div></div><div class="crowd"></div>
  ${user ? title("My Teams", "#teams", "See all") + mine.html + title("Leagues", "#season", "See all") : ""}
  <div class="modes">${Object.entries(MODES).map(([k, v]) => `<section><h3>${v[0]}</h3><p class="dim">${v[1]}</p><a class="btn" href="#${k}">Start or join</a></section>`).join("")}</div>
  ${joinable.length ? `<section><h2>Open to join</h2>${table(["League", "Game", "Teams", ""], joinable.map((l) => [esc(l.name), rules(l)[0], `${l.teams.length}/${l.max_teams}`, `<a href="#league-${l.id}">View</a>`]))}</section>` : ""}`;
}

async function teamView(id, me) {
  const t = await q(sb.from("teams").select("*").eq("id", id).single());
  if (me !== run) return;
  if (t.user_id !== user?.id) { location.hash = "home"; return; }
  const style = teamStyle(t);
  const pick = { color: style.bg, accent: style.edge, emblem: t.emblem || "" };
  const swatches = (key) => `<div class="swatches" role="group">${SWATCHES.map((c) => `<button type="button" data-${key}="${c}" style="background:${c}" aria-label="${c}"></button>`).join("")}<input type="color" data-custom="${key}" value="${pick[key]}" aria-label="Any color"></div>`;
  $("app").innerHTML = `<h1 class="small">Customize team</h1>
  <form id="edit"><div class="preview" id="preview"></div>
  <section><h2>Team name</h2><input name="name" value="${esc(t.name)}" minlength="2" maxlength="30" required></section>
  <section><h2>Main color</h2>${swatches("color")}<h2>Trim color</h2>${swatches("accent")}</section>
  <section><h2>Logo</h2><div class="swatches">${LOGOS.map((l) => `<button type="button" class="chip" data-logo="${l}">${l}</button>`).join("")}</div>
  <label class="drop">Or type up to 3 letters<input id="letters" maxlength="3" value="${LOGOS.includes(pick.emblem) ? "" : esc(pick.emblem)}" autocomplete="off"></label></section>
  <button>Save team</button> <a href="#teams">Cancel</a></form>`;
  const form = $("edit");
  const paint = () => {
    const name = form.elements.name.value;
    $("preview").innerHTML = `${teamLogo({ ...t, name, color: pick.color, accent: pick.accent, emblem: pick.emblem }, true)}<b>${esc(name)}</b>`;
    form.querySelectorAll("[data-color],[data-accent],[data-logo]").forEach((b) => {
      const [key, value] = Object.entries(b.dataset)[0];
      b.setAttribute("aria-pressed", String(pick[key === "logo" ? "emblem" : key] === value));
    });
  };
  form.onclick = (e) => {
    const d = e.target.dataset;
    if (d.color) pick.color = d.color;
    else if (d.accent) pick.accent = d.accent;
    else if (d.logo) { pick.emblem = d.logo; $("letters").value = ""; }
    else return;
    paint();
  };
  form.oninput = (e) => {
    if (e.target.dataset.custom) pick[e.target.dataset.custom] = e.target.value;
    if (e.target.id === "letters") pick.emblem = e.target.value.trim().toUpperCase();
    paint();
  };
  paint();
  onSubmit("edit", async (v) => {
    await q(sb.rpc("update_team", { p_team: id, p_name: v.name, p_color: pick.color, p_accent: pick.accent, p_emblem: pick.emblem || null }));
    location.hash = "teams";
  });
}
