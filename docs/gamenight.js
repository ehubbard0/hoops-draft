// Game night: who's likely to win, and the moments as they happen. Uses the helpers in app.js and team.js.
const REACTIONS = ["🔥", "😂", "😭", "👏"];
const night = { key: "", look: "", day: "", odds: null, feed: "", proj: new Map() }; // the last answer, so a refresh doesn't blink

function nightKey(key) { if (night.key !== key) Object.assign(night, { key, odds: null, feed: "", all: false }); }

// Points a team gets, from each player's games. Mirrors team_week_scores in the database.
function tally(rule, crew) {
  const each = crew.map((c) => {
    return c.games.reduce((n, x) => n + x, 0) * (c.captain ? 1.5 : 1);
  });
  return (rule === "best5" ? each.sort((a, b) => b - a).slice(0, 5) : each).reduce((n, x) => n + x, 0);
}

// `scale` is how big this league's points run next to the usual ones.
// Play out the rest of the week many times. The seed is fixed, so the same scores always give the same odds.
// Each player has `done` (final scores), `live` ({ fp, left, on }), `ahead` (games to come) and `proj`.
function playOut(rule, sides, times = 3000, scale = 1) {
  let seed = 7;
  const random = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const bell = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  // From this season's box scores: a player's games swing by about twice the square root of their average.
  const game = (proj, left) => proj * left + 2.05 * scale * Math.sqrt(Math.max(proj / scale, 1) * left) * bell();
  const open = sides.some((s) => s.some((c) => !c.sealed && (c.live.length || c.ahead)));
  const sum = [0, 0]; let wins = 0;
  if (!open) times = 1;
  for (let i = 0; i < times; i++) {
    const [a, b] = sides.map((crew) => rule === "lock" ? crew.reduce((n, c) => n + lockedScore(c, game, random, scale) * (c.captain ? 1.5 : 1), 0) : tally(rule, crew.map((c) => ({ captain: c.captain, games: [...c.done,
      ...c.live.map((g) => (g.on || random() < 0.5 ? g.fp + game(c.proj, g.left) : 0)),
      ...Array.from({ length: c.ahead }, () => (random() < 0.96 ? Math.max(0, game(c.proj, 1)) : 0))] }))));
    sum[0] += a; sum[1] += b; wins += a > b ? 1 : a === b ? 0.5 : 0;
  }
  const win = open ? Math.min(0.99, Math.max(0.01, wins / times)) : wins;
  return { open, proj: sum.map((x) => x / times), win: [win, 1 - win] };
}

// One starter's week in a Lock-In league, if they're locked at the right time. `now` is the score they have, and `sealed` means it's locked.
function lockedScore(c, game, random, scale) {
  let score = c.now;
  if (c.sealed) return score || 0;
  for (const g of c.live) score = Math.max(0, g.fp + game(c.proj, g.left));
  for (let k = c.ahead; k > 0 && !(score !== null && score >= rideValue(c.proj, k, scale)); k--) if (random() < 0.96) score = Math.max(0, game(c.proj, 1));
  return score || 0;
}

// How much of a game is left, from 1 to 0. College games are two 20 minute halves.
const gameLeft = (g) => Math.min(1, Math.max(0, (g.period === 1 ? 1200 + (g.clock || 0) : g.period === 2 ? g.clock || 0 : 60) / 2400));

// Everything the odds and the feed are worked out from, and the plan for each player's week.
// Each side is { team, total, crew }, with crew as { id, p, captain, from, to }. In daily leagues, `on` has the days a player's game counts.
async function weekPlans(league, rule, sides, start, stop) {
  const crews = sides.map((s) => s.crew), all = crews.flat(), ids = [...new Set(all.map((c) => c.id))], today = easternDay(), known = (id) => (league.scoring ? `${league.id} ${league.scoring} ${id}` : id);
  if (!ids.length) return null;
  const need = ids.filter((id) => !night.proj.has(known(id)));
  const [games, stats, moments, proj] = await Promise.all([
    q(sb.from("team_games").select("game_id, team, game_date, starts_at").in("team", [...new Set(all.map((c) => c.p.team))]).gte("game_date", start).lte("game_date", stop)),
    q(sb.from("game_stats").select(`game_id, player_id, game_date, ${LINE}`).in("player_id", ids).gte("game_date", start).lte("game_date", stop)),
    q(sb.from("moments").select("*").in("player_id", ids).gte("game_date", start).lte("game_date", stop).order("id")),
    !need.length ? [] : league.scoring ? q(poolOf(league, "player_id:id, proj").in("id", need)) : q(sb.from("player_projections").select("*").in("player_id", need)),
  ]);
  if (league.scoring) for (const x of [...stats, ...moments]) x.fp = pointsIn(league, x);
  for (const p of proj) night.proj.set(known(p.player_id), Number(p.proj));
  const gameIds = [...new Set(games.map((g) => g.game_id))], momentIds = moments.map((m) => m.id);
  const [now, finals, reactions] = await Promise.all([
    gameIds.length ? q(sb.from("live_games").select("*").in("game_id", gameIds)) : [],
    gameIds.length ? q(sb.from("final_games").select("game_id").in("game_id", gameIds)) : [],
    momentIds.length ? q(sb.from("moment_reactions").select("*").eq("league_id", league.id).in("moment_id", momentIds)) : [],
  ]);
  const status = new Map(now.map((g) => [g.game_id, g])), over = new Set(finals.map((g) => g.game_id));
  const counts = (c, date) => (c.on ? c.on.has(date) : date >= c.from && (!c.to || date < c.to));

  const plans = crews.map((crew) => crew.map((c) => {
    const out = { id: c.id, captain: c.captain, proj: night.proj.get(known(c.id)) || 0, done: [], live: [], ahead: 0 }, seen = new Set();
    const lines = stats.filter((s) => s.player_id === c.id && counts(c, s.game_date));
    const running = (id, startsAt) => { const g = status.get(id); return g && !over.has(id) && g.period > 0 && !/^finished|postpone|cancel|abandon/i.test(g.state) && Date.now() - new Date(startsAt) < 4 * 36e5 ? g : null; };
    for (const g of games.filter((x) => x.team === c.p.team && counts(c, x.game_date))) {
      seen.add(g.game_id);
      const line = lines.find((s) => s.game_id === g.game_id), on = running(g.game_id, g.starts_at);
      if (on) out.live.push({ fp: Number(line?.fp || 0), left: gameLeft(on), on: !!line });
      else if (line) out.done.push(Number(line.fp));
      else if (g.game_date >= today && !over.has(g.game_id) && !/^finished|postpone|cancel|abandon/i.test(status.get(g.game_id)?.state || "")) out.ahead++;
    }
    for (const s of lines) if (!seen.has(s.game_id)) out.done.push(Number(s.fp));
    if (rule === "lock") {
      const g = c.spot, going = games.map((x) => x.team === c.p.team && running(x.game_id, x.starts_at)).find(Boolean);
      const sofar = going && stats.find((s) => s.player_id === c.id && s.game_id === going.game_id);
      return { ...out, now: g.fp, sealed: g.locked, done: [], live: g.playing ? [{ fp: Number(sofar?.fp || 0), left: going ? gameLeft(going) : 1 }] : [], ahead: g.togo };
    }
    return out;
  }));
  // Future fives are private, so both teams are assumed to spend the starts they have left on their best players.
  if (rule === "daily") crews.forEach((crew, i) => {
    let left = STARTS - crew.reduce((n, c) => n + c.on.size, 0); const busy = {};
    const ahead = crew.flatMap((c, k) => games.filter((g) => g.team === c.p.team && g.game_date > today && g.game_date >= c.from && (!c.to || g.game_date < c.to)).map((g) => ({ k, d: g.game_date })));
    for (const { k, d } of ahead.sort((a, b) => plans[i][b.k].proj - plans[i][a.k].proj)) if (left > 0 && (busy[d] || 0) < 5) { plans[i][k].ahead++; busy[d] = (busy[d] || 0) + 1; left--; }
  });
  return { plans, stats, games, moments, reactions };
}

// Fills in the odds and the feed after the scores are on screen.
async function gameNight(league, rule, sides, start, stop, mine, me) {
  const week = await weekPlans(league, rule, sides, start, stop);
  if (!week || me !== run) return;
  const { plans, stats, games, moments, reactions } = week;
  if (sides.length === 2) { night.odds = playOut(rule, plans, 3000, scaleOf(league)); paintOdds(sides); }
  night.feed = feedHtml(league, rule, sides, stats, games, moments, reactions, mine);
  const box = $("moments");
  if (!box) return;
  box.innerHTML = night.feed;
  box.onclick = async (e) => {
    const b = e.target.closest("[data-react]"), more = e.target.closest("[data-more]");
    if (more) { night.picking = more.parentElement.classList.toggle("open") ? Number(more.dataset.more) : null; return; }
    if (b) {
      b.disabled = true; night.picking = null;
      try { await q(sb.rpc("react", { p_league: league.id, p_moment: Number(b.dataset.moment), p_emoji: b.dataset.react })); await gameNight(league, rule, sides, start, stop, mine, me); }
      catch (err) { b.disabled = false; say(err.message); }
    } else if (e.target.id === "all-moments") { night.all = true; box.classList.add("all"); e.target.remove(); }
  };
}

function paintOdds(sides) {
  const box = $("odds"), o = night.odds;
  if (!box || !o) return;
  const pct = o.win.map((x) => Math.round(x * 100));
  box.innerHTML = o.open ? `<div class="odds-row"><span><b>${pct[0]}%</b> to win</span><span><b>${pct[1]}%</b> to win</span></div>
    <div class="odds-bar" role="img" aria-label="${esc(sides[0].team.name)} has a ${pct[0]}% chance to win"><i style="width:${pct[0]}%"></i></div>
    <div class="odds-row"><small>Projected ${o.proj[0].toFixed(1)}</small><small>Projected ${o.proj[1].toFixed(1)}</small></div>` : "";
}

// Newest first. Replays the week to spot who took the lead, and when.
function feedHtml(league, rule, sides, stats, games, moments, reactions, mine) {
  const score = new Map(), team = new Map(); // player id to { game: points }
  sides.forEach((s, i) => s.crew.forEach((c) => { score.set(c.id, {}); team.set(c.id, i); }));
  const player = (id) => sides[team.get(id)].crew.find((c) => c.id === id);
  const counted = (id, date) => { const c = player(id); return c.on ? c.on.has(date) : date >= c.from && (!c.to || date < c.to); };
  const told = new Set(moments.map((m) => `${m.player_id}-${m.game_id}`)), tips = new Map(games.map((g) => [g.game_id, g.starts_at]));
  const events = [
    ...stats.filter((s) => counted(s.player_id, s.game_date) && !told.has(`${s.player_id}-${s.game_id}`)).map((s) => ({ ...s, at: tips.get(s.game_id) || s.game_date, quiet: true })),
    ...moments.filter((m) => counted(m.player_id, m.game_date)),
  ].sort((a, b) => new Date(a.at) - new Date(b.at) || a.id - b.id);
  const totals = () => sides.map((s) => tally(rule, s.crew.map((c) => ({ captain: c.captain, games: Object.values(score.get(c.id)) }))));
  const last = new Map(), items = [];
  let ahead = null;
  // Lines from the same update land together, so the lead is only checked once they're all in.
  const settle = () => {
    const [a, b = 0] = totals(), lead = sides.length < 2 || a === b ? ahead : a > b ? 0 : 1, item = items.at(-1);
    if (item && ahead !== null && lead !== ahead) item.lead = lead;
    ahead = lead;
  };
  events.forEach((e, i) => {
    score.get(e.player_id)[e.game_id] = Number(e.fp);
    if (!e.quiet) {
      const key = `${e.player_id}-${e.game_id}`, was = last.get(key) || { fp: 0, pts: 0, reb: 0, ast: 0, stl: 0, blk: 0 };
      last.set(key, e);
      items.push({ m: e, was });
    }
    if (i === events.length - 1 || events[i + 1].at !== e.at) settle();
  });
  if (!items.length) return "";
  const words = { pts: "point", reb: "rebound", ast: "assist", stl: "steal", blk: "block" };
  const row = ({ m, was, lead }) => {
    const c = player(m.player_id), side = sides[team.get(m.player_id)], gain = (Number(m.fp) - Number(was.fp)) * (c.captain ? 1.5 : 1);
    const did = Object.entries(words).filter(([k]) => m[k] > was[k]).map(([k, w]) => count(m[k] - was[k], w)).join(", ");
    const got = reactions.filter((r) => r.moment_id === m.id);
    const buttons = REACTIONS.map((x) => { const n = got.filter((r) => r.emoji === x).length, my = got.some((r) => r.emoji === x && r.user_id === user?.id);
      return mine || n ? `<button type="button" class="react${my ? " on" : ""}${n ? "" : " spare"}" data-react="${x}" data-moment="${Number(m.id)}" aria-pressed="${my}" aria-label="React ${x}${n ? `, ${n} so far` : ""}"${mine ? "" : " disabled"}>${x}${n ? ` ${n}` : ""}</button>` : ""; }).join("");
    return `${lead === undefined ? "" : `<li class="lead"><b>${esc(sides[lead].team.name)}</b> took the lead</li>`}<li><div class="moment"><strong>+${gain.toFixed(1)}</strong><span><b>${esc(lastName(c.p.name))}</b>${c.captain ? ` <i class="cap">Captain</i>` : ""}<small>${schoolSpot(c.p)}</small><small>${did}</small><small>${esc(side.team.name)}, ${momentTime(m.at)}</small></span></div><div class="reacts${night.picking === m.id ? " open" : ""}">${buttons}${mine ? `<button type="button" class="react more" data-more="${Number(m.id)}" aria-label="Add a reaction">☺ +</button>` : ""}</div></li>`;
  };
  return `<h2 class="part">Big moments</h2><ul class="moments">${items.reverse().map(row).join("")}</ul>${items.length > 6 && !night.all ? `<button type="button" class="plain" id="all-moments">Show all ${items.length}</button>` : ""}`;
}
const momentTime = (at) => { const d = new Date(at), time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); return Date.now() - d < 12 * 36e5 ? time : `${d.toLocaleDateString([], { weekday: "short" })} ${time}`; };

// The league's games in a row on top. Tap one to see it.
const gameStrip = (games) => (games.length < 2 ? "" : `<nav class="strip" aria-label="Games this week">${games.map((g) => `<a href="${g.href}"${g.on ? ` class="on" aria-current="page"` : ""}>${[g.a, g.b].map((t, i) => (t ? `<span><i>${esc(t.name)}</i><b>${g.pts[i].toFixed(1)}</b></span>` : `<span class="dim">Bye</span>`)).join("")}</a>`).join("")}</nav>`);
function showGame() {
  const on = document.querySelector(".strip .on");
  if (on) on.parentElement.scrollLeft = on.offsetLeft - on.parentElement.offsetLeft - 12;
}
