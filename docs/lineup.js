// The starting five for each day. Uses the helpers in app.js, team.js and home.js.
const spotKind = (pos) => (["G", "PG", "SG"].includes(pos) ? "G" : ["F", "SF", "PF", "C"].includes(pos) ? "B" : "");
const fits = (list) => list.length <= 5 && ["G", "B"].every((k) => list.filter((p) => spotKind(p.position) === k).length <= 3);
const SPOTS = [["Guard", "G"], ["Guard", "G"], ["Forward or center", "B"], ["Forward or center", "B"], ["Any position", ""]];
const FIVE_LABELS = ["G", "G", "F/C", "F/C", "Any"];

// Put five players into the five named spots. A player with no listed position fits anywhere.
function seat(five, spots = SPOTS) {
  const last = spots.length - 1, left = five.slice(), seats = spots.map(([, kind]) => {
    const i = kind ? left.findIndex((p) => spotKind(p.position) === kind) : -1;
    return i < 0 ? null : left.splice(i, 1)[0];
  });
  for (const p of left) {
    const kind = spotKind(p.position);
    const i = kind && !seats[last] ? last : seats.findIndex((x) => !x);
    seats[i] = p;
  }
  return seats;
}

// Which day My team and the Matchup tab are showing.
const look = { key: "", day: "", week: false }; // week is My team's Whole week view
const lastDay = "2027-03-14", STARTS = 10;
const weekDays = (monday) => Array.from({ length: 7 }, (_, i) => isoDay(day(monday) + i * DAY)).filter((d) => d <= lastDay);
const weekday = (d, how = "short") => new Date(day(d)).toLocaleDateString("en-US", { weekday: how, timeZone: "UTC" });
// The five a team has in place on a day: its latest row, without anyone who isn't on the team that day.
const fiveOn = (rows, spots, d) => {
  const row = rows.filter((x) => x.week <= d).sort((a, b) => (a.week < b.week ? 1 : -1))[0];
  return (row?.starters || []).filter((id) => spots.some((s) => s.player_id === id && s.from_date <= d && (!s.to_date || s.to_date > d)));
};
const captainOn = (rows, monday) => rows.filter((x) => x.week <= monday).sort((a, b) => (a.week < b.week ? 1 : -1))[0]?.player_id;
// Whether a game has tipped off. The database has the last word when a lineup is saved.
const tippedOff = (g, today, now) => {
  if (g.game_date !== today) return g.game_date < today;
  if (/postpone|cancel|abandon/i.test(now?.state || "")) return false;
  return g.starts_at ? new Date(g.starts_at) <= Date.now() : Number(new Date().toLocaleString("en-US", { hour: "numeric", hourCycle: "h23", timeZone: "America/New_York" })) >= 12;
};
const gameLine = (g, today, now) => {
  if (!g) return "No game";
  const who = `${g.site === "away" ? "at" : "vs"} ${esc(g.opponent)}`;
  if (g.game_date === today && now) return `${who}, ${todayNote(now)}`;
  if (g.game_date <= today) return who;
  return `${who}${g.starts_at ? `, ${new Date(g.starts_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : ""}`;
};
const dayStrip = (days, on, today, under, extra = "") => `<div class="days" role="group" aria-label="Day">${extra}${days.map((d) => `<button type="button" data-day="${d}" aria-pressed="${d === on}"${d === today ? ` class="today"` : ""}><small>${weekday(d)}</small><b>${Number(d.slice(8))}</b><small>${under(d)}</small></button>`).join("")}</div>`;
const showDay = (box) => { const on = box?.querySelector("[aria-pressed=true]"); if (on) box.scrollLeft = on.offsetLeft - box.offsetLeft - box.clientWidth / 2 + on.clientWidth / 2; };

// My team: this league's players, and a five for each day in leagues with lineups.
async function squadView(id, me) {
  const [league, teams, spots] = await Promise.all([
    q(sb.from("leagues").select("*").eq("id", id).single()),
    q(sb.from("teams").select("*").eq("league_id", id).order("slot")),
    currentRoster(id),
  ]);
  const team = teams.find((t) => t.user_id === user?.id);
  if (!team || league.status !== "active") { location.hash = "league-" + id; return; }
  if (league.mode === "takeover") return fiveView(league, teams, spots, me);
  const today = easternDay();
  if (league.lock_in && today <= lastDay) return lockView(league, teams, team, today, me);
  if (league.lineup && today <= lastDay) return dailyView(league, teams, team, today, me);

  // Older leagues have no lineup to set, and neither does a finished season.
  const week = mondayOf(today), ids = spots.filter((s) => s.team_id === team.id).map((s) => s.player_id);
  const players = await q(sb.from("draft_pool").select("*").in("id", ids).order("proj", { ascending: false }).order("id"));
  const [games, colors, form] = await Promise.all([
    q(sb.from("team_games").select("*").in("team", [...new Set(players.map((p) => p.team))]).gte("game_date", week).lte("game_date", isoDay(day(week) + 6 * DAY)).order("game_date")),
    teamColors(players),
    seasonStats(ids),
  ]);
  if (me !== run) return;
  const playing = (p) => games.filter((g) => g.team === p.team);
  $("app").innerHTML = `${squadHead(team, league.lineup ? "The season is over, so lineups are locked." : "There's no lineup to set in this league. Your best 5 of the week count.", id)}
  <ul class="spots" id="squad">${statHead}${players.map((p) => `<li><button type="button" class="spot-row" data-p="${Number(p.id)}"><i class="spot">${esc(spotName(p.position))}</i>${badge(p, colors)}<span><b>${esc(p.name)}</b>${hurtTag(p.id)}<small>${esc(p.team)}</small><small>${!games.length ? "" : playing(p).length ? `${count(playing(p).length, "game")} this week` : "No games this week"}</small></span><strong>${Number(p.proj).toFixed(1)}<small>proj</small></strong></button>${statRow({ avg: form.find((x) => Number(x.id) === p.id) })}</li>`).join("")}</ul>`;
  $("squad").onclick = (e) => {
    const p = players.find((x) => x.id === Number(e.target.closest("button")?.dataset.p));
    if (p) memberSheet(p, { colors, tiles: playerTiles(p), games: playing(p), buttons: rosterButtons(id) });
  };
}
const playerTiles = (p) => [["Projected", Number(p.proj).toFixed(1)], ["Average", Number(p.fp_avg).toFixed(1)], ["Points", Number(p.ppg).toFixed(1)], ["Position", esc(spotName(p.position)) || "-"]];

async function dailyView(league, teams, team, today, me) {
  const id = league.id, first = league.starts_on > today ? league.starts_on : today, from = mondayOf(first);
  const until = isoDay(Math.min(day(lastDay), Math.max(day(first) + 6 * DAY, day(today) + 20 * DAY)));
  if (look.key !== id || look.day < from || look.day > until) Object.assign(look, { key: id, day: first });
  const spots = await q(sb.from("roster_spots").select("player_id, from_date, to_date").eq("team_id", team.id).or(`to_date.is.null,to_date.gt.${from}`));
  const [all, rows, captains, scores, now, totals] = await Promise.all([
    q(sb.from("draft_pool").select("*").in("id", [...new Set(spots.map((s) => s.player_id))]).order("proj", { ascending: false }).order("id")),
    q(sb.from("lineups").select("week, starters").eq("team_id", team.id).order("week", { ascending: false }).limit(60)),
    q(sb.from("captains").select("week, player_id").eq("team_id", team.id).order("week", { ascending: false }).limit(5)),
    q(sb.from("day_scores").select("*").eq("league_id", id).eq("team_id", team.id).gte("week", from)),
    loadToday(),
    q(sb.from("team_week_scores").select("*").eq("league_id", id)),
  ]);
  const [looks, form, boxes, games, colors] = await Promise.all([
    playerLooks(all.map((p) => p.id)),
    seasonStats(all.map((p) => p.id)),
    all.length ? q(sb.from("game_stats").select("player_id, game_id, game_date, minutes, pts, reb, ast, stl, blk").in("player_id", all.map((p) => p.id)).gte("game_date", from)) : [],
    q(sb.from("team_games").select("*").in("team", [...new Set(all.map((p) => p.team))]).gte("game_date", from).lte("game_date", isoDay(day(mondayOf(until)) + 6 * DAY)).order("game_date")),
    teamColors(all),
  ]);
  if (me !== run) return;

  const find = (x) => all.find((p) => p.id === x), plays = (p, d) => games.find((g) => g.team === p.team && g.game_date === d);
  const line = (p, d) => scores.find((s) => s.player_id === p.id && s.game_date === d);
  const lock = (p, d) => { const g = plays(p, d); return d < today || (!!g && tippedOff(g, today, now.get(p.team))); };
  const fiveAt = (d) => fiveOn(rows, spots, d).map(find).filter(Boolean);
  const roster = (d) => all.filter((p) => spots.some((s) => s.player_id === p.id && s.from_date <= d && (!s.to_date || s.to_date > d)));
  const monday = () => mondayOf(look.day), days = () => weekDays(monday());
  const captain = () => { const p = find(captainOn(captains, monday())); return p && spots.some((s) => s.player_id === p.id && !s.to_date) ? p : null; };
  const begun = (p) => days().some((d) => plays(p, d) && lock(p, d));
  const used = () => scores.filter((s) => s.week === monday() && s.counts).length;
  const boost = (p) => (p === captain() ? 1.5 : 1);
  const open = (d) => d >= first && d <= until;

  // The games still to come that week for a set of fives, as { d, p, worth, counts }. Only the starts a team has left count, earliest first.
  const ahead = (fives) => {
    const tip = (x) => plays(x.p, x.d).starts_at || "";
    return days().filter((d) => d >= today && d >= league.starts_on).flatMap((d) => (fives.get(d) || fiveAt(d)).filter((p) => plays(p, d) && !line(p, d)).map((p) => ({ d, p, worth: Number(p.proj) * boost(p) })))
      .sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : tip(a) < tip(b) ? -1 : tip(a) > tip(b) ? 1 : 0)).map((x, i) => ({ ...x, counts: i < STARTS - used() }));
  };
  const worth = (list) => list.reduce((n, x) => n + (x.counts ? x.worth : 0), 0);
  // The fives Fill my week would set. Mirrors plan_week in the database.
  const bestFives = () => {
    const list = days().filter(open), fives = new Map(list.map((d) => [d, fiveAt(d).filter((p) => lock(p, d))]));
    let left = STARTS - scores.filter((s) => s.week === monday() && s.counts && s.game_date < list[0]).length - [...fives.values()].reduce((n, five) => n + five.length, 0);
    const spare = list.flatMap((d) => roster(d).filter((p) => plays(p, d) && !lock(p, d)).map((p) => ({ d, p })));
    for (const { d, p } of spare.sort((a, b) => b.p.proj - a.p.proj || a.p.id - b.p.id || (a.d < b.d ? -1 : 1))) {
      if (left <= 0) break;
      const five = fives.get(d);
      if (fits([...five, p])) { five.push(p); left--; }
    }
    return fives;
  };
  const dayName = (d) => (d === today ? "today" : weekday(d, "long"));
  const canLead = (p) => days().some(open) && p !== captain() && !begun(p) && !(captain() && begun(captain())) && spots.some((s) => s.player_id === p.id && !s.to_date);

  const plan = season(league, teams, totals), foe = plan.over ? null : plan.pairs(plan.w)?.find((m) => m.includes(team))?.slice(0, 2).find((x) => x && x !== team);
  const mine = plan.pts(team, plan.w), theirs = foe ? plan.pts(foe, plan.w) : 0;
  const game = league.starts_on > today ? `<p>Your first week starts ${shortDate(day(league.starts_on))}.</p>` : foe ? `<a class="team-game" href="#league-${id}"><b>${mine.toFixed(1)}</b> to ${theirs.toFixed(1)} vs ${esc(foe.name)}</a>` : "<p>No opponent this week.</p>";

  $("app").innerHTML = `<div class="squad-head">${teamLogo(team, true)}<div><h1 class="small">${esc(team.name)}</h1>${game}</div></div>
  ${teamLinks(team, id)}
  ${firstTip("squad", "Choose five starters for each day. Tap a position to swap someone in, or a player for more. Not sure? Fill my week picks your best games for you.")}<div id="plan"></div><div id="five"></div>${liveStamp(now)}`;
  let paint = () => {}, undo = null, queue = Promise.resolve();
  // The one thing worth doing next: a better week, then a better captain.
  const nextStep = (current) => {
    const back = undo ? `<button type="button" class="plain" id="undo">Undo</button>` : "";
    if (!days().some(open)) return "";
    const best = ahead(bestFives()), gain = worth(best) - worth(current);
    if (gain >= 1) {
      const has = (x) => current.some((y) => y.counts && y.d === x.d && y.p === x.p), adds = best.filter((x) => x.counts && !has(x)).sort((a, b) => b.worth - a.worth);
      const two = adds.filter((x, i) => adds.findIndex((y) => y.p === x.p) === i).slice(0, 2), rest = adds.length - two.length;
      const names = two.map((x) => `${esc(lastName(x.p.name))} ${dayName(x.d)}`).join(rest ? ", " : " and ");
      return `<div class="next-step"><p><b>+${gain.toFixed(1)} projected points</b><span>${names ? `Start ${names}${rest > 0 ? ` and ${count(rest, "more game")}` : ""}.` : "Bench a few early games to save starts for better ones."}</span></p><span class="actions"><button type="button" class="cta" id="fill">Fill my week</button>${back}</span></div>`;
    }
    const extra = (p) => current.reduce((n, x) => n + (x.counts && x.p === p ? Number(p.proj) / 2 : 0), 0);
    const lead = roster(days().find(open)).filter(canLead).sort((a, b) => extra(b) - extra(a))[0], more = lead ? extra(lead) - (captain() ? extra(captain()) : 0) : 0;
    if (more >= 2) return `<div class="next-step"><p><b>${esc(lastName(lead.name))} would make a better captain</b><span>About ${more.toFixed(1)} more points this week.</span></p><span class="actions"><button type="button" class="cta" id="lead" data-lead="${Number(lead.id)}">Make captain</button>${back}</span></div>`;
    return `<div class="next-step set"><p><b>${used() >= STARTS ? "All 10 starts are used" : "Your week is set"}</b><span>${used() >= STARTS ? "Nothing more counts until Monday." : "These are your best games. Nothing to fix."}</span></p>${back ? `<span class="actions">${back}</span>` : ""}</div>`;
  };
  // Every player's games this week in one grid. Tap a game to start or bench them that day.
  const grid = (current) => {
    const list = all.filter((p) => days().some((d) => roster(d).includes(p)));
    const cell = (p, d) => {
      const g = plays(p, d), s = line(p, d), here = roster(d).includes(p), starts = here && fiveAt(d).includes(p);
      if (!g || !here) return `<td></td>`;
      const who = `${g.site === "away" ? "at" : "vs"} ${esc(g.opponent)}`, label = `${esc(p.name)}, ${weekday(d, "long")} ${who}`;
      if (s) return `<td><span class="game done${s.counts ? " on" : ""}" title="${who}"><b>${(Number(s.fp) * (s.captain ? 1.5 : 1)).toFixed(0)}</b><small>${who}</small><i class="sr">${s.counts ? "points" : "points on the bench"}</i></span></td>`;
      const wasted = starts && d >= today && !current.some((x) => x.d === d && x.p === p && x.counts), mark = starts ? (wasted ? "!" : "&#10003;") : "+";
      const kind = `game${starts ? (wasted ? " late" : " on") : ""}`;
      return !open(d) || lock(p, d) ? `<td><span class="${kind} shut" title="${who}"><b>${starts ? mark : "-"}</b><small>${who}</small></span></td>`
        : `<td><button type="button" class="${kind}" data-cell="${Number(p.id)}" data-on="${d}" aria-pressed="${starts}" aria-label="${label}, ${starts ? "starting" : "on the bench"}${wasted ? ", past your 10 starts" : ""}"><b>${mark}</b><small>${who}</small></button></td>`;
    };
    return `<div class="week-grid"><table><thead><tr><th>Player</th>${days().map((d) => `<th${d === today ? ` class="today"` : ""}><button type="button" data-day="${d}" data-open="1" aria-label="Open ${weekday(d, "long")}"><small>${weekday(d)}</small><b>${Number(d.slice(8))}</b></button></th>`).join("")}</tr></thead>
    <tbody>${list.map((p) => `<tr><th scope="row"><button type="button" data-who="${Number(p.id)}"><b>${esc(lastName(p.name))}</b>${hurtTag(p.id)}<small>${esc(spotName(p.position))}${p === captain() ? ` <i class="cap">Captain</i>` : ` ${Number(p.proj).toFixed(1)}`}</small></button></th>${days().map((d) => cell(p, d)).join("")}</tr>`).join("")}</tbody></table></div>
    <p class="grid-key"><span><i class="on">&#10003;</i>Starting</span><span><i>+</i>On the bench</span>${current.some((x) => !x.counts) ? `<span><i class="late">!</i>Past your 10</span>` : ""}</p>`;
  };
  const top = (note = "") => {
    const n = used(), current = ahead(new Map()), left = current.length, over = Math.max(0, n + left - STARTS), at = $("plan").querySelector(".days")?.scrollLeft, told = $("plan").querySelector(".starts")?.open;
    const go = (d, label, text) => (d ? `<button type="button" class="plain" data-day="${d}" aria-label="${text}">${label}</button>` : "");
    const before = isoDay(day(monday()) - DAY), after = isoDay(day(monday()) + WEEK), planned = Math.min(left, STARTS - n), free = STARTS - n - planned;
    $("plan").innerHTML = `${nextStep(current)}
    <div class="plan-head"><h2>${shortDate(day(days()[0]))} to ${shortDate(day(days().at(-1)))}</h2><span>${go(before >= from ? (before < first ? first : before) : "", "&larr;", "Week before")}${go(after <= until ? after : "", "&rarr;", "Week after")}</span></div>
    <details class="starts"${told ? " open" : ""}><summary><span class="pips" aria-hidden="true">${Array.from({ length: STARTS }, (_, i) => `<i class="${i < n ? "used" : i < n + left ? "set" : ""}"></i>`).join("")}</span><span><b>${n} of ${STARTS}</b> starts used${planned ? `, ${planned} planned` : ""}${free && days().some(open) ? `, ${free} open` : ""}${over ? `. <b class="hot">${over} more won't count</b>` : ""}</span><i class="why-mark" aria-label="What's a start?">?</i></summary>
    <p>A start is one game played by one of your five. Your first 10 starts of the week count, so save them for your best games. Your captain earns 1.5 times all week, and locks when their first game starts.</p></details>
    <div class="segment view-pick" role="group" aria-label="View"><button type="button" data-view="" aria-pressed="${!look.week}">One day</button><button type="button" data-view="week" aria-pressed="${look.week}">Whole week</button></div>
    ${look.week ? `<p class="tip" id="saved" role="status">${note || (days().some(open) ? "Tap a game to start or bench a player." : "This week is over.")}</p>${grid(current)}` : dayStrip(days(), look.day, today, (d) => (d < today ? scores.filter((s) => s.game_date === d && s.counts).reduce((x, s) => x + Number(s.fp) * (s.captain ? 1.5 : 1), 0).toFixed(0) + " pts" : ((n) => (n ? count(n, "game") : "Off"))(fiveAt(d).filter((p) => plays(p, d)).length)))}`;
    $("five").hidden = look.week;
    const strip = $("plan").querySelector(".days"); if (strip) { if (at === undefined) showDay(strip); else strip.scrollLeft = at; }
  };
  const draw = (note) => { if (me !== run) return; top(note); if (look.week) $("five").innerHTML = ""; else paint(note); };
  const put = (d, five) => { const i = rows.findIndex((x) => x.week === d), row = { week: d, starters: five.map((p) => p.id) }; if (i < 0) rows.push(row); else rows[i] = row; };
  // Saves go one at a time, in the order they were tapped. If one fails, the page reloads what's really saved.
  const send = (change) => { draw("Saving..."); queue = queue.then(change).then(() => draw("Saved.")).catch(async (err) => { if (me === run) { await render(); say(err.message); } }); return queue; };
  const save = (five) => { const d = look.day; undo = null; put(d, five); return send(() => q(sb.rpc("set_day", { p_league: id, p_day: d, p_starters: five.map((p) => p.id) }))); };

  const tip = () => {
    const d = look.day, five = fiveAt(d), name = d === today ? "Today" : weekday(d, "long");
    if (d < today) return `${name} is over.`;
    if (d < league.starts_on) return "Your season hasn't started yet.";
    const total = five.reduce((n, p) => n + (line(p, d) ? Number(line(p, d).fp) : plays(p, d) ? Number(p.proj) : 0) * boost(p), 0);
    if (!games.some((g) => g.game_date === d)) return `None of your players have a game ${d === today ? "today" : `on ${name}`}.`;
    if (!five.some((p) => plays(p, d))) return `None of your five play ${dayName(d)}.`;
    return `${name}: <b>${total.toFixed(1)}</b> projected`;
  };
  // "Off, plays Friday", so a day off isn't a mystery.
  const off = (p) => { const d = days().find((x) => x > look.day && plays(p, x)); return d ? `Off, plays ${weekday(d, "long")}` : "No more games this week"; };
  const lead = (p) => { const wk = monday(), i = captains.findIndex((x) => x.week === wk); undo = null; if (i < 0) captains.push({ week: wk, player_id: p.id }); else captains[i].player_id = p.id; return send(() => q(sb.rpc("set_captain", { p_league: id, p_day: wk, p_player: p.id }))); };
  paint = rosterList($("five"), {
    colors, ok: fits, tip, tiles: playerTiles, buttons: rosterButtons(id), captain, look: (p) => looks.get(p.id),
    stats: (p) => { const g = boxes.find((x) => x.player_id === p.id && x.game_date === look.day), live = g && look.day === today && now.get(p.team)?.period > 0; return statRow({ game: g, live, when: live ? "Live" : look.day === today ? "Today" : weekday(look.day), avg: form.find((x) => Number(x.id) === p.id) }); },
    shut: () => !open(look.day),
    players: () => { const d = look.day; return roster(d).sort((a, b) => !!plays(b, d) - !!plays(a, d)); },
    five: () => fiveAt(look.day), locked: (p) => !open(look.day) || lock(p, look.day), idle: (p) => !plays(p, look.day),
    status: (p) => { const s = line(p, look.day); return `${plays(p, look.day) ? gameLine(plays(p, look.day), today, now.get(p.team)) : off(p)}${s?.started && !s.counts ? `, <b class="hot">past your 10</b>` : ""}`; },
    value: (p) => { const s = line(p, look.day); return s ? [(Number(s.fp) * (s.captain ? 1.5 : 1)).toFixed(1), "points"] : plays(p, look.day) && look.day >= today ? [(Number(p.proj) * boost(p)).toFixed(1), "proj"] : ["-", ""]; },
    games: (p) => days().map((d) => plays(p, d)).filter(Boolean),
    swap: (comes, sits) => save([...fiveAt(look.day).filter((p) => p !== sits), comes]), sit: (p) => save(fiveAt(look.day).filter((x) => x !== p)),
    canCaptain: canLead, setCaptain: lead,
  });
  // Start or bench one player on one day, from the grid. A saved five stays in place until the next saved day, so the day after keeps the five it had.
  const flip = (p, d) => {
    const five = fiveAt(d), next = isoDay(day(d) + DAY), after = open(next) && !rows.some((x) => x.week === next) ? fiveAt(next) : null;
    let then = five.filter((x) => x !== p);
    if (then.length === five.length) {
      // Trade places with someone who's off that day, or take an open spot.
      const sits = fits([...five, p]) ? null : five.filter((x) => !plays(x, d)).sort((a, b) => a.proj - b.proj).find((x) => fits([...five.filter((y) => y !== x), p]));
      if (sits === undefined) return top(`No room for <b>${esc(lastName(p.name))}</b> ${dayName(d)}. Bench ${five.length < 5 || spotKind(p.position) ? "someone who plays the same spot" : "someone"} first.`);
      then = [...five.filter((x) => x !== sits), p];
    }
    undo = null;
    if (after) put(next, after);
    put(d, then);
    const set = (x, list) => q(sb.rpc("set_day", { p_league: id, p_day: x, p_starters: list.map((y) => y.id) }));
    send(async () => { if (after) await set(next, after); await set(d, then); });
  };
  draw();
  $("plan").onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.day) { look.day = b.dataset.day; undo = null; if (b.dataset.open) look.week = false; return draw(); }
    if ("view" in b.dataset) { look.week = !!b.dataset.view; draw(); return $("plan").querySelector(".view-pick [aria-pressed=true]").focus({ preventScroll: true }); }
    if (b.dataset.cell) { flip(find(Number(b.dataset.cell)), b.dataset.on); return $("plan").querySelector(`[data-cell="${b.dataset.cell}"][data-on="${b.dataset.on}"]`)?.focus({ preventScroll: true }); }
    if (b.dataset.who) { const p = find(Number(b.dataset.who)); return memberSheet(p, { colors, tiles: playerTiles(p), look: looks.get(p.id), games: days().map((d) => plays(p, d)).filter(Boolean), buttons: rosterButtons(id) }); }
    if (b.dataset.lead) return lead(find(Number(b.dataset.lead)));
    const ahead = days().filter(open);
    if (b.id === "undo") { const old = undo; undo = null; for (const [d, five] of old) put(d, five); send(async () => { for (const [d, five] of old) await q(sb.rpc("set_day", { p_league: id, p_day: d, p_starters: five.map((p) => p.id) })); }); }
    if (b.id === "fill") {
      const old = ahead.map((d) => [d, fiveAt(d)]);
      send(async () => {
        await q(sb.rpc("fill_week", { p_league: id, p_day: ahead[0] }));
        const fresh = await q(sb.from("lineups").select("week, starters").eq("team_id", team.id).order("week", { ascending: false }).limit(60));
        rows.splice(0, rows.length, ...fresh); undo = old;
      });
    }
  };
  if (look.day === today || look.week) refreshSoon(now);
}
// The buttons under a team's name. March teams can't add or trade, so they only get the first.
const teamLinks = (team, id) => `<nav class="team-links" aria-label="Your team">${[["team/" + team.id, "edit", "Edit team"], ...(id ? [["players/" + id, "plus", "Add players"], ["trades/" + id, "swap", "Trade"]] : [])].map(([to, k, text]) => `<a href="#${to}">${icon(k)}${text}</a>`).join("")}</nav>`;
const squadHead = (team, text, id) => `<div class="squad-head">${teamLogo(team, true)}<div><h1 class="small">${esc(team.name)}</h1><p>${text}</p></div></div>
  ${teamLinks(team, id)}`;
