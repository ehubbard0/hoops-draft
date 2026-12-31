// Lock-In leagues: one game from each starter counts. A league's own spots and scoring are in rules.js. Uses the helpers in app.js, team.js, lineup.js and roster.js.
// The rules live in supabase/lock-in.sql.
// Conference tournaments: a team's next game isn't on the schedule until it wins this one, so there can always be one more.
const BRACKETS = "2027-03-01";

// A player's usual next game, and how far their games swing around it. From this season's box scores: big averages cool off a little.
// `scale` is for leagues with their own scoring: how big their points run next to the usual ones.
const usualGame = (proj, scale = 1) => Math.min(proj, 5.6 * scale + 0.75 * proj), gameSwing = (proj, scale = 1) => 2 * scale * Math.sqrt(Math.max(proj / scale, 1));
// What a spot is worth with this many games to come, if you lock at the right time. Mirrors ride_value in the database.
const rideValue = (proj, left, scale = 1) => (left > 0 ? Math.round((usualGame(proj, scale) + [0, 0.4, 0.63, 0.79][Math.min(left, 4) - 1] * gameSwing(proj, scale)) * 10) / 10 : 0);
// The chance that at least one of the games left beats this score.
const beatChance = (proj, fp, left, scale = 1) => 1 - bellBelow((fp - usualGame(proj, scale)) / gameSwing(proj, scale)) ** left;
// The share of a bell curve below z.
function bellBelow(z) {
  const t = 1 / (1 + 0.2316419 * Math.abs(z)), tail = 0.3989423 * Math.exp((-z * z) / 2) * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - tail : tail;
}
// Checked against real games, the odds are right to about one in ten, so that's how they're shown.
const inTen = (chance) => (chance < 0.05 ? "Under 1 in 10" : chance > 0.95 ? "Over 9 in 10" : `${Math.round(chance * 10)} in 10`);
// Lock, wait, or too close to say.
const lockLean = (fp, worth, scale = 1) => (fp >= worth + 2 * scale ? "lock" : fp <= worth - 2 * scale ? "wait" : "close");
// The score where that turns into "lock", rounded up. The game plan shows it before they play.
const lockAt = (worth, boost = 1, scale = 1) => Math.ceil((worth + 2 * scale) * boost - 1e-6);
const LEANS = { lock: "We'd lock it in", wait: "We'd wait", close: "Close call" };
const ball = `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9.4"/><path d="M2.6 12h18.8M12 2.6v18.8M5.4 5.4c3.6 3.6 3.6 9.6 0 13.2M18.6 5.4c-3.6 3.6-3.6 9.6 0 13.2"/></svg>`;
const tenBalls = (chance) => `<span class="balls" aria-hidden="true">${Array.from({ length: 10 }, (_, i) => (i < Math.round(chance * 10) ? ball.replace("<svg", `<svg class="on"`) : ball)).join("")}</span>`;

// Every other game this season as a dot, with a line at the score they have now.
function seasonDots(games, score) {
  const all = [...games, score], low = Math.min(...all), high = Math.max(...all), pad = Math.max(4, (high - low) * 0.1), from = low - pad, wide = high + pad - from, x = (v) => (100 * (v - from)) / wide, ends = [];
  const dots = games.slice().sort((a, b) => a - b).map((v) => {
    let row = ends.findIndex((e) => x(v) - e >= 5.6); if (row < 0) row = ends.length; ends[row] = x(v);
    return [v, row];
  }), step = Math.min(17, 70 / Math.max(1, ends.length - 1)), gap = [5, 10, 20, 50].find((n) => wide / n <= 7) || 100, marks = [];
  for (let n = Math.ceil((from + wide * 0.03) / gap) * gap; n < from + wide * 0.97; n += gap) marks.push(n);
  return `<div class="plot" aria-hidden="true"><span class="zone" style="left:${x(score).toFixed(1)}%"></span><span class="mark" style="left:${x(score).toFixed(1)}%"><b>${score.toFixed(1)}</b></span>${dots.map(([v, row]) => `<i class="${v > score ? "over" : ""}" style="left:${x(v).toFixed(1)}%;bottom:${(row * step + 6).toFixed(0)}px"></i>`).join("")}</div><div class="axis" aria-hidden="true">${marks.map((n) => `<span style="left:${x(n).toFixed(1)}%">${n}</span>`).join("")}</div>`;
}

// "today at 7:00 PM", "Friday at 7:00 PM"
function whenNext(at) {
  const d = new Date(at), key = (x) => x.toDateString(), time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return `${key(d) === key(new Date()) ? "today" : key(d) === key(new Date(Date.now() + DAY)) ? "tomorrow" : d.toLocaleDateString("en-US", { weekday: "long" })} at ${time}`;
}

// The same, but short: "Today 7:00 PM", "Fri 7:00 PM"
const soonAt = (at) => { const [d, t] = whenNext(at).split(" at "); return `${d === "today" ? "Today" : d === "tomorrow" ? "Tomorrow" : d.slice(0, 3)} ${t}`; };

// One team's side of a matchup. `standing` is spots_now for this team, and empty for weeks that aren't on now.
function lockColumn(league, team, list, standing, lines, leader, total, nowWeek) {
  const labels = labelsOf(league), spots = spotsOf(league), at = (id) => list.find((x) => x.id === id), boost = (id) => (id === leader ? 1.5 : 1);
  if (!nowWeek) {
    const crew = lines.filter((s) => s.counts && at(s.player_id)).map((s) => ({ ...at(s.player_id), captain: s.captain, points: Number(s.fp) * (s.captain ? 1.5 : 1), played: true,
      on: new Set([s.game_date]), spot: { fp: Number(s.fp), locked: true, playing: false, togo: 0 }, note: `${weekday(s.game_date)}${s.locked ? ", locked in" : ""}` }));
    return { team, total, crew, labels, five: seat(crew, spots), bench: [] };
  }
  const show = standing.filter((s) => at(s.player_id)).map((s) => {
    const x = at(s.player_id), fp = s.fp === null ? null : Number(s.fp);
    const note = s.locked ? "Locked in" : s.playing ? x.note || "Playing" : fp !== null ? (s.togo ? `So far, ${s.togo} to go` : "Final") : s.togo ? `Plays ${whenNext(s.next_at).split(" at ")[0]}` : "No games left";
    return { ...x, starting: s.starting, ir: s.ir, captain: x.id === leader, points: (fp || 0) * boost(x.id), played: fp !== null, note,
      on: new Set(lines.filter((l) => l.player_id === x.id && l.counts).map((l) => l.game_date)), spot: { fp, locked: s.locked, playing: s.playing, togo: s.togo } };
  });
  const crew = show.filter((x) => x.starting), locked = crew.filter((x) => x.spot.locked).length;
  return { team, total, crew, labels, five: seat(crew, spots), bench: show.filter((x) => !x.starting && !x.ir), used: locked, usedText: `${locked} of ${labels.length} locked in` };
}

// The lock button. On a touch screen it's a track to swipe across, left to right (see swipe.js). A tap still works everywhere.
const slideLock = (points, data, cls = "") => `<button type="button" class="slide ${cls}" ${data} aria-label="Lock in ${points}"><i aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m6 6 6 6-6 6M13 6l6 6-6 6"/></svg></i><span class="by-mouse">Lock in ${points}</span><span class="by-touch">Swipe to lock in ${points}</span></button>`;

// A sheet that asks before something that can't be taken back.
function askSure(title, text, yes, act, no = "Not yet", go = false) {
  const box = openSheet(title, `<h2>${esc(title)}</h2>${text}<div class="sheet-buttons"><button type="button" ${go ? `class="cta" ` : ""}data-yes>${yes}</button><button type="button" class="plain" data-no>${no}</button></div>`);
  box.addEventListener("click", (e) => { if (!e.target.closest("[data-yes],[data-no]")) return; box.close(); if (e.target.closest("[data-yes]")) act(); });
}
// Points that go away if these starters leave, in a sentence. `standing` is spots_now, `names` gives a player's name, and `boost` their captain bonus.
function pointsLost(standing, ids, names, boost = () => 1) {
  const gone = standing.filter((s) => ids.includes(Number(s.player_id)) && s.starting && !s.locked && (s.fp !== null || s.playing));
  return gone.map((s) => { const name = lastName(names(Number(s.player_id))); return s.fp === null ? `${name}'s game has started, and it won't count for you.` : `You'd lose ${name}'s ${(Number(s.fp) * boost(Number(s.player_id))).toFixed(1)} points this week.`; }).join(" ");
}
// Pick one player from a list. `note` adds a line under a name.
function askWho(title, text, list, colors, yes, act, note = () => "") {
  const box = openSheet(title, `<h2>${esc(title)}</h2><p>${text}</p><form id="who">${list.map((p) => `<label class="choice"><input type="radio" name="who" value="${Number(p.id)}" required>${badge(p, colors)}<span>${esc(p.name)}${hurtTag(p.id)}<small>${schoolSpot(p)}</small>${note(p) ? `<small>${esc(note(p))}</small>` : ""}</span><b>${Number(p.proj).toFixed(1)}</b></label>`).join("")}<div class="settle"><button>${yes}</button></div></form>`);
  $("who").onsubmit = (e) => { e.preventDefault(); const id = Number($("who").elements.who.value); box.close(); act(id); };
}

// My claims that are waiting, and what happened to the last few.
async function claimList(teamId) {
  const list = await q(sb.from("claims").select("*, add:players!claims_add_id_fkey(name), out:players!claims_drop_id_fkey(name)").eq("team_id", teamId).neq("status", "canceled").order("id", { ascending: false }).limit(12));
  const fresh = list.filter((c) => c.status === "pending" || Date.now() - new Date(c.closed_at) < 2 * DAY);
  const ends = fresh.some((c) => c.status === "pending") ? await q(sb.from("on_claims").select("*").in("player_id", fresh.map((c) => c.add_id))) : [];
  return fresh.map((c) => ({ ...c, until: ends.find((x) => x.league_id === c.league_id && x.player_id === c.add_id)?.until }));
}
const claimBox = (claims, full) => (!claims.length ? "" : `<section class="claims"><h2>Claims</h2><ul class="lines">${claims.map((c) => `<li><span><b>${esc(c.add.name)}</b><small>${c.status === "pending" ? `${c.until ? `Decided ${whenNext(c.until)}` : "Being decided now"}${c.out ? `. You'd drop ${esc(c.out.name)}` : full ? ". Your team is full now, so it won't go through unless you make room" : ""}` : c.status === "won" ? "You got them" : esc(c.note || "Went to another team")}</small></span>${c.status === "pending" ? `<button type="button" class="plain" data-unclaim="${Number(c.id)}">Cancel</button>` : ""}</li>`).join("")}</ul></section>`);
addEventListener("click", async (e) => {
  const b = e.target.closest?.("[data-unclaim]"); if (!b) return;
  b.disabled = true;
  try { await q(sb.rpc("cancel_claim", { p_claim: Number(b.dataset.unclaim) })); await render(); } catch (err) { b.disabled = false; say(err.message); }
});

// My team.
async function lockView(league, teams, team, today, me) {
  const id = league.id, first = league.starts_on > today ? league.starts_on : today, monday = mondayOf(first), days = weekDays(monday);
  const fetchNow = () => Promise.all([
    q(sb.rpc("spots_now", { p_league: id })),
    q(sb.from("captains").select("week, player_id").eq("team_id", team.id).lte("week", monday).order("week", { ascending: false }).limit(2)),
    q(sb.from("day_scores").select("*").eq("league_id", id).eq("team_id", team.id).eq("week", monday)),
    q(sb.from("team_week_scores").select("*").eq("league_id", id)),
  ]);
  const [state, now, claims] = await Promise.all([fetchNow(), loadToday(), claimList(team.id)]);
  let [standing, captains, scores, totals] = state;
  standing = standing.filter((s) => s.team_id === team.id);
  const ids = standing.map((s) => s.player_id);
  const all = await q(poolOf(league).in("id", ids).order("proj", { ascending: false }).order("id"));
  const [looks, games, colors, form, boxes] = await Promise.all([
    playerLooks(ids),
    q(sb.from("team_games").select("*").in("team", [...new Set(all.map((p) => p.team))]).gte("game_date", monday).lte("game_date", days.at(-1)).order("game_date").order("starts_at")),
    teamColors(all),
    seasonStats(ids),
    ids.length ? q(sb.from("game_stats").select("player_id, game_id, game_date, minutes, pts, reb, ast, stl, blk").in("player_id", ids).gte("game_date", monday).lte("game_date", days.at(-1)).order("game_date")) : [],
  ]);
  if (me !== run) return;

  const size = starterCount(league), scale = scaleOf(league), end = lastDayOf(league), fits = (list) => fitsSpots(list, league);
  const find = (x) => all.find((p) => p.id === x), spot = (p) => standing.find((s) => s.player_id === p.id), name = (p) => esc(lastName(p.name));
  const starters = () => all.filter((p) => spot(p).starting), reserves = () => all.filter((p) => spot(p).ir), irOpen = () => reserves().length < irSpots(league), roster = () => all.filter((p) => !spot(p).ir);
  const fp = (p) => (spot(p).fp === null ? null : Number(spot(p).fp)), leader = () => { const p = find(captainOn(captains, monday)); return p || null; };
  const boost = (p) => (p === leader() ? 1.5 : 1), one = (x) => Number(x).toFixed(1);
  const plays = (p) => games.filter((g) => g.team === p.team), over = (g) => tippedOff(g, today, now.get(g.team));
  const begun = (p) => plays(p).some(over), next = (p) => plays(p).find((g) => !over(g));
  const mayPlay = (p) => !spot(p).togo && today >= BRACKETS && today < end && new Date(day(today)).getUTCDay() !== 0;
  // Games still to come. In a conference tournament the next one may not be set yet, so it counts as one that might happen.
  const left = (p) => spot(p).togo || (mayPlay(p) ? 1 : 0), unset = (p) => !spot(p).togo && mayPlay(p);
  const wait = (p) => rideValue(Number(p.proj), left(p), scale), canLock = (p) => spot(p).ready && left(p) > 0;
  const chance = (p) => beatChance(Number(p.proj), fp(p), left(p), scale), lean = (p) => lockLean(fp(p), wait(p), scale);
  const canLead = (p) => !spot(p).ir && p !== leader() && !begun(p) && !(leader() && begun(leader()));
  const missed = (p) => { const x = form.find((f) => Number(f.id) === p.id); return x?.games ? x.missed : 0; };

  // Expected to add nothing more this week. The database's `est` follows the same rule (supabase/skip-hurt.sql).
  const sitsOut = (p) => isInactive(p.id) || hurtNow(p.id)?.status === "out";

  // The seven that Fill my starters would set. Mirrors manage_seven in the database.
  const bestSeven = () => {
    const stays = (p) => { const s = spot(p); return s.locked || (s.starting && (s.fp !== null || s.playing)); }, est = (p) => Number(spot(p).est);
    return roster().sort((a, b) => stays(b) - stays(a) || est(b) - est(a) || spot(b).starting - spot(a).starting || b.proj - a.proj || a.id - b.id).reduce((seven, p) => (fits([...seven, p]) ? [...seven, p] : seven), []);
  };
  const worth = (seven) => seven.reduce((n, p) => n + Number(spot(p).est) * boost(p), 0);
  const fresh = () => !starters().some((p) => begun(p) || spot(p).locked), weekPlan = () => planName(season(league, teams, totals));
  // The one thing worth doing next: lock a good score, then a better seven, then a captain.
  const nextStep = () => {
    const step = (title, text, button) => `<div class="next-step"><p><b>${title}</b><span>${text}</span></p><span class="actions">${button}</span></div>`;
    const keep = starters().filter((p) => canLock(p) && fp(p) >= wait(p)).sort((a, b) => ((spot(a).next_at || "9") < (spot(b).next_at || "9") ? -1 : 1))[0];
    if (keep) return `<div class="next-step odds-step"><p><b>Lock or wait on ${name(keep)}?</b><span>${one(fp(keep) * boost(keep))} points so far, and <b>${inTen(chance(keep)).toLowerCase()}</b> odds of beating it ${unset(keep) ? "if they play again this week" : `with ${count(left(keep), "game")} left`}. ${lean(keep) === "lock" ? `We'd lock in anything from ${lockAt(wait(keep), boost(keep), scale)} up` : `It's a close call: we'd lock in ${lockAt(wait(keep), boost(keep), scale)} or more`}. ${unset(keep) ? "Their next game isn't set yet. If their team plays again, you have until it starts." : `You have until ${whenNext(spot(keep).next_at)}.`}</span></p>${tenBalls(chance(keep))}<span class="actions">${slideLock(one(fp(keep) * boost(keep)), `data-lock="${Number(keep.id)}"`, "cta")}<button type="button" class="plain" data-odds="${Number(keep.id)}" aria-label="Why?">Why?</button></span></div>`;
    const best = bestSeven(), hurtOut = starters().filter((p) => !best.includes(p) && sitsOut(p)), gain = worth(best) - worth(starters()), comes = best.filter((p) => !spot(p).starting);
    const extra = (p) => (p && spot(p).starting ? Number(spot(p).est) / 2 : 0), lead = starters().filter(canLead).sort((a, b) => extra(b) - extra(a))[0], more = extra(lead) - extra(leader());
    // Before anyone has played, the week's plan covers all of it.
    if (fresh() && (gain >= scale || (lead && more >= 2 * scale))) return step(`Your ${weekPlan().toLowerCase()} is ready`, `${gain >= scale ? "Better starters" : ""}${gain >= scale && lead && more >= 2 * scale ? " and a" : lead && more >= 2 * scale ? "A" : ""}${lead && more >= 2 * scale ? (leader() ? " better captain" : " captain pick") : ""} could add about ${((gain >= scale ? gain : 0) + (lead && more >= 2 * scale ? more : 0)).toFixed(1)} points.`, `<a class="cta" href="#plan/${id}">See the plan</a>${gain >= scale ? `<button type="button" class="plain" id="fill">Fill my starters</button>` : ""}`);
    if (gain >= scale && comes.length) return step(`+${gain.toFixed(1)} projected points`, `Start ${comes.slice(0, 2).map(name).join(comes.length > 2 ? ", " : " and ")}${comes.length > 2 ? ` and ${comes.length - 2} more` : ""}.${hurtOut.length ? ` ${hurtOut.slice(0, 2).map(name).join(" and ")} ${hurtOut.length === 1 ? "is" : "are"} hurt or inactive.` : ""}`, `<button type="button" class="cta" id="fill">Fill my starters</button>`);
    // Spots nobody on the team can fill, like a third big when there are only two.
    const five = starters(), spare = roster().filter((p) => !spot(p).starting), room = size - five.length;
    if (room > 0 && !spare.some((p) => fits([...five, p]))) {
      const [guards, bigs, any] = spotCounts(league), full = ["G", "B"].find((k) => five.filter((p) => spotKind(p.position) === k).length === (k === "G" ? guards : bigs) + any), need = full === "G" ? ["forward or center", "f"] : full === "B" ? ["guard", "g"] : ["player", "all"];
      return step(`You have ${count(room, "open spot")}`, `Nobody on your bench can fill ${room === 1 ? "it" : "them"}. Add a ${need[0]} to start all ${size}.`, `<a class="cta" href="#players/${id}" data-find="${need[1]}">Find a ${need[0]}</a>`);
    }
    // A low score that's final, and someone healthy who could take that spot and likely beat it.
    const risky = five.filter((p) => !spot(p).locked && !spot(p).playing && fp(p) !== null && !spot(p).togo && !mayPlay(p)).flatMap((sits) => spare.filter((p) => spot(p).togo > 0 && !sitsOut(p) && fits([...five.filter((x) => x !== sits), p]))
      .map((comes) => ({ sits, comes, more: Number(spot(comes).est) * boost(comes) - fp(sits) * boost(sits) }))).sort((a, b) => b.more - a.more)[0];
    if (risky && risky.more >= 5 * scale) return step(`${name(risky.sits)} is done with ${one(fp(risky.sits) * boost(risky.sits))}`, `${name(risky.comes)} could take that spot, and projects for about ${risky.more.toFixed(1)} more. You'd give up the score you have.`, `<button type="button" class="cta" data-in="${Number(risky.comes.id)}" data-out-for="${Number(risky.sits.id)}">Swap them</button>`);
    if (lead && more >= 2 * scale) return step(leader() ? `${name(lead)} would make a better captain` : `Make ${name(lead)} your captain`, `About ${more.toFixed(1)} more points this week.`, `<button type="button" class="cta" data-lead="${Number(lead.id)}">Make captain</button>`);
    const going = starters().filter((p) => canLock(p)), soon = starters().map((p) => spot(p)).filter((s) => !s.locked && s.togo).sort((a, b) => (a.next_at < b.next_at ? -1 : 1))[0];
    return `<div class="next-step set"><p><b>You're set for now</b><span>${going.length ? "Your scores so far are worth waiting on." : "Nothing to fix."}${soon ? ` Your next game is ${whenNext(soon.next_at)}.` : starters().some((p) => !spot(p).locked && mayPlay(p)) ? " More games get added as teams win their conference tournament games." : " No more games count until Monday."}</span></p></div>`;
  };

  const status = (p) => {
    const s = spot(p), g = next(p), last = scores.find((x) => x.player_id === p.id && x.game_id === s.game_id), then = g ? `${soonAt(s.next_at || g.starts_at || g.game_date)} ${g.site === "away" ? "at" : "vs"} ${esc(g.opponent)}` : "";
    if (s.locked) return `Locked in${last ? ` from ${weekday(last.game_date, "long")}` : ""}`;
    if (s.playing) { const g = plays(p).filter(over).at(-1); return `${gameLine(g, today, now.get(p.team))}${s.starting ? "" : ". Doesn't count from the bench"}`; }
    if (s.starting && fp(p) !== null) return s.togo ? `Played ${last ? weekday(last.game_date) : ""}. Next: ${then}` : mayPlay(p) ? "Final. Counts unless they play again" : "Final. This score counts";
    if (!s.togo) return "No games left this week";
    return `${then}${s.togo > 1 ? `, then ${s.togo - 1} more` : ""}`;
  };
  // Under a starter with a finished game: the odds of beating it, whether we'd lock it, and the lock button.
  const under = (p) => {
    if (!canLock(p)) return isInactive(p.id) && !spot(p).locked ? `<p class="lock-line"><span class="hot">Missed the last ${Math.max(2, missed(p))} games</span>${!irOpen() ? "" : `<button type="button" class="plain" data-ir="${Number(p.id)}">Move to IR</button>`}</p>` : "";
    return `<div class="lock-line can-lock"><button type="button" class="odds-line" data-odds="${Number(p.id)}"><span><b>${inTen(chance(p))}</b> to beat ${one(fp(p) * boost(p))}<em class="is-${lean(p)}">${LEANS[lean(p)]}</em></span><small>${unset(p) ? "Next game isn't set yet." : `${count(left(p), "game")} left, ${whenNext(spot(p).next_at)}.`} <b>See why &rsaquo;</b></small></button>${slideLock(one(fp(p) * boost(p)), `data-lock="${Number(p.id)}"`, "plain")}</div>`;
  };

  // The game behind a player's score, or their latest one this week. Before they play, their season.
  const stats = (p) => {
    const mine = boxes.filter((x) => x.player_id === p.id), g = (fp(p) !== null && mine.find((x) => x.game_id === spot(p).game_id)) || mine.at(-1), live = !!g && !spot(p).locked && g.game_date === today && now.get(p.team)?.period > 0;
    return statRow({ game: g, live, when: live ? "Live" : g?.game_date === today ? "Today" : g ? weekday(g.game_date) : "", avg: form.find((x) => Number(x.id) === p.id) });
  };

  const top = () => {
    const told = $("plan").querySelector(".starts")?.open, five = starters(), safe = five.filter((p) => spot(p).locked).length, has = five.filter((p) => !spot(p).locked && fp(p) !== null).length, left = five.filter((p) => fp(p) === null && (spot(p).togo || spot(p).playing)).length;
    const plan = season(league, teams, totals), foe = plan.over ? null : plan.pairs(plan.w)?.find((m) => m.includes(team))?.slice(0, 2).find((x) => x && x !== team);
    $("score").innerHTML = league.starts_on > today ? `Your first week starts ${shortDate(day(league.starts_on))}.` : foe ? `<a class="team-game" href="#league-${id}"><b>${plan.pts(team, plan.w).toFixed(1)}</b> to ${plan.pts(foe, plan.w).toFixed(1)} vs ${esc(foe.name)}</a>` : "No opponent this week.";
    const todo = nextStep();
    $("plan").innerHTML = `${todo}
    <details class="starts"${told ? " open" : ""}><summary><span class="pips" aria-hidden="true">${Array.from({ length: size }, (_, i) => `<i class="${i < safe ? "used" : i < safe + has ? "set" : ""}"></i>`).join("")}</span><span><b>${safe} of ${size}</b> locked in${has ? `, ${has} with a score` : ""}${left ? `, ${left} yet to play` : ""}</span><i class="why-mark" aria-label="How does locking work?">?</i></summary>
    <p>One game from each starter counts this week. After a game, lock the score in to keep it, or wait for their next game. Once that game tips off, the old score is gone. If you never lock, their last game counts. Benching someone who played gives up their score.</p></details>${todo.includes("#plan/") ? "" : `<p class="plan-line"><a class="pill" href="#plan/${id}">${weekPlan()}</a></p>`}`;
  };
  $("app").innerHTML = `<div class="squad-head">${teamLogo(team, true)}<div><h1 class="small">${esc(team.name)}</h1><p id="score"></p></div></div>
  ${teamLinks(team, id)}
  ${firstTip("lock", "One game from each of your starters counts. When someone has a big night, check the odds of beating it, and lock it in before they play again.")}<div id="plan"></div><div id="five"></div><div id="ir"></div>${claimBox(claims, roster().length >= league.roster_size)}${liveStamp(now)}`;

  let paint = () => {}, queue = Promise.resolve(), waiting = 0;
  const paintIr = () => {
    const list = reserves();
    if (!irSpots(league)) return;
    $("ir").innerHTML = `<h2 class="part">Injured reserve</h2>${list.length ? `<ul class="spots">${list.map((p) => `<li class="with-pos"><span class="pos shut">IR</span><button type="button" class="spot-row" data-who="${Number(p.id)}">${badge(p, colors)}<span><b>${esc(p.name)}</b>${hurtTag(p.id)}${fromLine(p)}<small>${missed(p) ? `Missed the last ${count(missed(p), "game")}` : "Playing again. Bring them back before you add anyone"}</small></span><strong>${one(p.proj)}<small>proj</small></strong></button>${stats(p)}<p class="lock-line"><button type="button" class="plain" data-back="${Number(p.id)}">Bring back</button><button type="button" class="plain" data-cut="${Number(p.id)}">Drop</button></p></li>`).join("")}</ul>` : ""}${irOpen() ? `<p class="dim">${list.length ? "One more spot is open." : "Empty."} Someone who missed their team's last two games can go here, and you can add another player in their place.</p>` : ""}`;
  };
  const draw = (note) => { if (me !== run) return; top(); paintIr(); paint(note); };
  // Changes go one at a time, in the order they were tapped. The page then shows what's really saved.
  const send = (change, done = "Saved.") => {
    waiting++; draw("Saving...");
    queue = queue.then(change).then(async () => {
      if (--waiting) return;
      const fresh = await fetchNow(); if (waiting) return;
      [standing, captains, scores, totals] = fresh; standing = standing.filter((s) => s.team_id === team.id && find(s.player_id)); draw(done);
    }).catch(async (err) => { waiting = 0; if (me === run) { await render(); say(err.message); } });
    return queue;
  };
  const swap = (comes, sits) => {
    // Only say we're sure if we asked. If their game began after this page loaded, the database stops it and the page catches up.
    const act = (sure) => {
      if (sits) Object.assign(spot(sits), { starting: false, fp: null, ready: false });
      if (comes) Object.assign(spot(comes), { starting: true, fp: null });
      send(() => q(sb.rpc("swap_spot", { p_league: id, p_in: comes?.id ?? null, p_out: sits?.id ?? null, p_sure: sure })));
    };
    if (!sits || (fp(sits) === null && !spot(sits).playing)) return act(false);
    const sunday = new Date(day(today)).getUTCDay() === 0;
    askSure(`Bench ${lastName(sits.name)}?`, `<p>${fp(sits) === null ? "Their game has started, and it won't count if you bench them." : `You'd lose their <b>${one(fp(sits) * boost(sits))}</b> points this week.`}</p>${sunday ? "<p>Want to keep the points? Wait until Monday to swap.</p>" : canLock(sits) ? "<p>Want to keep the points? Lock them in instead.</p>" : ""}`, "Bench them", () => act(true), "Keep starting");
    draw();
  };
  const lock = (p) => {
    const s = spot(p), more = s.togo;
    askSure(`Lock in ${lastName(p.name)}'s ${one(fp(p) * boost(p))}?`, `<p>This can't be undone. ${name(p)} stays in your starters until Monday, and ${!more ? "any more games this week" : more === 1 ? "their next game" : `their next ${more} games`} won't count.</p><p class="dim">${LEANS[lean(p)]}. The odds of beating it are ${inTen(chance(p)).toLowerCase()}. ${more ? `You have until ${whenNext(s.next_at)}.` : "If their team plays again, you have until that game starts."}</p>`, "Lock it in", () => {
      buzz();
      const game = s.game_id;
      Object.assign(s, { locked: true, ready: false });
      send(() => q(sb.rpc("lock_score", { p_league: id, p_player: p.id, p_game: game })), `Locked in. ${name(p)}'s ${one(fp(p) * boost(p))} is safe.`);
    }, "Not yet", true);
  };
  // Lock or wait: the odds, every game behind them, and what we'd do.
  const odds = async (p) => {
    const s = spot(p), k = boost(p), score = fp(p) * k, usual = Math.round(usualGame(Number(p.proj), scale) * k), g = next(p), many = s.togo > 1;
    const why = { lock: `${one(score)} is more than we'd expect if you wait.`, wait: `Waiting usually ends up better than ${one(score)}.`, close: "It could go either way, so go with your gut." }[lean(p)];
    const box = openSheet("Lock or wait?", `<div class="odds-head">${badge(p, colors, true)}<div><h2>Lock or wait?</h2><p>${esc(p.name)} has <b>${one(score)}</b>${k > 1 ? " as captain" : ""}</p></div></div>
    <p class="odds-big"><strong>${inTen(chance(p))}</strong><span>to beat ${one(score)} ${unset(p) ? "if they play again this week" : `with ${count(left(p), "game")} left`}</span></p>
    <figure class="season-games"><figcaption>Their other games this season${k > 1 ? ", with the captain bonus" : ""}</figcaption><div id="dots" class="plot"></div></figure>
    <p class="odds-lean"><b>${LEANS[lean(p)]}.</b> ${why}</p>
    <p class="dim">${unset(p) ? "Their next game isn't set yet" : `Next: ${soonAt(s.next_at)}`}${g && !unset(p) ? ` ${g.site === "away" ? "at" : "vs"} ${esc(g.opponent)}` : ""}. If you wait and they play${unset(p) ? " again" : ""}, ${one(score)} is gone${many ? ". You can still lock in a later game" : " and the new score counts, good or bad"}.</p>
    <div class="sheet-buttons"><button type="button" class="cta" data-keep>Lock in ${one(score)}</button><button type="button" class="plain" data-wait>Wait</button></div>`);
    box.addEventListener("click", (e) => { const b = e.target.closest("[data-keep],[data-wait]"); if (!b) return; box.close(); if ("keep" in b.dataset && canLock(p)) lock(p); });
    const past = await q(sb.from("game_stats").select(`game_id, ${LINE}`).eq("player_id", p.id).neq("game_id", s.game_id)).catch(() => null), spotFor = box.querySelector("#dots");
    if (!box.isConnected) return;
    const list = (past || []).map((x) => pointsIn(league, x) * k), over = list.filter((x) => x > score).length;
    spotFor.outerHTML = list.length ? `${seasonDots(list, score)}<p>${over ? `They've beaten ${one(score)} in <b>${over} of ${count(list.length, "other game")}</b>.` : `They haven't beaten ${one(score)} in <b>${count(list.length, "other game")}</b>.`} Their usual game is about ${usual}.</p>` : `<p>${past ? "This is their first game this season." : "Their other games didn't load."} Their usual game is about ${usual}.</p>`;
  };
  const lead = (p) => { const i = captains.findIndex((x) => x.week === monday); if (i < 0) captains.push({ week: monday, player_id: p.id }); else captains[i].player_id = p.id; send(() => q(sb.rpc("set_captain", { p_league: id, p_day: monday, p_player: p.id }))); };
  const leaving = (p) => pointsLost(standing, [p.id], () => p.name, () => boost(p));
  const redo = async (change) => { try { await q(change); await render(); } catch (err) { say(err.message); } };
  const details = (p) => {
    const s = spot(p), box = memberSheet(p, { colors, tiles: playerTiles(p), look: looks.get(p.id), games: plays(p), notes: s.locked ? `<p class="dim">Locked in until Monday, so they can't be benched, dropped or traded.</p>` : "",
      buttons: s.locked || s.ir ? "" : `${rosterButtons(id)}${isInactive(p.id) && irOpen() ? `<button type="button" class="plain" data-ir="${Number(p.id)}">Move to IR</button>` : ""}` });
    box.addEventListener("click", tap);
  };
  function tap(e) {
    const seek = e.target.closest("[data-find]"); if (seek) { Object.assign(browse, { league: id, text: "", pos: seek.dataset.find, sort: "proj", down: true, only: "all", free: true, limit: 30 }); return; }
    const b = e.target.closest("button"); if (!b) return;
    const who = (k) => find(Number(b.dataset[k]));
    if (b.dataset.odds) return odds(who("odds"));
    if (b.dataset.lock) return lock(who("lock"));
    if (b.dataset.in) return swap(who("in"), who("outFor"));
    if (b.dataset.lead) return lead(who("lead"));
    if (b.id === "fill") return send(() => q(sb.rpc("fill_seven", { p_league: id })));
    if (b.dataset.who) return details(who("who"));
    if (b.dataset.ir) {
      const p = who("ir"), go = () => redo(sb.rpc("move_ir", { p_league: id, p_player: p.id, p_on: true }));
      const lost = leaving(p);
      return lost ? askSure(`Move ${lastName(p.name)} to IR?`, `<p>${esc(lost)}</p>`, "Move to IR", go) : go();
    }
    if (b.dataset.back) {
      const p = who("back"), back = (drop) => redo(sb.rpc("move_ir", { p_league: id, p_player: p.id, p_on: false, p_drop: drop }));
      return roster().length < league.roster_size ? back(null) : askWho(`Bring back ${lastName(p.name)}`, "Your team is full. Who are you dropping?", roster().filter((x) => !spot(x).locked), colors, "Bring back and drop", back, leaving);
    }
    if (b.dataset.cut) { const p = who("cut"); return askSure(`Drop ${lastName(p.name)}?`, "<p>They leave your team, and other teams can claim them.</p>", "Drop them", () => redo(sb.rpc("add_drop", { p_league: id, p_add: null, p_drop: p.id })), "Keep them"); }
  }
  paint = rosterList($("five"), {
    colors, spots: spotsOf(league), labels: labelsOf(league), ok: fits, under, details, captain: leader, look: (p) => looks.get(p.id), stats,
    players: () => roster().sort((a, b) => !!spot(b).togo - !!spot(a).togo), five: starters, locked: (p) => spot(p).locked,
    finder: `<a class="btn" href="#players/${id}">Find players</a>`,
    tip: () => "Tap a position to swap, or a player for more.",
    idle: (p) => !spot(p).togo && !spot(p).playing && fp(p) === null, status,
    value: (p) => (fp(p) !== null ? [one(fp(p) * boost(p)), spot(p).togo || spot(p).playing ? "so far" : "final"] : spot(p).togo || spot(p).playing ? [one(p.proj * boost(p)), "proj"] : ["-", ""]),
    swap, sit: (p) => swap(null, p), canCaptain: canLead, setCaptain: lead,
  });
  for (const x of ["plan", "five", "ir"]) {
    $(x).addEventListener("click", tap);
    $(x).addEventListener("slid", (e) => { const p = find(Number(e.target.dataset.lock)); if (p && canLock(p)) lock(p); });
  }
  draw();
  refreshSoon(now);
}
