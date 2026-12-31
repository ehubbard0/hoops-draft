// A league's own rules: what stats are worth, the roster spots and the schedule, and the pages where the person running it changes them.
// The rules live in supabase/commissioner.sql, which checks every change. Uses the helpers in app.js, lineup.js and shell.js.
const HEAVE = [1, 1.2, 1.5, 3, 3, -1, 0]; // point, rebound, assist, steal, block, turnover, and extra for a three
const STAT_KEYS = ["pts", "reb", "ast", "stl", "blk", "tov", "tpm"], STAT_WORDS = ["Point", "Rebound", "Assist", "Steal", "Block", "Turnover", "Three made"], STAT_SHORT = ["Point", "Reb", "Assist", "Steal", "Block", "TO", "Three"];
const STYLES = [
  ["Heave scoring", HEAVE, "A bit of everything. Steals and blocks are rare, so they pay the most."],
  ["Simple", [1, 1, 1, 1, 1, 0, 0], "Every good stat is worth 1, and turnovers are free. Easiest to follow if your friends are new."],
  ["Long range", [1, 1.2, 1.5, 3, 3, -1, 1], "Heave scoring, plus 1 extra for every three made."],
];
const BIG_NIGHT = [18, 9, 4, 2, 1, 3, 2];
const sameList = (a, b) => a.length === b.length && a.every((x, i) => Number(x) === Number(b[i]));
const scoringOf = (l) => (l?.scoring ? l.scoring.map(Number) : HEAVE);
const styleOf = (scoring) => STYLES.find(([, x]) => sameList(x, scoring));
const pointsAt = (scoring, line) => Math.round(scoring.reduce((n, x, i) => n + x * line[i], 0) * 10) / 10;

// Fantasy points for one game's stats in this league. Leagues on the usual scoring use the points already worked out.
const pointsIn = (l, g) => (l?.scoring ? pointsAt(scoringOf(l), STAT_KEYS.map((k) => Number(g[k] || 0))) : Number(g.fp));
// What to ask game_stats for, so pointsIn has enough to go on.
const LINE = `fp, ${STAT_KEYS.join(", ")}`;
// How big this league's points run next to the usual ones. Mirrors league_scale in the database.
const scaleOf = (l) => (l?.scoring ? Math.max(0.2, [17.15, 6.09, 3.49, 1.54, 0.66, 2.15, 1.34].reduce((n, x, i) => n + x * Number(l.scoring[i]), 0) / 34.14) : 1);
// Players with their projections, and the scouting numbers, in this league's points.
const poolOf = (l, columns = "*") => (l?.scoring ? sb.rpc("league_pool", { p_league: l.id }).select(columns) : sb.from("draft_pool").select(columns));
const scoutingOf = (l, columns = "*") => (l?.scoring ? sb.rpc("league_scouting", { p_league: l.id }).select(columns) : sb.from("scouting").select(columns));

// Starting spots, in the order they're shown.
const spotCounts = (l) => [l?.guards ?? 3, l?.bigs ?? 3, l?.flex ?? 1];
const starterCount = (l) => spotCounts(l).reduce((n, x) => n + x, 0);
const spotsOf = (l) => { const [g, b, f] = spotCounts(l), many = (n, x) => Array.from({ length: n }, () => x); return [...many(g, ["Guard", "G"]), ...many(b, ["Forward or center", "B"]), ...many(f, ["Any position", ""])]; };
const labelsOf = (l) => spotsOf(l).map(([, k]) => ({ G: "G", B: "F/C" })[k] || "Any");
// Whether these players can all start together.
function fitsSpots(list, l) {
  const [g, b, f] = spotCounts(l), of = (k) => list.filter((p) => spotKind(p.position) === k).length;
  return list.length <= g + b + f && of("G") <= g + f && of("B") <= b + f;
}
const manyOf = (n, one, more = one + "s") => `${n} ${n === 1 ? one : more}`;
const spotWords = (l) => { const [g, b, f] = spotCounts(l), first = [manyOf(g, "guard"), manyOf(b, "forward or center", "forwards or centers")]; return f ? `${first.join(", ")}, and ${f} of any position` : first.join(" and "); };
const irSpots = (l) => l?.ir_spots ?? 1;
const lastDayOf = (l) => l?.ends_on || lastDay;
const playoffTeams = (l) => l?.playoff_teams ?? 4;
// Adds a week. A change made during the season starts on a Monday, so ask about a certain day to see past it.
const addsOf = (l, on = easternDay()) => (!l.lock_in ? 2 : l.next_adds_on && l.next_adds_on <= on ? l.next_adds : l.weekly_adds ?? 4);
const nextMonday = (from = easternDay()) => isoDay(day(mondayOf(from)) + 7 * DAY);
const seasonOver = (l) => l.mode === "season" && easternDay() > lastDayOf(l);
const tradesOver = (l) => seasonOver(l) || (!!l.trades_until && easternDay() > l.trades_until);
const customizable = (l) => l.mode === "season" && !!l.lock_in && !l.is_public;
const scoringWords = (l) => { const s = scoringOf(l), style = styleOf(s); return style ? style[0] : "Its own numbers"; };
const signedStat = (n) => String(n).replace("-", "&minus;");

// The rules of a Lock-In league as a list. Anything that isn't the usual gets a tag.
function lockInRules(l, teams, cut) {
  const tag = (on) => (on ? ` <span class="chg">Changed</span>` : ""), s = scoringOf(l), [g, b, f] = spotCounts(l), starts = g + b + f, bench = l.roster_size - starts, style = styleOf(s), adds = addsOf(l), soon = l.next_adds_on && l.next_adds_on > easternDay() && l.next_adds !== adds;
  const words = s.map((x, i) => (x || i < 5 ? `${STAT_WORDS[i].toLowerCase()} ${signedStat(x)}` : "")).filter(Boolean).join(", ");
  const list = [
    `${teams} teams, ${l.roster_size} players each.`,
    `${style ? style[0] : "This league's own scoring"}: ${words}.${tag(!!l.scoring)}`,
    `Start ${spotWords(l)}.${tag(g !== 3 || b !== 3 || f !== 1)}`,
    "One game from each starter counts: the one you lock in, or the last one they played.", "Your captain's score is worth 1.5 times.",
    `${manyOf(bench, "bench spot")}.${tag(bench !== 4)}`,
    `${irSpots(l) ? `${manyOf(irSpots(l), "IR spot")}, for someone who missed their team's last two games.` : "No IR spots."}${tag(irSpots(l) !== 1)}`,
    `${adds ? `${manyOf(adds, "add")} a week. Dropped players wait a day for claims.` : "No adds during the season."}${soon ? ` From ${shortDate(day(l.next_adds_on))}, it's ${l.next_adds} a week.` : ""}${tag(adds !== 4 || soon)}`,
    ...(l.trades_until ? [`Trades close after ${shortDate(day(l.trades_until))}.${tag(true)}`] : []),
    "Weeks run Monday to Sunday. The team with more points wins.",
    `${cut ? `The top ${cut} play for the title, ending ${shortDate(day(lastDayOf(l)))}.` : `The season ends ${shortDate(day(lastDayOf(l)))}.`}${tag(playoffTeams(l) !== 4 || lastDayOf(l) !== lastDay)}`,
  ];
  return list.some((x) => x.includes("chg")) ? [...list, `<span class="chg">Changed</span> means it's different from the usual Heave league.`] : list;
}
// How many teams make the playoffs, and how many weeks that takes, before the season page has worked it out.
function playoffPlan(l, teams, start) {
  const weeks = Math.max(0, Math.floor((day(lastDayOf(l)) - day(start)) / (7 * DAY)) + 1), rounds = weeks < 2 ? 0 : teams >= 4 && weeks >= 3 && playoffTeams(l) === 4 ? 2 : 1;
  return { weeks, rounds, cut: [0, 2, 4][rounds] };
}
// The first Monday games count: already set, or the one after the draft.
const firstWeek = (l) => l.starts_on || nextMonday(l.drafts_at ? new Date(l.drafts_at).toLocaleDateString("en-CA", { timeZone: "America/New_York" }) : easternDay());

/* The pages for the person running the league */
const RULE_PAGES = { scoring: "Scoring", roster: "Roster spots", schedule: "Schedule", pickups: "Pickups", trades: "Trades", people: "Name and people" };

async function rulesView(id, part, me) {
  const [league, teams] = await leagueFirst(id);
  if (me !== run) return;
  if (league.owner !== user.id || league.is_public) { location.hash = "league-" + id; return; }
  knowLeague(league, teams.find((t) => t.user_id === user.id));
  const today = easternDay(), own = customizable(league), open = league.status === "open", early = open || (league.status !== "active" ? true : league.starts_on > today);
  const locked = { scoring: !own || !open, roster: !own || !open, schedule: !own || !early, pickups: !own || seasonOver(league), trades: !own || seasonOver(league), people: false };
  const page = part in RULE_PAGES && !locked[part] ? part : "";
  if (part && !page) { location.hash = "rules/" + id; return; }
  if (!page) return rulesHub(league, teams, locked, { open, early, own });
  const o = { league, teams, open, start: firstWeek(league) };
  $("app").innerHTML = `<a class="go-back" href="#rules/${id}">${icon("next")}Run the league</a><h1 class="small">${RULE_PAGES[page]}</h1><div id="rule"></div>`;
  ({ scoring: scoringPage, roster: rosterPage, schedule: schedulePage, pickups: pickupsPage, trades: tradesPage, people: peoplePage })[page]($("rule"), o);
}

const setGroup = (title, note, rows, shut = false) => `<div class="rows-head"><h2>${title}</h2><span>${note}</span></div><ul class="rows${shut ? " shut" : ""}">${rows}</ul>`;
function rulesHub(l, teams, locked, { open, early, own }) {
  const [g, b, f] = spotCounts(l), starts = g + b + f, adds = addsOf(l), soon = l.next_adds_on > easternDay() && l.next_adds !== adds, plan = playoffPlan(l, open ? l.max_teams : teams.length, firstWeek(l));
  const says = {
    scoring: scoringWords(l), roster: `${starts} starters, ${l.roster_size - starts} bench, ${irSpots(l)} IR`,
    schedule: `${open ? (l.drafts_at ? `Drafts ${draftTime(l.drafts_at)}. ` : "No draft time yet. ") : ""}${plan.cut ? `Top ${plan.cut} make the playoffs` : "No playoffs"}${open && l.drafts_at ? "" : `. Ends ${shortDate(day(lastDayOf(l)))}`}`,
    pickups: `${manyOf(adds, "add")} a week${soon ? `, then ${l.next_adds} from ${shortDate(day(l.next_adds_on))}` : ""}`,
    trades: l.trades_until ? (tradesOver(l) ? `Closed after ${shortDate(day(l.trades_until))}` : `Open until ${shortDate(day(l.trades_until))}`) : seasonOver(l) ? "Were open all season" : "Open all season",
    people: "Rename the league, remove someone or hand it over",
  };
  const row = (k) => (locked[k] ? `<li><div><span><b>${RULE_PAGES[k]}</b><small>${says[k]}</small></span>${icon("lock")}</div></li>` : `<li><a href="#rules/${l.id}/${k}"><span><b>${RULE_PAGES[k]}</b><small>${says[k]}</small></span>${icon("next")}</a></li>`);
  const rows = (...ks) => ks.map(row).join(""), over = seasonOver(l), any = own && !over ? ["pickups", "trades", "people"] : ["people"], shut = ["scoring", "roster", "schedule", ...(over ? ["pickups", "trades"] : [])].filter((k) => own && locked[k]);
  const week = shortDate(day(firstWeek(l)));
  $("app").innerHTML = `<a class="go-back" href="#${open ? "league-" : "table/"}${l.id}">${icon("next")}League</a><h1 class="small">Run the league</h1><p class="dim">${own ? "Only you can change these. Everyone gets told in the league chat when you do." : `Only you can change these.${l.mode === "takeover" ? "" : " This league started before rules could be changed, so it keeps the ones it has."}`}</p>
  ${own && open ? setGroup("Set before the draft", "Locks when it starts", rows("scoring", "roster")) : ""}
  ${own && early ? setGroup("Set before Week 1", open && !l.drafts_at ? "Locks that Monday" : `Locks Monday, ${week}`, rows("schedule")) : ""}
  ${setGroup("Change any time", over ? "" : own && !early ? "New limits start Mondays" : "Even mid-season", rows(...any))}
  ${shut.length ? setGroup(over ? "How this season was played" : "Locked for the season", "", rows(...shut), true) : ""}
  ${own ? `<section class="rule-box"><h2>Nobody can change</h2><p>Finished scores, locked-in games and who's on each team. That includes you, so everyone can trust the results.</p></section>` : ""}`;
}

// Save, then go back to the list. The database says no if something locked in the meantime.
async function saveRules(o, change, button) {
  say(""); button.disabled = true;
  try {
    await q(sb.rpc("set_rules", { p_league: o.league.id, p_rules: change }));
    forgetShell(); location.hash = "rules/" + o.league.id;
    setTimeout(() => shout("Saved. The league chat has the change."), 300);
  } catch (err) { button.disabled = false; say(err.message); }
}
const saveRow = (text = "Save") => `<button type="button" class="cta wide-btn" id="save" disabled>${text}</button>`;

function scoringPage(box, o) {
  const now = scoringOf(o.league), found = STYLES.findIndex(([, x]) => sameList(x, now));
  let at = found < 0 ? 3 : found, own = now.slice();
  // Typed as people say it: a turnover costs 1.
  const chosen = () => (at < 3 ? STYLES[at][1] : own), bad = () => chosen().some((x) => !Number.isFinite(x));
  const card = (i, title, text, extra = "") => `<div class="style-card${at === i ? " on" : ""}"><button type="button" role="radio" aria-checked="${at === i}" data-style="${i}"><span><b>${title}</b><i class="dot0">${at === i ? icon("check") : ""}</i></span><small>${text}</small></button>${at === i ? extra : ""}</div>`;
  const worth = (s) => `<div class="worths">${s.map((x, i) => (i < 6 || x ? `<div><b>${signedStat(x)}</b>${STAT_SHORT[i]}</div>` : "")).join("")}</div>`;
  const inputs = () => `<div class="nums">${STAT_WORDS.map((w, i) => `<label>${i === 5 ? "Turnover costs" : i === 6 ? "Extra for a three" : w}<input type="number" inputmode="decimal" step="0.1" min="${i ? 0 : 0.5}" max="${i === 0 || i === 5 ? 5 : 10}" data-stat="${i}" value="${Number.isFinite(own[i]) ? Math.abs(own[i]) : ""}"></label>`).join("")}</div>`;
  const night = () => { const list = [...STYLES.map(([n, s]) => [n.replace(" scoring", ""), s]), ...(at === 3 ? [["Yours", own]] : [])];
    return `<h2>The same big night</h2><p>18 points, 9 rebounds, 4 assists, 2 steals, 1 block, 3 turnovers, 2 threes</p><div>${list.map(([n, s], i) => `<span class="${i === at ? "me" : ""}"><strong>${s.every(Number.isFinite) ? pointsAt(s, BIG_NIGHT).toFixed(1) : "-"}</strong>${n}</span>`).join("")}</div>`; };
  const check = () => { $("night").innerHTML = night(); $("save").disabled = bad() || sameList(chosen(), now); };
  const paint = () => {
    box.innerHTML = `<p class="dim">What each stat is worth. This locks when the draft starts, so scores never change mid-season.</p><div role="radiogroup" aria-label="Scoring">${STYLES.map(([n, s, t], i) => card(i, n, t, worth(s))).join("")}${card(3, "My own numbers", "Set each stat yourself.", inputs())}</div>
    <section class="big-night" id="night"></section>${saveRow()}`;
    check();
    $("save").onclick = (e) => saveRules(o, { scoring: chosen() }, e.target);
  };
  box.onclick = (e) => { const b = e.target.closest("[data-style]"); if (!b || at === Number(b.dataset.style)) return; if (Number(b.dataset.style) === 3 && at < 3) own = STYLES[at][1].slice(); at = Number(b.dataset.style); paint(); box.querySelector(`[data-style="${at}"]`).focus({ preventScroll: true }); };
  box.oninput = (e) => { const i = Number(e.target.dataset.stat), v = e.target.value === "" || !e.target.checkValidity() ? NaN : Number(e.target.value); own[i] = i === 5 && v ? -v : v; check(); };
  paint();
}

const stepper = (key, name, value, low, high, note = "") => `<li><div><span><b>${name}</b>${note ? `<small>${note}</small>` : ""}</span><span class="stepper" role="group" aria-label="${name}"><button type="button" data-step="${key}" data-by="-1" aria-label="Fewer"${value <= low ? " disabled" : ""}>&minus;</button><strong aria-live="polite">${value}</strong><button type="button" data-step="${key}" data-by="1" aria-label="More"${value >= high ? " disabled" : ""}>+</button></span></div></li>`;
// Plus and minus buttons that keep their place when the page redraws.
function onStep(box, change) {
  box.onclick = (e) => { const b = e.target.closest("[data-step]"); if (!b) return; const { step, by } = b.dataset; change(step, Number(by)); const again = box.querySelector(`[data-step="${step}"][data-by="${by}"]`); (again.disabled ? again.parentElement.querySelector("button:not(:disabled)") : again)?.focus({ preventScroll: true }); };
}
function rosterPage(box, o) {
  const l = o.league, [g, b, f] = spotCounts(l), was = { guards: g, bigs: b, flex: f, bench: l.roster_size - g - b - f, ir: irSpots(l) }, usual = { guards: 3, bigs: 3, flex: 1, bench: 4, ir: 1 }, now = { ...was };
  const same = (x) => Object.keys(x).every((k) => x[k] === now[k]);
  const paint = () => {
    const starts = now.guards + now.bigs + now.flex, drafted = starts + now.bench, chip = (n, text, cls = "") => `<i class="${cls}">${text}</i>`.repeat(n), low = (k) => (starts <= 5 ? now[k] : k === "flex" ? 0 : 1), high = (k) => (starts >= 9 ? now[k] : k === "flex" ? 3 : 5);
    box.innerHTML = `<p class="dim">How many players each team has. This locks when the draft starts.</p>
    <section class="rule-box"><h2>${drafted + now.ir} spots on every team</h2><p>The draft is ${drafted} rounds.${now.ir ? " IR starts empty." : ""}</p><div class="spots-map">${chip(now.guards, "G")}${chip(now.bigs, "F/C")}${chip(now.flex, "Any")}${chip(now.bench, "BN", "bn")}${chip(now.ir, "IR", "ir")}</div></section>
    ${setGroup("Starters", `${starts}, from 5 to 9`, stepper("guards", "Guards", now.guards, low("guards"), high("guards")) + stepper("bigs", "Forwards and centers", now.bigs, low("bigs"), high("bigs")) + stepper("flex", "Any position", now.flex, low("flex"), high("flex")))}
    ${setGroup("Everyone else", "", stepper("bench", "Bench", now.bench, 2, 6, "2 to 6") + stepper("ir", "Injured (IR)", now.ir, 0, 2, "Up to 2, for hurt players"))}
    ${same(usual) ? "" : `<p class="plain-links"><button type="button" class="plain" id="usual">Back to the usual 7, 4 and 1</button></p>`}${saveRow()}`;
    $("save").disabled = same(was);
    $("save").onclick = (e) => saveRules(o, now, e.target);
    if ($("usual")) $("usual").onclick = () => { Object.assign(now, usual); paint(); };
  };
  onStep(box, (k, by) => { now[k] += by; paint(); });
  paint();
}

const twoWays = (key, list, value) => `<div class="segment" role="group">${list.map(([v, text]) => `<button type="button" data-set="${key}" data-value="${v}" aria-pressed="${String(v) === String(value)}">${text}</button>`).join("")}</div>`;
// A moment as the values a date box and a time box use, on this person's clock.
const dateBox = (at) => { const d = new Date(at), two = (n) => String(n).padStart(2, "0"); return [`${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`, `${two(d.getHours())}:${two(d.getMinutes())}`]; };
function schedulePage(box, o) {
  const l = o.league, set = l.drafts_at ? dateBox(l.drafts_at) : ["", ""], was = { date: set[0], time: set[1], playoffs: playoffTeams(l), ends_on: lastDayOf(l) }, now = { ...was };
  const at = () => (now.date && now.time ? new Date(`${now.date}T${now.time}`) : null), size = o.open ? l.max_teams : o.teams.length;
  const change = () => { const x = {}; if (o.open && (now.date !== was.date || now.time !== was.time)) x.drafts_at = at()?.toISOString() ?? null; if (now.playoffs !== was.playoffs) x.playoffs = now.playoffs; if (now.ends_on !== was.ends_on) x.ends_on = now.ends_on; return x; };
  const season = () => {
    const l2 = { ...l, playoff_teams: now.playoffs, ends_on: now.ends_on, drafts_at: at()?.toISOString() || null }, start = firstWeek(l2), { weeks, rounds } = playoffPlan(l2, size, start);
    const marks = Array.from({ length: weeks }, (_, i) => { const left = weeks - i; return rounds && left <= rounds ? `<i class="po">${left === 1 ? "F" : "SF"}</i>` : `<i>${i + 1}</i>`; }).join("");
    $("season").innerHTML = `<h2>${o.open && !at() ? "Your season, if you draft this week" : "Your season"}</h2><div class="weeks-bar" style="grid-template-columns:repeat(${Math.max(1, weeks)},minmax(0,1fr))">${marks}</div><div class="cal-ends"><span>${shortDate(day(start))}</span><span>${rounds === 2 ? "Semifinals, then the final" : rounds ? "Ends with the final" : "No playoffs"}</span><span>${shortDate(day(now.ends_on))}</span></div>`;
    const half = !!now.date !== !!now.time; $("save").disabled = half || !Object.keys(change()).length;
    if ($("clear")) $("clear").hidden = !now.date && !now.time;
    if ($("tells")) $("tells").innerHTML = at() ? `The draft starts by itself ${esc(draftTime(at()))}, and robots take any empty spots. Everyone with reminders on gets one 15 minutes before.` : "Pick a day and time, and the draft starts by itself. Or leave it empty and start it yourself.";
  };
  const last = isoDay(day(now.ends_on) - 21 * DAY);
  box.innerHTML = `<p class="dim">${o.open ? "When you draft and how" : "How"} the season ends. This locks when Week 1 starts.</p>
  ${o.open ? `<section class="rule-box"><h2>Draft day</h2><p id="tells"></p><div class="when-boxes"><input type="date" id="draft-day" aria-label="Draft day" min="${dateBox(Date.now())[0]}" max="${last}" value="${now.date}"><input type="time" id="draft-time" aria-label="Draft time" value="${now.time}"></div><button type="button" class="link" id="clear">Clear the draft time</button></section>` : ""}
  <section class="rule-box"><h2>Playoff teams</h2><p>${size < 4 ? "Leagues with fewer than 4 teams go straight to a final." : "With 4, the playoffs take two weeks. With 2, just one."}</p><div data-row="playoffs"></div></section>
  <section class="rule-box"><h2>Last day</h2><p>Mar 14 ends conference tournament week, so some players play four games and some play one. Mar 7 ends before most of that.</p><div data-row="ends_on"></div></section>
  <section class="rule-box" id="season"></section>${saveRow()}`;
  const rows = () => { box.querySelector("[data-row=playoffs]").innerHTML = twoWays("playoffs", [[2, "2 teams"], [4, "4 teams"]], now.playoffs); box.querySelector("[data-row=ends_on]").innerHTML = twoWays("ends_on", [["2027-03-07", "Mar 7"], ["2027-03-14", "Mar 14"]], now.ends_on); season(); };
  box.onclick = (e) => { const b = e.target.closest("[data-set]"); if (!b) return; const { set: k, value } = b.dataset; now[k] = k === "playoffs" ? Number(value) : value; rows(); box.querySelector(`[data-set="${k}"][data-value="${value}"]`).focus({ preventScroll: true }); };
  if (o.open) {
    $("draft-day").oninput = (e) => { now.date = e.target.value; if (now.date && !now.time) { now.time = "20:00"; $("draft-time").value = now.time; } season(); };
    $("draft-time").oninput = (e) => { now.time = e.target.value; season(); };
    $("clear").onclick = () => { now.date = now.time = ""; $("draft-day").value = $("draft-time").value = ""; season(); };
  }
  $("save").onclick = (e) => saveRules(o, change(), e.target);
  rows();
}

function pickupsPage(box, o) {
  const l = o.league, going = l.status === "active" && l.starts_on <= easternDay(), was = l.next_adds ?? addsOf(l); let now = was;
  const paint = () => {
    box.innerHTML = `<p class="dim">How many free agents each team can add in a week.${going ? ` This week stays at ${addsOf(l)}, and a new number starts Monday, ${shortDate(day(nextMonday()))}.` : ""}</p>
    <ul class="rows">${stepper("adds", "Adds a week", now, 0, 10, now === 4 ? "The usual" : now ? "The usual is 4" : "Teams keep who they drafted")}</ul>${saveRow()}`;
    $("save").disabled = now === was;
    $("save").onclick = (e) => saveRules(o, { adds: now }, e.target);
  };
  onStep(box, (_, by) => { now += by; paint(); });
  paint();
}

function tradesPage(box, o) {
  const l = o.league, was = l.trades_until || "", end = lastDayOf(l); let now = was;
  const usual = () => { const d = isoDay(day(end) - 14 * DAY); return d > easternDay() ? d : easternDay(); };
  const paint = () => {
    box.innerHTML = `<p class="dim">A last day for trades stops teams that are out of the race from giving away their best players.</p>
    <section class="rule-box"><h2>Trades are open</h2>${twoWays("until", [["", "All season"], ["day", "Until a day"]], now ? "day" : "")}${now ? `<div class="when-boxes one"><input type="date" id="until" aria-label="Last day for trades" min="${easternDay()}" max="${isoDay(day(end) - DAY)}" value="${now}"></div><p>Trades still go through on that day.</p>` : ""}</section>${saveRow()}`;
    $("save").disabled = now === was;
    if ($("until")) $("until").oninput = (e) => { $("save").disabled = !e.target.value || e.target.value === was; if (e.target.value) now = e.target.value; };
    $("save").onclick = (e) => saveRules(o, { trades_until: now || null }, e.target);
  };
  box.onclick = (e) => { const b = e.target.closest("[data-set]"); if (!b) return; now = b.dataset.value ? now || was || usual() : ""; paint(); };
  paint();
}

function peoplePage(box, o) {
  const { league: l, teams, open } = o, people = teams.filter((t) => t.user_id), others = people.filter((t) => t.user_id !== user.id);
  box.innerHTML = `<p class="dim">The league's name, and who's in it.</p><section class="rule-box"><h2>League name</h2><form id="rename"><input name="name" aria-label="League name" minlength="3" maxlength="40" required value="${esc(l.name)}"><button class="cta">Save</button></form></section>
  <section class="rule-box"><h2>People</h2>${others.length ? `<ul class="members">${others.map((t) => `<li>${teamTag(t)}<span><button type="button" class="plain" data-lead="${t.id}">Put in charge</button><button type="button" class="plain" data-out="${t.id}">Remove</button></span></li>`).join("")}</ul>` : `<p>Nobody else has joined yet. ${open ? `<a href="#league-${l.id}">Invite friends</a>` : "Robots run the other teams."}</p>`}</section>`;
  onSubmit("rename", async (v) => { if (v.name.trim() === l.name) return; await saveRules(o, { name: v.name }, box.querySelector("#rename button")); });
  box.querySelector(".members")?.addEventListener("click", (e) => {
    const b = e.target.closest("[data-lead],[data-out]"); if (!b) return;
    const t = teams.find((x) => x.id === (b.dataset.lead || b.dataset.out)), act = (fn, done, to) => async () => {
      try { await q(sb.rpc(fn, { p_team: t.id })); forgetShell(); if (to) location.hash = to; else render(); setTimeout(() => shout(done), 300); } catch (err) { say(err.message); }
    };
    if (b.dataset.lead) return askSure(`Put ${t.name} in charge?`, "<p>They'll run the league from now on, and you won't be able to change its rules unless they hand it back. You keep your team.</p>", "Hand it over", act("hand_over", `${t.name} runs the league now.`, "league-" + l.id));
    askSure(`Remove ${t.name}?`, open ? "<p>Their spot opens up for someone else. They can join again if they have the link.</p>" : "<p>A robot takes over their team for the rest of the season, so nobody's matchups change. This can't be undone.</p>", "Remove them", act("remove_team", `${t.name} was removed.`), "Keep them");
  });
}
