// The weekly game plan for Lock-In leagues: the moves worth making, who plays when, and the scores worth locking in.
// Uses the helpers in app.js, team.js, lineup.js, lockin.js, rules.js and scout.js. The numbers are the same ones My team uses.
// The moves, in the order to make them. Everyone is { id, position, proj, est, starting, stays, leads, begun, ir }:
//   stays  can't be benched (locked, or has points or a game going)     leads  is captain now     begun  their first game has started
// `free` is free agents, best first, `adds` how many are left this week, and `room` the open roster spots.
// `fits` says whether a list can start together, and `scale` how big this league's points run next to the usual ones.
function planMoves(team, free, adds, room, fits, scale = 1) {
  const mine = team.filter((p) => !p.ir), was = mine.find((p) => p.leads);
  let seven = mine.filter((p) => p.starting), captain = was;
  const boost = (p) => (p === captain ? 1.5 : 1), without = (list, p) => list.filter((x) => x !== p), moves = [];
  // The best place for someone: an open spot, or instead of the starter they beat by the most.
  const place = (comes) => [null, ...seven.filter((p) => !p.stays)].filter((sits) => fits([...without(seven, sits), comes]))
    .map((sits) => ({ comes, sits, gain: comes.est * boost(comes) - (sits ? sits.est * boost(sits) : 0) })).sort((a, b) => b.gain - a.gain)[0];
  const best = (list) => list.map(place).filter(Boolean).sort((a, b) => b.gain - a.gain || b.comes.proj - a.comes.proj)[0];

  const starts = [], before = seven;
  // Whether each swap fits once the ones above it are made.
  const inOrder = (steps) => { let five = before; return steps.every((m) => m.kind === "captain" || fits(five = [...without(five, m.sits), m.comes])); };
  for (let i = 0; i < 9; i++) {
    const m = best(mine.filter((p) => !seven.includes(p) && p.est > 0));
    if (!m || m.gain < 0.05 * scale) break;
    starts.push({ kind: "start", ...m }); seven = [...without(seven, m.sits), m.comes];
  }
  if (starts.reduce((n, m) => n + m.gain, 0) >= scale) moves.push(...starts); else seven = before; // tiny gains aren't worth a tap

  const extra = (p) => (p && seven.includes(p) ? p.est / 2 : 0);
  const lead = was?.begun ? null : seven.filter((p) => p !== was && !p.begun).sort((a, b) => extra(b) - extra(a))[0];
  if (lead && extra(lead) - extra(was) >= 2 * scale) { moves.push({ kind: "captain", comes: lead, sits: was, gain: extra(lead) - extra(was) }); captain = lead; }

  // One pickup, and only if they'd start. It never costs a better player: whoever leaves projects about the same or lower.
  const near = adds > 0 ? free.map(place).filter(Boolean).sort((a, b) => b.gain - a.gain || b.comes.proj - a.comes.proj) : [], most = near[0]?.gain || 0;
  for (const m of near) {
    if (m.gain < scale) break;
    const keeps = [...without(seven, m.sits)], drop = room > 0 ? null : mine.filter((p) => !keeps.includes(p) && !p.stays && p !== captain && p.proj <= m.comes.proj + scale).sort((a, b) => a.proj - b.proj)[0];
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

// A starter who's done with a low score, and someone on the bench who'd likely beat it. The score goes away, so it takes a lot more points to be worth it.
function planSwap(team, { seven, captain }, fits, scale = 1) {
  const boost = (p) => (p === captain ? 1.5 : 1), spare = team.filter((p) => !p.ir && !seven.includes(p) && p.left_now > 0 && p.est > 0);
  const best = seven.filter((p) => p.final).flatMap((sits) => spare.filter((p) => fits([...seven.filter((x) => x !== sits), p])).map((comes) => ({ kind: "swap", comes, sits, gain: comes.est * boost(comes) - sits.est * boost(sits) }))).sort((a, b) => b.gain - a.gain)[0];
  return best?.gain >= 5 * scale ? best : null;
}
// The same moves with whatever runs out first on top, as long as each one still works after the ones above it. `by` says when a move runs out.
function planOrder(team, moves, fits, by) {
  let seven = team.filter((p) => !p.ir && p.starting);
  const rest = moves.slice(), list = [], swaps = (m) => ["start", "add", "swap"].includes(m.kind), after = (m, five) => [...five.filter((p) => p !== m.sits), m.comes];
  const works = (m, five) => (swaps(m) ? (!m.sits || five.includes(m.sits)) && fits(after(m, five)) && (!m.drop || m.drop === m.sits || !five.includes(m.drop)) : m.kind !== "captain" || five.includes(m.comes));
  // A move can go next if it works now and the others still work after it, in the order they came.
  const first = (m) => { let five = seven; return [m, ...rest.filter((x) => x !== m)].every((x) => { const ok = works(x, five); if (swaps(x)) five = after(x, five); return ok; }); };
  while (rest.length) {
    const m = rest.filter(first).sort((a, b) => (by(a) === by(b) ? 0 : by(a) - by(b)))[0] || rest[0];
    rest.splice(rest.indexOf(m), 1); list.push(m);
    if (swaps(m)) seven = after(m, seven);
  }
  return list;
}

// The plan page opens from My team all week. "Week 1", or "Semifinals".
const planName = (s) => `${weekName(s, Math.min(s.w, s.total - 1))} game plan`;
const planSeen = (id, monday) => `plan-${id}-${monday}`;

// Everything the plan is made of. The plan page, Today and My team all ask here, so they always say the same thing.
async function loadPlan(league, teams, team) {
  const id = league.id, today = easternDay();
  const scale = scaleOf(league), fits = (list) => fitsSpots(list, league), ends = lastDayOf(league);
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
  const standing = spots.filter((s) => s.team_id === team.id), board = () => scoutingOf(league);
  const taken = `(${[...held.map((s) => s.player_id), ...claims.map((c) => c.player_id), 0].join(",")})`;
  const open = () => board().not("id", "in", taken).eq("missed", 0).gte("games", 5).order("proj", { ascending: false }).order("id");
  // Three games can lift someone a little above their projection, so those get a list of their own.
  const [pool, guards, bigs, busy] = await Promise.all([
    q(board().in("id", standing.map((s) => s.player_id)).order("proj").order("id")),
    q(open().eq("grp", "G").limit(25)), q(open().eq("grp", "B").limit(25)), q(open().or("left_now.gte.3,left_next.gte.3").limit(25)),
  ]);
  const healthy = (p) => !isInactive(p.id) && hurtNow(p.id)?.status !== "out", free = [...new Map([...guards, ...bigs, ...busy].map((p) => [Number(p.id), p])).values()].filter(healthy);
  const games = await q(sb.from("team_games").select("*").in("team", [...new Set([...pool, ...free].map((p) => p.team))]).gte("game_date", monday).lte("game_date", days.at(-1)).order("game_date").order("starts_at"));

  // The same facts for my players and free agents.
  const over = (g) => tippedOff(g, today, now.get(g.team)), off = (g) => g.game_date === today && /postpone|cancel|abandon/i.test(now.get(g.team)?.state || "");
  const plays = (p) => games.filter((g) => g.team === p.team && !off(g)), togo = (p) => plays(p).filter((g) => !over(g));
  const leaderOf = (t) => captainOn(captains.filter((c) => c.team_id === t.id), monday), spot = (p) => standing.find((s) => s.player_id === Number(p.id));
  const early = league.starts_on > today, wk = early ? "next week" : "this week", full = (p, left) => ({ ...p, id: Number(p.id), proj: Number(p.proj), left_now: left, out_now: Number(p.proj) * left, left_next: p.left_next });
  // In a conference tournament the next game may not be set yet, so it counts as one that might happen.
  const mayPlay = (s) => !s.togo && today >= BRACKETS && today < ends && new Date(day(today)).getUTCDay() !== 0, chances = (s) => s.togo || (mayPlay(s) ? 1 : 0);
  const roster = pool.map((p) => {
    const s = spot(p);
    return { ...full(p, s.togo), est: Number(s.est), starting: s.starting, ir: s.ir, stays: s.locked || (s.starting && (s.fp !== null || s.playing)), leads: s.player_id === leaderOf(team), begun: plays(p).some(over),
      final: s.starting && !s.locked && !s.playing && s.fp !== null && !s.togo && !mayPlay(s) };
  });
  const others = free.map((p) => { const left = togo(p).length; return { ...full(p, left), est: rideValue(Number(p.proj), left, scale) }; }).filter((p) => p.left_now);
  const weekly = addsOf(league, monday), fresh = addsOf(league, nextMonday(monday)), adds = today >= ends ? 0 : Math.max(0, weekly - used), back = roster.find((p) => p.ir && healthy(p)), room = league.roster_size - roster.filter((p) => !p.ir).length;
  const found = planMoves(roster, others, back ? 0 : adds, room, fits, scale);
  // The scores worth locking in, a low one worth giving up, and spots nobody on the team can fill.
  const swap = planSwap(roster, found, fits, scale), seven = swap ? [...found.seven.filter((p) => p !== swap.sits), swap.comes] : found.seven;
  const locks = roster.filter((p) => { const s = spot(p); return s.ready && chances(s) && Number(s.fp) >= rideValue(p.proj, chances(s), scale); }).map((comes) => ({ kind: "lock", comes, gain: 0 }));
  const empty = starterCount(league) - seven.length, gap = empty > 0 && !roster.some((p) => !p.ir && !seven.includes(p) && fits([...seven, p])) ? [{ kind: "gap", open: empty, gain: 0 }] : [];
  const nextAt = (p) => (p && (spot(p)?.next_at || togo(p)[0]?.starts_at)) || null, time = (at) => (at ? Date.parse(at) : Infinity);
  // A swap has to happen before either player tips off. A score with no next game set could run out any day.
  const until = (m) => (m.kind === "gap" ? null : m.kind === "lock" ? nextAt(m.comes) : [nextAt(m.comes), nextAt(m.sits)].filter(Boolean).sort((a, b) => time(a) - time(b))[0] || null);
  const by = (m) => (m.kind === "lock" && !until(m) ? Date.now() + DAY : time(until(m)));
  const moves = planOrder(roster, [...locks, ...found.moves, ...(swap ? [swap] : []), ...gap], fits, by);
  const facts = (p) => { const s = spot(p); return { league, scale, fp: Number(s.fp), k: s.player_id === leaderOf(team) ? 1.5 : 1, left: chances(s), togo: s.togo, next_at: s.next_at, game_id: s.game_id, next: togo(p)[0] }; };
  return { league, teams, team, today, ends, monday, days, spots, totals, used, held, now, standing, spot, over, plays, togo, leaderOf, healthy, early, wk, roster, weekly, fresh, adds, back, room, fits, scale, mayPlay, chances, facts,
    moves, by, until, seven, captain: found.captain, before: found.now, then: found.then + (swap?.gain || 0), most: found.most };
}

// The words for a move, the same everywhere: here, on Today and on My team.
// "8:00 PM today", "Friday at 7:00 PM"
const byWhen = (at) => whenNext(at).replace(/^(today|tomorrow) at (.+)$/, "$2 $1");
const planShort = (p) => esc(lastName(p.name).replace(/^\S\. /, ""));
function planWords(plan, m) {
  const a = m.comes && planShort(m.comes), until = plan.until(m), when = until ? `You have until ${byWhen(until)}.` : "", more = `Worth about ${m.gain.toFixed(1)} more points. `;
  if (m.kind === "gap") return { title: m.open === 1 ? "Fill your open spot" : `Fill your ${m.open} open spots`, note: `Nobody on your bench can play there.` };
  if (m.kind === "lock") { const x = plan.facts(m.comes), sure = lockLean(x.fp, rideValue(m.comes.proj, x.left, plan.scale), plan.scale) === "lock"; return { title: sure ? `Lock in ${a}'s ${(x.fp * x.k).toFixed(1)}` : `Lock or wait on ${a}'s ${(x.fp * x.k).toFixed(1)}`, note: `${sure ? "It's a score worth keeping." : "It's a close call."} ${when || "You have until their next game starts."}` }; }
  if (m.kind === "captain") return { title: `Make ${a} your captain`, note: more + when };
  if (m.kind === "add") return { title: `Pick up ${esc(m.comes.name)}`, note: more + when };
  return { title: m.sits ? `Start ${a} over ${planShort(m.sits)}` : `Start ${a}`, note: more + when };
}

async function planView(id, me) {
  const [league, teams] = await leagueFirst(id), today = easternDay();
  if (me !== run) return;
  const team = teams.find((t) => t.user_id === user?.id);
  if (!team || league.status !== "active" || !league.lock_in || today > lastDayOf(league)) { location.replace("#" + (team && league.status === "active" ? "squad/" : "league-") + id); return; }
  knowLeague(league, team);
  const plan = await loadPlan(league, teams, team);
  if (me !== run) return;
  const { ends, monday, days, spots, totals, held, now, standing, spot, over, plays, leaderOf, healthy, early, wk, roster, weekly, fresh, adds, back, room, fits, scale, facts, moves, until, seven, captain, before, then, most } = plan;
  const [colors, eases] = await Promise.all([
    teamColors([...roster, ...moves.map((m) => m.comes).filter(Boolean)]),
    q(sb.from("matchups").select("*").in("team", [...new Set(seven.flatMap(plays).map((g) => g.opponent))])),
  ]);
  if (me !== run) return;

  const s = season(league, teams, totals), foe = s.over ? null : s.pairs(s.w)?.find((m) => m.includes(team))?.slice(0, 2).find((x) => x && x !== team);
  const worthOf = (t) => spots.filter((x) => x.team_id === t.id && x.starting).reduce((n, x) => n + Number(x.est) * (x.player_id === leaderOf(t) ? 1.5 : 1), 0);
  const name = (p) => esc(lastName(p.name)), short = planShort;
  if (!recall(planSeen(id, monday))) { remember(planSeen(id, monday)); forgetShell(); } // so Home stops asking

  // Moves made from this page stay on it, checked off, for as long as they're still true.
  const key = `plan-done-${team.id}`, kept = (() => { try { const x = JSON.parse(recall(key)); return x?.week === monday ? x.done : []; } catch { return []; } })();
  const mine = (x) => roster.find((p) => p.id === x), done = kept.filter((d) => (d.kind === "lock" ? mine(d.id) && spot({ id: d.id }).locked : d.kind === "captain" ? mine(d.id)?.leads : d.kind === "add" ? mine(d.id) : mine(d.id)?.starting));
  const did = (m) => remember(key, JSON.stringify({ week: monday, done: [...done.filter((d) => d.kind !== m.kind || d.id !== m.comes.id), { kind: m.kind, id: m.comes.id, name: m.comes.name, gain: m.gain, fp: m.fp }] }));
  const DID = { lock: (n, d) => `${n}'s ${d.fp} is locked in`, start: (n) => `${n} is starting`, swap: (n) => `${n} is starting`, captain: (n) => `${n} is your captain`, add: (n) => `You picked up ${n}` };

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
  const five = roster.filter((p) => p.starting), ready = (m) => (m.kind === "captain" ? m.comes.starting : !["start", "swap"].includes(m.kind) || fits([...five.filter((p) => p !== m.sits), m.comes]));
  const many = moves.filter((m) => m.kind === "start").length > 1, [guards, bigs, any] = spotCounts(league);
  const lacks = [["G", guards, "forward or center", "f"], ["B", bigs, "guard", "g"]].find(([k, n]) => seven.filter((p) => spotKind(p.position) === k).length === n + any)?.slice(2) || ["player", "all"];
  const step = (m, i) => {
    const a = m.comes, b = m.sits, go = (text) => (ready(m) ? `<button type="button" class="${i ? "plain" : "cta"}" data-move="${i}">${text}</button>` : `<small>Make the moves above first.</small>`);
    const { title } = planWords(plan, m), when = until(m), last = when ? ` You have until ${byWhen(when)}.` : "";
    const x = m.kind === "lock" && facts(a), points = x && (x.fp * x.k).toFixed(1);
    const [body, button] = m.kind === "lock" ? [`<p>The odds of beating it are <b>${inTen(beatChance(a.proj, x.fp, x.left, scale)).toLowerCase()}</b>${x.togo > 1 ? `, with ${x.togo} games left` : ""}.${last || " Their next game isn't set yet. If their team plays again, you have until it starts."}</p>`, `${slideLock(points, `data-move="${i}"`, i ? "plain" : "cta")}<button type="button" class="plain" data-why="${i}">Why?</button>`]
      : m.kind === "gap" ? [`<p>Nobody on your bench can play there. ${adds && !back ? `Add a ${lacks[0]} to start all ${starterCount(league)}.` : "A trade could fix it."}</p>`, adds && !back ? `<a class="${i ? "pill" : "cta"}" href="#players/${id}" data-find="${lacks[1]}">Find a ${lacks[0]}</a>` : `<a class="${i ? "pill" : "cta"}" href="#trades/${id}">Trades</a>`]
      : m.kind === "swap" ? [`<p>${short(b)} is done with ${b.est.toFixed(1)}. ${short(a)} could take that spot, but you'd give up the score you have.${last}</p>${swap(who(b, "Final", true), who(a, tries(a)))}`, go(`Start ${short(a)}`)]
      : m.kind === "start" ? [`<p>${why(m)}${last}</p>${b ? swap(who(b, `${tries(b)}`, true), who(a, tries(a))) : ""}`, `${go(`Start ${short(a)}`)}${many && m === moves.find((y) => y.kind === "start") ? `<button type="button" class="plain" data-fill>Fill all my starters</button>` : ""}`]
      : m.kind === "captain" ? [`<p>Your captain scores 1.5 times the points.${last}</p>`, go("Make captain")]
      : [`<p>A free agent with ${tries(a)}${early ? "" : " left"} ${wk}. ${b ? `Then start ${short(a)} over ${short(b)}, ${!healthy(b) ? "who is hurt or inactive" : b.left_now < a.left_now ? `who has ${b.left_now || "none"}` : "who projects for less"}.` : `${short(a)} would fill your open spot.`}</p>${m.drop ? swap(who(m.drop, "Drop", true), who(a, "Pick up")) : ""}`, `${go(`Pick up ${short(a)}`)}<button type="button" class="plain" data-report>Scouting report</button>`];
    return `<section class="gp-step${i ? "" : " now"}"><i>${done.length + i + 1}</i><h2><span>${title}</span>${m.gain ? `<em>+${m.gain.toFixed(1)}</em>` : ""}</h2><div>${body}<div class="gp-do">${button}</div></div></section>`;
  };
  const checked = (d) => `<section class="gp-step done"><i>${icon("check")}</i><h2><span>${DID[d.kind](planShort(d), d)}</span>${d.kind === "add" || !d.gain ? "" : `<em>+${Number(d.gain).toFixed(1)}</em>`}</h2></section>`;
  const noAdd = moves.some((m) => m.kind === "add") ? "" : back ? [`${short(back)} is healthy again`, `Bring them back from injured reserve on <a href="#squad/${id}">My team</a> before you add anyone.`]
    : today >= ends ? ["No more pickups", "The season ends today."]
    : !adds ? [weekly ? "No pickups left" : `No pickups ${wk}`, `${weekly ? `You've used ${weekly === 1 ? "your 1 add" : `all ${weekly} adds`} ${wk}.` : fresh ? `This league has no adds ${wk}.` : "This league keeps the teams it drafted."}${fresh && nextMonday(monday) <= ends ? ` You get ${fresh}${weekly ? " more" : ""} ${early ? "the Monday after" : "on Monday"}.` : ""}`]
    : ["No pickup needed", most > 0.05 * scale ? `The best free agent would add about ${most.toFixed(1)} points ${wk}. Save your adds.` : `No free agent would beat your starters ${wk}. Save your adds.`];

  // One line for each starter: the score worth locking in after their next game, or where they stand now.
  const lockNote = (p) => {
    const x = spot(p), k = p === captain ? 1.5 : 1, fp = x?.fp == null ? null : (Number(x.fp) * k).toFixed(1), more = today >= BRACKETS && today < ends && new Date(day(today)).getUTCDay() !== 0 ? 1 : 0;
    if (x?.locked) return [fp, "Locked in"];
    if (x?.playing) return [fp ?? "Live", "Playing now"];
    const left = fp === null ? Math.max(p.left_now - 1, more) : p.left_now || more;
    if (fp !== null) return left ? [`${lockAt(rideValue(p.proj, left, scale), k, scale)}+`, `Has ${fp}`] : [fp, "Final"];
    return !p.left_now ? ["-", "No games"] : left ? [`${lockAt(rideValue(p.proj, left, scale), k, scale)}+`, ""] : ["1 game", "Whatever they score"];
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
  <div class="gp-cols"><div>${done.map(checked).join("")}${moves.map(step).join("")}${moves.length ? "" : `<section class="gp-step done"><i>${icon("check")}</i><h2><span>You're set for now</span></h2><div><p>${roster.some((p) => p.starting && spot(p).ready) ? "Your scores so far are worth waiting on." : "Your best starters and captain are in."}</p></div></section>`}
  ${noAdd ? `<p class="gp-none"><b>${noAdd[0]}</b>${noAdd[1]}</p>` : ""}</div>
  <div><h2 class="part">Who plays when</h2><p class="gp-say">How many of your starters play each day. Tap a day to see them.</p><div id="gp-week">${week()}</div>
  <h2 class="part">Lock-in numbers</h2><p class="gp-say">One game from each starter counts. If someone scores this much, lock it in. If it's lower, My team shows the odds of beating it.</p>
  <ul class="gp-list gp-nums">${list.map((p) => { const [n, note] = lockNote(p); return `<li>${who(p, `${[...new Set(ahead(p).map((g) => weekday(g.game_date)))].join(", ") || "No games"}${p === captain ? ` <em class="cap">Captain</em>` : ""}${roster.includes(p) ? "" : ". If you add them"}`)}<strong>${n}${note ? `<small>${note}</small>` : ""}</strong></li>`; }).join("")}</ul></div></div>
  <p class="plain-links"><a href="#squad/${id}">Back to My team</a></p>`;

  $("gp-week").onclick = (e) => { const b = e.target.closest("[data-on]"); if (!b) return; show = b.dataset.on; $("gp-week").innerHTML = week(); $("gp-week").querySelector("[aria-pressed=true]").focus({ preventScroll: true }); };
  const pickup = () => {
    const m = moves.find((x) => x.kind === "add"), stuck = new Set(roster.filter((p) => p.ir || spot(p).locked).map((p) => p.id));
    setEarly(league); browse.scale = scale;
    return [m, { league, teams, mine: roster.slice().sort((a, b) => (b === m.drop) - (a === m.drop) || a.proj - b.proj), myTeam: team, owner: new Map(held.map((x) => [Number(x.player_id), teams.find((t) => t.id === x.team_id)])), adding: true, left: adds, adds: weekly, fresh, waits: new Map(), stuck, room, colors,
      lost: (p) => pointsLost(standing, [p.id], () => p.name, (x) => (x === leaderOf(team) ? 1.5 : 1)), where: schoolSpot, done: () => { did(m); return render(); } }];
  };
  const app = $("app").querySelector(".gp-cols");
  const save = async (ask, m) => {
    app.querySelectorAll("[data-move],[data-fill]").forEach((x) => { x.disabled = true; });
    try { await q(ask()); if (m) did(m); forgetShell(); await render(); } catch (err) { await render(); say(err.message); }
  };
  app.onclick = (e) => {
    const seek = e.target.closest("[data-find]"); if (seek) return findPlayers(id, seek.dataset.find);
    if (e.target.closest("[data-fill]")) return save(() => sb.rpc("fill_seven", { p_league: id }));
    const y = e.target.closest("[data-why]"); if (y) { const { comes } = moves[y.dataset.why]; return oddsSheet(comes, facts(comes), colors, () => act(null, moves[y.dataset.why])); }
    if (e.target.closest("[data-report]")) { const [m, o] = pickup(); return scoutReport(m.comes, o).catch((err) => say(err.message)); }
    const b = e.target.closest("[data-move]"), m = b && moves[b.dataset.move]; if (!m) return;
    return act(e, m);
  };
  const act = (e, m) => {
    if (m.kind === "lock") return lockSheet(m.comes, facts(m.comes), (points) => save(() => sb.rpc("lock_score", { p_league: id, p_player: m.comes.id, p_game: spot(m.comes).game_id }), { ...m, fp: points }));
    if (m.kind === "swap") return askSure(`Bench ${lastName(m.sits.name)}?`, `<p>${esc(pointsLost(standing, [m.sits.id], () => m.sits.name, () => facts(m.sits).k))}</p>`, "Swap them", () => save(() => sb.rpc("swap_spot", { p_league: id, p_in: m.comes.id, p_out: m.sits.id, p_sure: true }), m), "Keep starting");
    if (m.kind === "add") { const [, o] = pickup(); return addSheet(m.comes, o, m.drop?.id); }
    return save(() => (m.kind === "start" ? sb.rpc("swap_spot", { p_league: id, p_in: m.comes.id, p_out: m.sits?.id ?? null, p_sure: false }) : sb.rpc("set_captain", { p_league: id, p_day: monday, p_player: m.comes.id })), m);
  };
  // On a touch screen, locking takes a swipe or a tap, and both ask first.
  app.addEventListener("slid", (e) => { const m = moves[e.target.dataset.move]; if (m) act(e, m); });
  refreshSoon(now);
}
