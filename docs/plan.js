// The weekly game plan for Lock-In leagues: the moves worth making, who plays when, and the scores worth locking in.
// Uses the helpers in app.js, team.js, lineup.js, lockin.js and scout.js. The numbers are the same ones My team uses.
// The moves, in the order to make them. Everyone is { id, position, proj, est, starting, stays, leads, begun, ir }:
//   stays  can't be benched (locked, or has points or a game going)     leads  is captain now     begun  their first game has started
// `free` is free agents, best first, `adds` how many are left this week, and `room` the open roster spots.
function planMoves(team, free, adds, room) {
  const mine = team.filter((p) => !p.ir), was = mine.find((p) => p.leads);
  let seven = mine.filter((p) => p.starting), captain = was;
  const boost = (p) => (p === captain ? 1.5 : 1), without = (list, p) => list.filter((x) => x !== p), moves = [];
  // The best place for someone: an open spot, or instead of the starter they beat by the most.
  const place = (comes) => [null, ...seven.filter((p) => !p.stays)].filter((sits) => fitsSeven([...without(seven, sits), comes]))
    .map((sits) => ({ comes, sits, gain: comes.est * boost(comes) - (sits ? sits.est * boost(sits) : 0) })).sort((a, b) => b.gain - a.gain)[0];
  const best = (list) => list.map(place).filter(Boolean).sort((a, b) => b.gain - a.gain || b.comes.proj - a.comes.proj)[0];

  const starts = [], before = seven;
  // Whether each swap fits once the ones above it are made.
  const inOrder = (steps) => { let five = before; return steps.every((m) => m.kind === "captain" || fitsSeven(five = [...without(five, m.sits), m.comes])); };
  for (let i = 0; i < 7; i++) {
    const m = best(mine.filter((p) => !seven.includes(p) && p.est > 0));
    if (!m || m.gain < 0.05) break;
    starts.push({ kind: "start", ...m }); seven = [...without(seven, m.sits), m.comes];
  }
  if (starts.reduce((n, m) => n + m.gain, 0) >= 1) moves.push(...starts); else seven = before; // tiny gains aren't worth a tap

  const extra = (p) => (p && seven.includes(p) ? p.est / 2 : 0);
  const lead = was?.begun ? null : seven.filter((p) => p !== was && !p.begun).sort((a, b) => extra(b) - extra(a))[0];
  if (lead && extra(lead) - extra(was) >= 2) { moves.push({ kind: "captain", comes: lead, sits: was, gain: extra(lead) - extra(was) }); captain = lead; }

  // One pickup, and only if they'd start. It never costs a better player: whoever leaves projects about the same or lower.
  const near = adds > 0 ? free.map(place).filter(Boolean).sort((a, b) => b.gain - a.gain || b.comes.proj - a.comes.proj) : [], most = near[0]?.gain || 0;
  for (const m of near) {
    if (m.gain < 1) break;
    const keeps = [...without(seven, m.sits)], drop = room > 0 ? null : mine.filter((p) => !keeps.includes(p) && !p.stays && p !== captain && p.proj <= m.comes.proj + 1).sort((a, b) => a.proj - b.proj)[0];
    if (room < 1 && !drop) continue;
    // If they'd take over from someone we just moved in, skip that move.
    let steps = [...moves, { kind: "add", ...m, drop }];
    for (let i; (i = steps.findIndex((x) => x.kind === "start" && x.comes === steps.at(-1).sits)) >= 0;) {
      const add = steps.at(-1), fewer = [...steps.slice(0, i), ...steps.slice(i + 1, -1), { ...add, sits: steps[i].sits, gain: add.gain + steps[i].gain }];
      if (!inOrder(fewer)) break;
      steps = fewer;
    }
    moves.splice(0, moves.length, ...steps); seven = [...keeps, m.comes]; break;
  }
  const total = (list, lead) => list.reduce((n, p) => n + p.est * (p === lead ? 1.5 : 1), 0);
  return { moves, seven, captain, now: total(before, was), then: total(seven, captain), most };
}

// The plan page opens from My team all week. "Week 1", or "Semifinals".
const planName = (s) => `${weekName(s, Math.min(s.w, s.total - 1))} game plan`;
const planSeen = (id, monday) => `plan-${id}-${monday}`;

async function planView(id, me) {
  const [league, teams] = await leagueFirst(id), today = easternDay();
  if (me !== run) return;
  const team = teams.find((t) => t.user_id === user?.id);
  if (!team || league.status !== "active" || !league.lock_in || today > lastDay) { location.replace("#" + (team && league.status === "active" ? "squad/" : "league-") + id); return; }
  knowLeague(league, team);
  const monday = mondayOf(league.starts_on > today ? league.starts_on : today), days = weekDays(monday);
  const [spots, captains, totals, used, held, claims, now] = await Promise.all([
    q(sb.rpc("spots_now", { p_league: id })),
    q(sb.from("captains").select("team_id, week, player_id").in("team_id", teams.map((t) => t.id)).lte("week", monday)),
    q(sb.from("team_week_scores").select("*").eq("league_id", id)),
    q(sb.rpc("moves_this_week", { p_team: team.id })),
    currentRoster(id),
    q(sb.from("on_claims").select("*").eq("league_id", id)),
    loadToday(),
  ]);
  const standing = spots.filter((s) => s.team_id === team.id), board = () => sb.from("scouting").select("*");
  const taken = `(${[...held.map((s) => s.player_id), ...claims.map((c) => c.player_id), 0].join(",")})`;
  const open = () => board().not("id", "in", taken).eq("missed", 0).gte("games", 5).order("proj", { ascending: false }).order("id");
  // Three games can lift someone a little above their projection, so those get a list of their own.
  const [pool, guards, bigs, busy] = await Promise.all([
    q(board().in("id", standing.map((s) => s.player_id)).order("proj").order("id")),
    q(open().eq("grp", "G").limit(25)), q(open().eq("grp", "B").limit(25)), q(open().or("left_now.gte.3,left_next.gte.3").limit(25)),
  ]);
  const healthy = (p) => !isInactive(p.id) && hurtNow(p.id)?.status !== "out", free = [...new Map([...guards, ...bigs, ...busy].map((p) => [Number(p.id), p])).values()].filter(healthy);
  const games = await q(sb.from("team_games").select("*").in("team", [...new Set([...pool, ...free].map((p) => p.team))]).gte("game_date", monday).lte("game_date", days.at(-1)).order("game_date").order("starts_at"));
  if (me !== run) return;

  // The same facts for my players and free agents.
  const over = (g) => tippedOff(g, today, now.get(g.team)), off = (g) => g.game_date === today && /postpone|cancel|abandon/i.test(now.get(g.team)?.state || "");
  const plays = (p) => games.filter((g) => g.team === p.team && !off(g)), togo = (p) => plays(p).filter((g) => !over(g));
  const leaderOf = (t) => captainOn(captains.filter((c) => c.team_id === t.id), monday), spot = (p) => standing.find((s) => s.player_id === Number(p.id));
  const early = league.starts_on > today, wk = early ? "next week" : "this week", full = (p, left) => ({ ...p, id: Number(p.id), proj: Number(p.proj), left_now: left, out_now: Number(p.proj) * left, left_next: p.left_next });
  const roster = pool.map((p) => {
    const s = spot(p);
    return { ...full(p, s.togo), est: Number(s.est), starting: s.starting, ir: s.ir, stays: s.locked || (s.starting && (s.fp !== null || s.playing)), leads: s.player_id === leaderOf(team), begun: plays(p).some(over) };
  });
  const others = free.map((p) => { const left = togo(p).length; return { ...full(p, left), est: rideValue(Number(p.proj), left) }; }).filter((p) => p.left_now);
  const adds = Math.max(0, 4 - used), back = roster.find((p) => p.ir && healthy(p)), room = league.roster_size - roster.filter((p) => !p.ir).length;
  const { moves, seven, captain, now: before, then, most } = planMoves(roster, others, back ? 0 : adds, room);
  // A finished score worth keeping comes first, because it can run out.
  const keeps = roster.filter((p) => { const s = spot(p); return p.starting && !s.locked && !s.playing && s.fp !== null && s.togo && Number(s.fp) >= rideValue(p.proj, s.togo); }).sort((a, b) => (spot(a).next_at < spot(b).next_at ? -1 : 1));
  moves.unshift(...keeps.map((p) => ({ kind: "lock", comes: p, sits: null, gain: 0 })));
  const [colors, eases] = await Promise.all([
    teamColors([...roster, ...moves.map((m) => m.comes)]),
    q(sb.from("matchups").select("*").in("team", [...new Set(seven.flatMap(plays).map((g) => g.opponent))])),
  ]);
  if (me !== run) return;

  const s = season(league, teams, totals), foe = s.over ? null : s.pairs(s.w)?.find((m) => m.includes(team))?.slice(0, 2).find((x) => x && x !== team);
  const worthOf = (t) => spots.filter((x) => x.team_id === t.id && x.starting).reduce((n, x) => n + Number(x.est) * (x.player_id === leaderOf(t) ? 1.5 : 1), 0);
  const name = (p) => esc(lastName(p.name)), short = (p) => esc(lastName(p.name).replace(/^\S\. /, "")), nextAt = (p) => spot(p)?.next_at || togo(p)[0]?.starts_at;
  if (!recall(planSeen(id, monday))) { remember(planSeen(id, monday)); forgetShell(); } // so Home stops asking

  // Moves made from this page stay on it, checked off, for as long as they're still true.
  const key = `plan-done-${team.id}`, kept = (() => { try { const x = JSON.parse(recall(key)); return x?.week === monday ? x.done : []; } catch { return []; } })();
  const mine = (x) => roster.find((p) => p.id === x), done = kept.filter((d) => (d.kind === "captain" ? mine(d.id)?.leads : d.kind === "add" ? mine(d.id) : mine(d.id)?.starting));
  const did = (m) => remember(key, JSON.stringify({ week: monday, done: [...done.filter((d) => d.kind !== m.kind || d.id !== m.comes.id), { kind: m.kind, id: m.comes.id, name: m.comes.name, gain: m.gain }] }));
  const DID = { start: (n) => `${n} is starting`, captain: (n) => `${n} is your captain`, add: (n) => `You picked up ${n}` };

  const who = (p, note, gone) => `<span class="gp-who${gone ? " out" : ""}">${badge(p, colors)}<span><b>${name(p)}</b>${hurtTag(p.id)}<small>${note}</small></span></span>`;
  const swap = (a, b) => `<div class="gp-swap">${a}<svg viewBox="0 0 24 24" aria-label="for"><path d="M5 12h14M13 6l6 6-6 6"/></svg>${b}</div>`;
  const tries = (p) => `${count(p.left_now, "game")}`;
  const why = ({ comes: a, sits: b }) => {
    if (!b) return `You have an open spot, and ${short(a)} can fill it.`;
    if (!healthy(b)) return `${short(b)} is hurt or inactive.`;
    if (!b.left_now) return `${short(b)} has no games ${early ? "" : "left "}${wk}.`;
    if (a.left_now > b.left_now) return `${short(a)} has ${tries(a)}, so you get ${a.left_now} tries at a good score. ${short(b)} has ${b.left_now}.`;
    return `${short(a)} projects for ${a.proj.toFixed(1)} points a game, next to ${b.proj.toFixed(1)} for ${short(b)}.`;
  };
  // Some swaps only fit after the ones above them.
  const five = roster.filter((p) => p.starting), ready = (m) => m.kind !== "start" || fitsSeven([...five.filter((p) => p !== m.sits), m.comes]);
  const step = (m, i) => {
    const a = m.comes, b = m.sits, go = (text) => (ready(m) ? `<button type="button" class="${i ? "plain" : "cta"}" data-move="${i}">${text}</button>` : `<small>Make the moves above first.</small>`);
    const [title, body, button] = m.kind === "lock" ? [`Lock in ${short(a)}'s ${(Number(spot(a).fp) * (a === captain ? 1.5 : 1)).toFixed(1)}`, `<p>There's only a <b>${inTen(beatChance(a.proj, Number(spot(a).fp), a.left_now)).toLowerCase()}</b> chance ${short(a)} beats it. You have until ${whenNext(spot(a).next_at)}.</p>`, `${slideLock((Number(spot(a).fp)).toFixed(1), `data-move="${i}"`, i ? "plain" : "cta")}<button type="button" class="plain">Why?</button>`]
      : m.kind === "start" ? [b ? `Start ${short(a)} over ${short(b)}` : `Start ${short(a)}`, `<p>${why(m)}</p>${b ? swap(who(b, `${tries(b)}`, true), who(a, tries(a))) : ""}`, go(`Start ${short(a)}`)]
      : m.kind === "captain" ? [`Make ${short(a)} your captain`, `<p>Your captain scores 1.5 times the points.${nextAt(a) ? ` Pick before ${short(a)} plays ${whenNext(nextAt(a))}.` : ""}</p>`, go("Make captain")]
      : [`Pick up ${esc(a.name)}`, `<p>A free agent with ${tries(a)}${early ? "" : " left"} ${wk}. ${b ? `Then start ${short(a)} over ${short(b)}, ${!healthy(b) ? "who is hurt or inactive" : b.left_now < a.left_now ? `who has ${b.left_now || "none"}` : "who projects for less"}.` : `${short(a)} would fill your open spot.`}</p>${m.drop ? swap(who(m.drop, "Drop", true), who(a, "Pick up")) : ""}`, `${go(`Pick up ${short(a)}`)}<button type="button" class="plain" data-report>Scouting report</button>`];
    return `<section class="gp-step${i ? "" : " now"}"><i>${done.length + i + 1}</i><h2><span>${title}</span>${m.gain ? `<em>+${m.gain.toFixed(1)}</em>` : ""}</h2><div>${body}<div class="gp-do">${button}</div></div></section>`;
  };
  const checked = (d) => `<section class="gp-step done"><i>${icon("check")}</i><h2><span>${DID[d.kind](esc(lastName(d.name).replace(/^\S\. /, "")))}</span>${d.kind === "add" ? "" : `<em>+${Number(d.gain).toFixed(1)}</em>`}</h2></section>`;
  const noAdd = moves.some((m) => m.kind === "add") ? "" : back ? [`${short(back)} is healthy again`, `Bring them back from injured reserve on <a href="#squad/${id}">My team</a> before you add anyone.`]
    : !adds ? ["No pickups left", "You've used all 4 adds this week. You get 4 more on Monday."]
    : ["No pickup needed", most > 0.05 ? `The best free agent would add about ${most.toFixed(1)} points ${wk}. Save your adds.` : `No free agent would beat your starters ${wk}. Save your adds.`];

  // One line for each starter: the score worth locking in after their next game, or where they stand now.
  const lockNote = (p) => {
    const x = spot(p), k = p === captain ? 1.5 : 1, fp = x?.fp == null ? null : (Number(x.fp) * k).toFixed(1), more = today >= BRACKETS && new Date(day(today)).getUTCDay() !== 0 ? 1 : 0;
    if (x?.locked) return [fp, "Locked in"];
    if (x?.playing) return [fp ?? "Live", "Playing now"];
    const left = fp === null ? Math.max(p.left_now - 1, more) : p.left_now || more;
    if (fp !== null) return left ? [`${lockAt(rideValue(p.proj, left), k)}+`, `Has ${fp}`] : [fp, "Final"];
    return !p.left_now ? ["-", "No games"] : left ? [`${lockAt(rideValue(p.proj, left), k)}+`, ""] : ["1 game", "Whatever they score"];
  };
  const ahead = (p) => (spot(p)?.locked ? plays(p).filter(over) : plays(p)), on = (d) => seven.map((p) => [p, ahead(p).find((g) => g.game_date === d)]).filter((x) => x[1]).sort((a, b) => ((a[1].starts_at || "9") < (b[1].starts_at || "9") ? -1 : 1));
  const ease = (p, g) => { const x = eases.filter((e) => e.team === g.opponent && (!spotKind(p.position) || e.grp === spotKind(p.position))); return x.length ? x.reduce((n, e) => n + Number(e.ease), 0) / x.length : null; };
  const clock = (g) => (g.game_date === today && now.get(g.team) ? todayNote(now.get(g.team)) : over(g) ? "Played" : g.starts_at ? new Date(g.starts_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "Time not set");
  const list = seven.slice().sort((a, b) => (b === captain) - (a === captain) || b.proj - a.proj);
  let show = days.find((d) => d >= today && on(d).length) || days[0];
  const week = () => `<div class="gp-week" role="group" aria-label="Day">${days.map((d) => `<button type="button" data-on="${d}" aria-pressed="${d === show}"${on(d).length ? "" : ` class="none"`}>${weekday(d)}<b>${on(d).length}</b></button>`).join("")}</div>
    <ul class="gp-list">${on(show).map(([p, g]) => `<li>${who(p, versus(g.site, g.opponent) + (over(g) ? "" : easeTag(ease(p, g))))}<time>${clock(g)}</time></li>`).join("") || `<li class="dim">None of your starters play ${weekday(show, "long")}.</li>`}</ul>`;

  $("app").innerHTML = `<h1 class="small">${planName(s)}</h1><p class="gp-sub">${esc(team.name)}${foe ? ` vs <b>${esc(foe.name)}</b>` : ""}, ${shortDate(day(days[0]))} to ${shortDate(day(days.at(-1)))}</p>
  <div class="gp-total"><strong>${Math.round(then)}</strong><span>${moves.some((m) => m.gain) ? `projected if you make ${moves.length === 1 ? "this move" : `these ${moves.length} moves`}.<br><b>You're at ${Math.round(before)} now.</b>` : `projected points ${wk}.<br>`}${foe ? ` ${esc(foe.name)}: ${Math.round(worthOf(foe))}.` : ""}</span></div>
  <div class="gp-cols"><div>${done.map(checked).join("")}${moves.map(step).join("")}${moves.length ? "" : `<section class="gp-step done"><i>${icon("check")}</i><h2><span>You're set for now</span></h2><div><p>Your best starters and captain are in.</p></div></section>`}
  ${noAdd ? `<p class="gp-none"><b>${noAdd[0]}</b>${noAdd[1]}</p>` : ""}</div>
  <div><h2 class="part">Who plays when</h2><p class="gp-say">How many of your starters play each day. Tap a day to see them.</p><div id="gp-week">${week()}</div>
  <h2 class="part">Lock-in numbers</h2><p class="gp-say">One game from each starter counts. If someone scores this much, lock it in. If it's lower, My team shows the odds of beating it.</p>
  <ul class="gp-list gp-nums">${list.map((p) => { const [n, note] = lockNote(p); return `<li>${who(p, `${[...new Set(ahead(p).map((g) => weekday(g.game_date)))].join(", ") || "No games"}${p === captain ? ` <em class="cap">Captain</em>` : ""}${roster.includes(p) ? "" : ". If you add them"}`)}<strong>${n}${note ? `<small>${note}</small>` : ""}</strong></li>`; }).join("")}</ul></div></div>
  <p class="plain-links"><a href="#squad/${id}">Back to My team</a></p>`;

  $("gp-week").onclick = (e) => { const b = e.target.closest("[data-on]"); if (!b) return; show = b.dataset.on; $("gp-week").innerHTML = week(); $("gp-week").querySelector("[aria-pressed=true]").focus({ preventScroll: true }); };
  const pickup = () => {
    const m = moves.find((x) => x.kind === "add"), stuck = new Set(roster.filter((p) => p.ir || spot(p).locked).map((p) => p.id));
    setEarly(league);
    return [m, { league, teams, mine: roster.slice().sort((a, b) => (b === m.drop) - (a === m.drop) || a.proj - b.proj), myTeam: team, owner: new Map(held.map((x) => [Number(x.player_id), teams.find((t) => t.id === x.team_id)])), adding: true, left: adds, adds: 4, waits: new Map(), stuck, room, colors,
      lost: (p) => pointsLost(standing, [p.id], () => p.name, (x) => (x === leaderOf(team) ? 1.5 : 1)), where: schoolSpot, done: () => { did(m); return render(); } }];
  };
  const app = $("app").querySelector(".gp-cols");
  app.onclick = async (e) => {
    if (e.target.closest("[data-report]")) { const [m, o] = pickup(); return scoutReport(m.comes, o).catch((err) => say(err.message)); }
    const b = e.target.closest("[data-move]"), m = b && moves[b.dataset.move]; if (!m) return;
    if (m.kind === "add") { const [, o] = pickup(); return addSheet(m.comes, o, m.drop?.id); }
    app.querySelectorAll("[data-move]").forEach((x) => { x.disabled = true; });
    try {
      await q(m.kind === "start" ? sb.rpc("swap_spot", { p_league: id, p_in: m.comes.id, p_out: m.sits?.id ?? null, p_sure: false }) : sb.rpc("set_captain", { p_league: id, p_day: monday, p_player: m.comes.id }));
      did(m); await render();
    } catch (err) { await render(); say(err.message); }
  };
  refreshSoon(now);
}
