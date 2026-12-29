// The starting five for each day. Uses the helpers in app.js, team.js and home.js.
const spotKind = (pos) => (["G", "PG", "SG"].includes(pos) ? "G" : ["F", "SF", "PF", "C"].includes(pos) ? "B" : "");
const fits = (list) => list.length <= 5 && ["G", "B"].every((k) => list.filter((p) => spotKind(p.position) === k).length <= 3);
const SPOTS = [["Guard", "G"], ["Guard", "G"], ["Forward or center", "B"], ["Forward or center", "B"], ["Any position", ""]];

// Put five players into the five named spots. A player with no listed position fits anywhere.
function seat(five) {
  const left = five.slice(), seats = SPOTS.map(([, kind]) => {
    const i = kind ? left.findIndex((p) => spotKind(p.position) === kind) : -1;
    return i < 0 ? null : left.splice(i, 1)[0];
  });
  for (const p of left) {
    const kind = spotKind(p.position);
    const i = kind && !seats[4] ? 4 : seats.findIndex((x) => !x);
    seats[i] = p;
  }
  return seats;
}

// Which day My team and the Matchup tab are showing.
const look = { key: "", day: "" };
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
  if (league.lineup && today <= lastDay) return dailyView(league, team, today, me);

  // Older leagues have no lineup to set, and neither does a finished season.
  const week = mondayOf(today), ids = spots.filter((s) => s.team_id === team.id).map((s) => s.player_id);
  const players = await q(sb.from("draft_pool").select("*").in("id", ids).order("proj", { ascending: false }).order("id"));
  const [games, colors] = await Promise.all([
    q(sb.from("team_games").select("*").in("team", [...new Set(players.map((p) => p.team))]).gte("game_date", week).lte("game_date", isoDay(day(week) + 6 * DAY)).order("game_date")),
    teamColors(players),
  ]);
  if (me !== run) return;
  const playing = (p) => games.filter((g) => g.team === p.team);
  $("app").innerHTML = `${squadHead(team, league.lineup ? "The season is over, so lineups are locked." : "There's no lineup to set in this league. Your best 5 of the week count.", id)}
  <ul class="spots" id="squad">${players.map((p) => `<li><button type="button" class="spot-row" data-p="${Number(p.id)}"><i class="spot">${esc(spotName(p.position))}</i>${badge(p, colors)}<span><b>${esc(p.name)}</b><small>${esc(p.team)}</small><small>${!games.length ? "" : playing(p).length ? `${count(playing(p).length, "game")} this week` : "No games this week"}</small></span><strong>${Number(p.proj).toFixed(1)}<small>proj</small></strong></button></li>`).join("")}</ul>`;
  $("squad").onclick = (e) => {
    const p = players.find((x) => x.id === Number(e.target.closest("button")?.dataset.p));
    if (p) memberSheet(p, { colors, tiles: playerTiles(p), games: playing(p), buttons: rosterButtons(id) });
  };
}
const playerTiles = (p) => [["Projected", Number(p.proj).toFixed(1)], ["Average", Number(p.fp_avg).toFixed(1)], ["Points", Number(p.ppg).toFixed(1)], ["Position", esc(spotName(p.position)) || "-"]];

async function dailyView(league, team, today, me) {
  const id = league.id, first = league.starts_on > today ? league.starts_on : today, from = mondayOf(first);
  const until = isoDay(Math.min(day(lastDay), Math.max(day(first) + 6 * DAY, day(today) + 20 * DAY)));
  if (look.key !== id || look.day < from || look.day > until) Object.assign(look, { key: id, day: first });
  const spots = await q(sb.from("roster_spots").select("player_id, from_date, to_date").eq("team_id", team.id).or(`to_date.is.null,to_date.gt.${from}`));
  const [all, rows, captains, scores, now] = await Promise.all([
    q(sb.from("draft_pool").select("*").in("id", [...new Set(spots.map((s) => s.player_id))]).order("proj", { ascending: false }).order("id")),
    q(sb.from("lineups").select("week, starters").eq("team_id", team.id).order("week", { ascending: false }).limit(60)),
    q(sb.from("captains").select("week, player_id").eq("team_id", team.id).order("week", { ascending: false }).limit(5)),
    q(sb.from("day_scores").select("*").eq("league_id", id).eq("team_id", team.id).gte("week", from)),
    loadToday(),
  ]);
  const [looks, games, colors] = await Promise.all([
    playerLooks(all.map((p) => p.id)),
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
  // Starters who play that day and don't have a score yet.
  const coming = (d) => (d < today || d < league.starts_on ? 0 : fiveAt(d).filter((p) => plays(p, d) && !line(p, d)).length);
  const boost = (p) => (p === captain() ? 1.5 : 1);
  const open = (d) => d >= first && d <= until;

  $("app").innerHTML = `${squadHead(team, "Set a five for each day. Players lock at tip-off.", id)}${firstTip("squad", (league.starts_on > today ? `Your first week starts ${shortDate(day(league.starts_on))}. ` : "") + "Tap a player to swap them or make them captain. Not sure? Fill my week picks your best games for you.")}<div id="plan"></div><div id="five"></div>
  <p class="dim">Your first 10 starts of the week count. A start is one game played by one of your five. Your captain earns 1.5 times all week, and locks when their first game of the week starts.</p>${liveStamp(now)}`;
  let paint = () => {}, undo = null, queue = Promise.resolve();
  const top = () => {
    const n = used(), left = days().reduce((sum, d) => sum + coming(d), 0), over = Math.max(0, n + left - STARTS), at = $("plan").querySelector(".days")?.scrollLeft;
    const go = (d, label, text) => (d ? `<button type="button" class="plain" data-day="${d}" aria-label="${text}">${label}</button>` : "");
    const before = isoDay(day(monday()) - DAY), after = isoDay(day(monday()) + WEEK), can = days().some(open);
    $("plan").innerHTML = `<div class="plan-head"><h2>${shortDate(day(days()[0]))} to ${shortDate(day(days().at(-1)))}</h2><span>${go(before >= from ? (before < first ? first : before) : "", "&larr;", "Week before")}${go(after <= until ? after : "", "&rarr;", "Week after")}</span></div>
    ${dayStrip(days(), look.day, today, (d) => (d < today ? scores.filter((s) => s.game_date === d && s.counts).reduce((x, s) => x + Number(s.fp) * (s.captain ? 1.5 : 1), 0).toFixed(0) + " pts" : ((n) => `${n} play${n === 1 ? "s" : ""}`)(fiveAt(d).filter((p) => plays(p, d)).length)))}
    <div class="starts"><span class="pips" aria-hidden="true">${Array.from({ length: STARTS }, (_, i) => `<i class="${i < n ? "used" : i < n + left ? "set" : ""}"></i>`).join("")}</span><span><b>${n} of ${STARTS}</b> starts used${left ? `, ${Math.min(left, STARTS - n)} planned` : ""}${over ? `. <b class="hot">${over} more won't count</b>` : ""}</span>
    ${can ? `<span class="actions"><button type="button" id="fill">Fill my week</button>${undo ? `<button type="button" class="plain" id="undo">Undo</button>` : ""}</span>` : ""}</div>`;
    const strip = $("plan").querySelector(".days"); if (at === undefined) showDay(strip); else strip.scrollLeft = at;
  };
  const draw = (note) => { if (me !== run) return; top(); paint(note); };
  const put = (d, five) => { const i = rows.findIndex((x) => x.week === d), row = { week: d, starters: five.map((p) => p.id) }; if (i < 0) rows.push(row); else rows[i] = row; };
  // Saves go one at a time, in the order they were tapped. If one fails, the page reloads what's really saved.
  const send = (change) => { draw("Saving..."); queue = queue.then(change).then(() => draw("Saved.")).catch(async (err) => { if (me === run) { await render(); say(err.message); } }); return queue; };
  const save = (five) => { const d = look.day; undo = null; put(d, five); return send(() => q(sb.rpc("set_day", { p_league: id, p_day: d, p_starters: five.map((p) => p.id) }))); };

  const tip = () => {
    const d = look.day, five = fiveAt(d), name = d === today ? "Today" : weekday(d, "long");
    if (d < today) return `${name} is over.`;
    if (d < league.starts_on) return "Your season hasn't started yet.";
    const idle = five.filter((p) => !plays(p, d) && !lock(p, d)).length, spare = roster(d).filter((p) => !five.includes(p) && plays(p, d) && !lock(p, d));
    const total = five.reduce((n, p) => n + (line(p, d) ? Number(line(p, d).fp) : plays(p, d) ? Number(p.proj) : 0) * boost(p), 0);
    if (!games.some((g) => g.game_date === d)) return `None of your players have a game ${d === today ? "today" : `on ${name}`}.`;
    return `${name}: <b>${total.toFixed(1)}</b> projected${(idle || five.length < 5) && spare.length && used() + days().reduce((n, x) => n + coming(x), 0) < STARTS ? `. <b class="hot">${esc(lastName(spare[0].name))} plays and is on your bench</b>` : ""}`;
  };
  paint = rosterList($("five"), {
    colors, ok: fits, tip, tiles: playerTiles, buttons: rosterButtons(id), captain, look: (p) => looks.get(p.id),
    players: () => { const d = look.day; return roster(d).sort((a, b) => !!plays(b, d) - !!plays(a, d)); },
    five: () => fiveAt(look.day), locked: (p) => !open(look.day) || lock(p, look.day), idle: (p) => !plays(p, look.day),
    status: (p) => { const s = line(p, look.day); return `${gameLine(plays(p, look.day), today, now.get(p.team))}${s?.started && !s.counts ? `, <b class="hot">past your 10</b>` : ""}`; },
    value: (p) => { const s = line(p, look.day); return s ? [(Number(s.fp) * (s.captain ? 1.5 : 1)).toFixed(1), "points"] : plays(p, look.day) && look.day >= today ? [(Number(p.proj) * boost(p)).toFixed(1), "proj"] : ["-", ""]; },
    games: (p) => days().map((d) => plays(p, d)).filter(Boolean),
    swap: (comes, sits) => save([...fiveAt(look.day).filter((p) => p !== sits), comes]), sit: (p) => save(fiveAt(look.day).filter((x) => x !== p)),
    canCaptain: (p) => days().some(open) && p !== captain() && !begun(p) && !(captain() && begun(captain())) && spots.some((s) => s.player_id === p.id && !s.to_date),
    setCaptain: (p) => { const wk = monday(), i = captains.findIndex((x) => x.week === wk); if (i < 0) captains.push({ week: wk, player_id: p.id }); else captains[i].player_id = p.id; return send(() => q(sb.rpc("set_captain", { p_league: id, p_day: wk, p_player: p.id }))); },
  });
  top();
  $("plan").onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.day) { look.day = b.dataset.day; undo = null; paint(); return top(); }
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
  if (look.day === today) refreshSoon(now);
}
const squadHead = (team, text, id) => `<div class="squad-head">${teamLogo(team, true)}<div><h1 class="small">${esc(team.name)}</h1><p>${text}</p></div></div>
  <p class="plain-links"><a href="#team/${team.id}">Name, colors and logo</a>${id ? `<a href="#players/${id}">Add players</a><a href="#trades/${id}">Trade</a>` : ""}</p>`;
