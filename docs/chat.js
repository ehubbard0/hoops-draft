// League chat and the Monday recap. The database decides who can read and write; see supabase/chat.sql.
const chatBox = { stamp: "", timer: null };
const chatDay = (at) => new Date(at).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
const chatTime = (at) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

async function chatView(id, me) {
  const [league, teams] = await Promise.all([
    q(sb.from("leagues").select("*").eq("id", id).single()),
    q(sb.from("teams").select("*").eq("league_id", id).order("slot")),
  ]);
  if (me !== run) return;
  const myTeam = teams.find((t) => t.user_id === user.id);
  knowLeague(league, myTeam);
  if (!myTeam) { $("app").innerHTML = `<h1 class="small">Chat</h1><section><p>Only people in this league can see its chat.</p><a class="cta" href="#league-${id}">Back to the league</a></section>`; return; }
  chatBox.stamp = "";
  let now = await q(sb.rpc("chat", { p_league: id }));
  if (me !== run) return;
  const chips = (lines) => `<div class="lines">${lines.map((x) => `<button type="button" class="chip" data-line="${esc(x)}">${esc(x)}</button>`).join("")}</div>`;
  const ready = now.strangers || now.muted; // only ready-made lines
  $("app").innerHTML = `<div class="chat"><h1 class="small">Chat</h1>${league.status === "active" ? "" : `<p><a href="#league-${id}">&larr; Back to the league</a></p>`}
  <p class="dim">${now.strangers ? "Anyone can join this league, so chat uses ready-made lines." : now.muted ? "You can only use ready-made lines, because of earlier reports." : "Only this league can see it."} Tap a message to report or delete it.</p>
  <div id="hiding"></div><ol id="talk" aria-live="polite" aria-label="Messages"></ol>
  <div class="say">${ready ? chips(now.lines) : `<div id="starters"></div><form id="write"><input name="text" maxlength="300" placeholder="Message" aria-label="Message" autocomplete="off" enterkeyhint="send"><button>Send</button></form>`}<p class="note bad" role="alert" hidden></p></div></div>`;
  const list = $("talk"), note = document.querySelector(".say .note"), byId = new Map(teams.map((t) => [t.id, t]));
  const fail = (err) => { note.textContent = err.message; note.hidden = false; };
  const atEnd = () => innerHeight + scrollY > document.documentElement.scrollHeight - 160;

  const paint = (first) => {
    const stay = !first && !atEnd();
    let last = null;
    list.innerHTML = now.messages.map((m) => {
      const day = chatDay(m.at), t = byId.get(m.team), fresh = !last || chatDay(last.at) !== day;
      const joined = !fresh && !last.kind && last.week == null && m.week == null && last.team === m.team && last.mine === m.mine && Date.parse(m.at) - Date.parse(last.at) < 3e5;
      last = m;
      const line = fresh ? `<li class="when">${day}</li>` : "";
      if (m.week != null) return `${line}<li><a class="recap-card" href="#recap/${id}/${Number(m.week)}"><b>${esc(m.body)}</b><small>See who won and who starred</small></a></li>`;
      if (m.kind === "rules") { const [head, ...rest] = m.body.split("\n"); return `${line}<li><div class="sys"><b>${esc(head)}</b>${rest.map((x) => `<p>${esc(x)}</p>`).join("")}<small>${chatTime(m.at)}</small></div></li>`; }
      const who = m.mine ? "You" : t ? esc(t.name) : "Someone who left";
      return `${line}<li class="${m.mine ? "me" : ""}${joined ? " joined" : ""}">${m.mine ? "" : `<i class="who">${joined || !t ? "" : teamLogo(t)}</i>`}<div>${joined ? "" : `<small>${m.mine ? "" : `${who} &middot; `}${chatTime(m.at)}</small>`}<button type="button" class="bubble" data-id="${Number(m.id)}" aria-label="${who}: ${esc(m.body)}">${esc(m.body)}</button></div></li>`;
    }).join("") || `<li class="when">No messages yet. Say hello.</li>`;
    $("hiding").innerHTML = now.hiding ? `<p class="dim">You're hiding ${now.hiding === 1 ? "1 person" : `${now.hiding} people`} here. <button type="button" class="link" id="unhide">Show them again</button></p>` : "";
    if ($("starters")) $("starters").innerHTML = now.messages.some((m) => m.week == null && !m.kind) ? "" : chips(now.lines.slice(0, 4));
    if (!stay) scrollTo(0, document.documentElement.scrollHeight);
  };
  const load = async (first) => {
    const next = await q(sb.rpc("chat", { p_league: id, p_have: chatBox.stamp || null }));
    if (me !== run) return;
    if (!next.same) { now = next; paint(first); }
    chatBox.stamp = next.stamp;
  };
  const watch = () => {
    clearTimeout(chatBox.timer);
    chatBox.timer = setTimeout(async () => {
      if (me !== run) return;
      if (!document.hidden) await load().catch(() => {});
      watch();
    }, 5000);
  };
  chatBox.stamp = now.stamp;
  paint(true);
  shell.unread.delete(id);
  paintShell(location.hash.slice(1));
  watch();

  const send = async (text, button) => {
    if (button.disabled) return;
    button.disabled = true; note.hidden = true;
    try { await q(sb.rpc("send_message", { p_league: id, p_body: text })); if ($("write")) $("write").reset(); await load(true); }
    catch (err) { fail(err); }
    button.disabled = false;
  };
  if ($("write")) $("write").onsubmit = (e) => { e.preventDefault(); const text = e.target.text.value.trim(); if (text) send(text, e.target.querySelector("button")); };
  document.querySelector(".chat").addEventListener("click", async (e) => {
    const line = e.target.closest("[data-line]"), bubble = e.target.closest(".bubble");
    if (line) send(line.dataset.line, line);
    else if (e.target.id === "unhide") { try { await q(sb.rpc("unhide_people", { p_league: id })); await load(); } catch (err) { fail(err); } }
    else if (bubble) messageSheet(now.messages.find((m) => m.id === Number(bubble.dataset.id)), byId, now.boss, load);
  });
}

// What you can do with one message.
function messageSheet(m, byId, boss, load) {
  if (!m) return;
  const name = m.mine ? "You" : esc(byId.get(m.team)?.name || "Someone who left");
  const box = openSheet("Message", `<h2>${name}</h2><blockquote>${esc(m.body)}</blockquote><div class="ctas">
    ${m.mine ? "" : `<button type="button" data-do="report">Report</button><button type="button" class="plain" data-do="hide">Hide ${name}'s messages</button>`}
    ${m.mine || boss ? `<button type="button" class="${m.mine ? "" : "plain"}" data-do="delete">Delete${m.mine ? "" : " for everyone"}</button>` : ""}</div>
    ${m.mine ? "" : `<p class="dim">They won't be told if you report or hide them.</p>`}<p class="note bad" role="alert" hidden></p>`);
  const note = box.querySelector(".note"), act = { report: ["report_message", { p_id: m.id }], hide: ["hide_person", { p_message: m.id }], delete: ["delete_message", { p_id: m.id }] };
  box.querySelectorAll("[data-do]").forEach((b) => (b.onclick = async () => {
    b.disabled = true; note.hidden = true;
    try {
      await q(sb.rpc(...act[b.dataset.do]));
      if (b.dataset.do === "report") { b.outerHTML = `<p role="status"><b>Thanks, we got it.</b> We'll take a look.</p>`; return; }
      box.close(); await load();
    } catch (err) { b.disabled = false; note.textContent = err.message; note.hidden = false; }
  }));
}

// Reported messages, on the admin's Reports page.
async function chatReports(redo) {
  const list = await q(sb.rpc("open_chat_reports"));
  const box = document.createElement("div");
  box.innerHTML = list.map((r) => `<section class="case" data-id="${Number(r.id)}"><h2>Message from ${esc(r.team || "someone who left")}</h2>
    <p class="dim">In ${esc(r.league)}. ${r.people === 1 ? "1 person" : `${Number(r.people)} people`} reported it, first on ${new Date(r.since).toLocaleDateString("en-US", { month: "short", day: "numeric" })}.</p>
    <blockquote>${esc(r.said)}</blockquote>${r.hidden ? "<p>Hidden for now, because three people reported it.</p>" : ""}${r.removed_before ? `<p>${count(r.removed_before, "earlier report")} about this person ${r.removed_before === 1 ? "was" : "were"} upheld.</p>` : ""}
    <div class="ctas"><button type="button" data-do="keep" class="plain">Message is fine</button><button type="button" data-do="remove">Delete it</button>${r.is_muted ? "" : `<button type="button" data-do="mute" class="stop">Delete it and limit them to ready-made lines</button>`}</div></section>`).join("");
  box.querySelectorAll("[data-do]").forEach((b) => (b.onclick = async () => {
    const all = b.closest(".ctas").querySelectorAll("button");
    all.forEach((x) => (x.disabled = true));
    try { await q(sb.rpc("settle_chat_report", { p_id: Number(b.closest(".case").dataset.id), p_action: b.dataset.do })); redo(); }
    catch (err) { all.forEach((x) => (x.disabled = false)); say(err.message); }
  }));
  return { box, n: list.length };
}

// The recap: one finished week, in plain words. Worked out from the scores each time, so corrections show up.
async function recapView(id, k, me) {
  const [league, teams] = await Promise.all([
    q(sb.from("leagues").select("*").eq("id", id).single()),
    q(sb.from("teams").select("*").eq("league_id", id).order("slot")),
  ]);
  const myTeam = teams.find((t) => t.user_id === user?.id);
  if (me !== run) return;
  knowLeague(league, myTeam);
  if (league.status !== "active" || league.mode !== "season") { location.hash = "league-" + id; return; }
  const totals = await q(sb.from("team_week_scores").select("*").eq("league_id", id)), plan = season(league, teams, totals), newest = Math.min(plan.w, plan.total) - 1;
  if (me !== run) return;
  if (newest < 0) { $("app").innerHTML = `<h1 class="small">Recap</h1><section><p>The first recap comes out the Monday after your first week.</p><a class="cta" href="#league-${id}">See this week</a></section>`; return; }
  k = Number.isInteger(k) ? Math.min(Math.max(k, 0), newest) : newest;
  const start = plan.first + k * WEEK, monday = isoDay(start), pairs = (plan.pairs(k) || []).map(([a, b, label]) => ({ a, b, label })).filter((m) => m.a && m.b);
  const lines = league.lineup ? await q(sb.from("day_scores").select("team_id, player_id, game_date, fp, started, captain, counts, locked").eq("league_id", id).eq("week", monday))
    : (await q(sb.from("player_week_scores").select("*").eq("league_id", id).eq("week", monday))).map((x) => ({ team_id: x.team_id, player_id: x.player_id, fp: x.points, started: true, counts: true, games: x.games }));
  const ids = [...new Set(lines.map((x) => x.player_id))];
  const people = new Map((ids.length ? await q(sb.from("players").select("id, name, team, position, jersey").in("id", ids)) : []).map((p) => [p.id, p])), colors = await teamColors([...people.values()]);
  if (me !== run) return;

  const team = (x) => teams.find((t) => t.id === x), name = (t) => (t === myTeam ? "You" : esc(t.name)), pts = (t) => plan.pts(t, k);
  const player = (x) => `<a href="#player-${Number(x.player_id)}">${esc(people.get(x.player_id)?.name)}</a>`;
  // Each player's week for the team he played on.
  const weeks = new Map();
  for (const x of lines.filter((x) => x.counts)) {
    const key = `${x.team_id}-${x.player_id}`, w = weeks.get(key) || { team_id: x.team_id, player_id: x.player_id, fp: 0, games: 0, captain: x.captain };
    w.fp += Number(x.fp); w.games += x.games || 1; weeks.set(key, w);
  }
  const best = [...weeks.values()].sort((a, b) => b.fp - a.fp), mine = pairs.find((m) => m.a === myTeam || m.b === myTeam);
  const top = (t) => best.find((x) => x.team_id === t.id);

  let head;
  if (mine) {
    const foe = mine.a === myTeam ? mine.b : mine.a, gap = pts(myTeam) - pts(foe), star = top(myTeam);
    head = `<h2>${gap > 0 ? "You beat" : gap < 0 ? "You lost to" : "You tied"} ${esc(foe.name)}</h2><p class="score">${pts(myTeam).toFixed(1)} to ${pts(foe).toFixed(1)}</p>${star ? `<p>${player(star)} led your team with ${star.fp.toFixed(1)} points.</p>` : `<p>Nobody on your team played.</p>`}`;
  } else {
    const t = teams.slice().sort((a, b) => pts(b) - pts(a))[0];
    head = `<h2>${esc(t.name)} had the best week</h2><p class="score">${pts(t).toFixed(1)}</p>${top(t) ? `<p>${player(top(t))} led the way with ${top(t).fp.toFixed(1)} points.</p>` : ""}`;
  }
  const facts = [], gaps = pairs.map((m) => { const [w, l] = pts(m.a) >= pts(m.b) ? [m.a, m.b] : [m.b, m.a]; return { w, l, gap: pts(w) - pts(l) }; }).sort((a, b) => a.gap - b.gap);
  const than = (t) => (t === myTeam ? "you" : esc(t.name));
  if (gaps.length > 1) {
    facts.push(["Closest game", `${name(gaps[0].w)} beat ${than(gaps[0].l)} by ${gaps[0].gap.toFixed(1)}.`]);
    facts.push(["Biggest win", `${name(gaps.at(-1).w)} beat ${than(gaps.at(-1).l)} by ${gaps.at(-1).gap.toFixed(1)}.`]);
  }
  const captain = best.filter((x) => x.captain)[0], sat = lines.filter((x) => !x.started).sort((a, b) => b.fp - a.fp)[0];
  if (captain) facts.push(["Best captain", `${name(team(captain.team_id))} picked ${player(captain)}, whose ${captain.fp.toFixed(1)} points became ${(captain.fp * 1.5).toFixed(1)}.`]);
  if (league.lock_in) {
    const saved = lines.filter((x) => x.locked).map((x) => ({ ...x, over: Number(x.fp) - Number(lines.filter((y) => y.team_id === x.team_id && y.player_id === x.player_id && y.started && y.game_date > x.game_date).sort((a, b) => (a.game_date < b.game_date ? 1 : -1))[0]?.fp ?? x.fp) })).sort((a, b) => b.over - a.over)[0];
    const gone = lines.filter((x) => x.started && !x.counts).map((x) => ({ ...x, over: Number(x.fp) - (weeks.get(`${x.team_id}-${x.player_id}`)?.fp || 0) })).sort((a, b) => b.over - a.over)[0];
    if (saved && saved.over >= 5) facts.push(["Best lock", `${name(team(saved.team_id))} locked in ${player(saved)} at ${Number(saved.fp).toFixed(1)}, which beat their last game by ${saved.over.toFixed(1)}.`]);
    if (gone && gone.over >= 5) facts.push(["The one that got away", `${name(team(gone.team_id))} let ${player(gone)}'s ${Number(gone.fp).toFixed(1)} go, ${gone.over < Number(gone.fp) ? `and got ${(Number(gone.fp) - gone.over).toFixed(1)} from them instead` : "then benched them"}.`]);
  }
  if (sat && sat.fp >= 15) facts.push(["Left on the bench", `${name(team(sat.team_id))} sat ${player(sat)} for a ${Number(sat.fp).toFixed(1)}-point game.`]);

  // Records as they stood when this week ended.
  const rec = new Map(teams.map((t) => [t.id, [0, 0, 0]])), soFar = (t) => Array.from({ length: Math.min(k + 1, plan.regular) }, (_, i) => plan.pts(t, i)).reduce((n, x) => n + x, 0);
  for (let i = 0; i <= Math.min(k, plan.regular - 1); i++) for (const [a, b] of plan.pairs(i)) {
    if (!a || !b) continue;
    const d = plan.pts(a, i) - plan.pts(b, i);
    rec.get(a.id)[d > 0 ? 0 : d < 0 ? 1 : 2]++; rec.get(b.id)[d < 0 ? 0 : d > 0 ? 1 : 2]++;
  }
  const order = teams.slice().sort((a, b) => rec.get(b.id)[0] - rec.get(a.id)[0] || rec.get(b.id)[2] - rec.get(a.id)[2] || soFar(b) - soFar(a));
  const record = (t) => { const [w, l, d] = rec.get(t.id); return `${w}-${l}${d ? `-${d}` : ""}`; }, place = order.indexOf(myTeam) + 1, cut = plan.rounds === 2 ? 4 : 2;
  const playoffs = k >= plan.regular;
  const standing = plan.champion && k === plan.total - 1 ? `${plan.champion === myTeam ? "You won the title!" : `${esc(plan.champion.name)} won the title.`}`
    : playoffs ? "" : `${name(order[0])} ${order[0] === myTeam ? "lead" : "leads"} the league at ${record(order[0])}.${place > 1 ? ` You're ${nth(place)} at ${record(myTeam)}${plan.rounds ? `, ${place <= cut ? "in" : "out of"} a playoff spot for now` : ""}.` : ""}`;
  const after = k + 1 < plan.total && myTeam ? (plan.pairs(k + 1) || []).find((m) => m[0] === myTeam || m[1] === myTeam) : null, foe = after && (after[0] === myTeam ? after[1] : after[0]);
  const title = weekName(plan, k), nav = (n, label, text) => (n >= 0 && n <= newest ? `<a href="#recap/${id}/${n}" aria-label="${text}">${label}</a>` : `<span aria-hidden="true">${label}</span>`);

  $("app").innerHTML = `<div class="week-head"><h1>${title} recap</h1><p>${shortDate(start)} to ${shortDate(start + 6 * DAY)}</p><div class="arrows">${nav(k - 1, "&larr;", "Recap before")}${nav(k + 1, "&rarr;", "Recap after")}</div></div>
  <section class="recap-top">${head}</section>
  <section><h2>Results</h2><div class="minis">${pairs.map((m) => miniMatch(`#match/${id}/${k}/${m.a.id}`, m.a, m.b, pts, m.label)).join("") || `<p class="dim">No games this week.</p>`}</div></section>
  ${best.length ? `<section><h2>Stars of the week</h2><ol class="stars">${best.slice(0, 3).map((x) => { const p = people.get(x.player_id); return `<li>${playerLink(p, x.player_id, colors, `<small>${schoolSpot(p)}</small><small>${esc(team(x.team_id).name)}, ${count(x.games, "game")}</small>`)}<strong>${x.fp.toFixed(1)}</strong></li>`; }).join("")}</ol></section>` : ""}
  ${facts.length ? `<section><h2>The talk of the league</h2><dl class="facts">${facts.map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join("")}</dl></section>` : ""}
  ${standing || foe ? `<section><h2>Where things stand</h2>${standing ? `<p>${standing} <a href="#table/${id}">See the standings</a></p>` : ""}${foe ? `<p>Next up: you play <b>${esc(foe.name)}</b> in ${plan.regular > k + 1 ? `Week ${k + 2}` : `the ${weekName(plan, k + 1).toLowerCase()}`}.</p>` : ""}</section>` : ""}
  <div class="ctas">${myTeam ? `<a class="cta" href="#chat/${id}">Talk about it</a>` : ""}<button type="button" class="plain" id="share">Share recap</button></div>`;
  $("share").onclick = async () => {
    const text = `${title} in ${league.name}: ${pairs.map((m) => { const [w, l] = pts(m.a) >= pts(m.b) ? [m.a, m.b] : [m.b, m.a]; return `${w.name} ${pts(w).toFixed(1)}, ${l.name} ${pts(l).toFixed(1)}`; }).join(". ")}.`;
    try {
      if (navigator.share) await navigator.share({ title: `${title} recap`, text, url: location.href });
      else { await navigator.clipboard.writeText(`${text} ${location.href}`); $("share").textContent = "Copied"; }
    } catch (err) { if (err.name !== "AbortError") prompt("Copy this recap", `${text} ${location.href}`); }
  };
}

// Phones: the tabs step aside while you type, so the message box sits right above the keyboard.
addEventListener("focusin", (e) => { if (e.target.closest?.("#write")) document.body.classList.add("typing"); });
addEventListener("focusout", (e) => { if (e.target.closest?.("#write")) document.body.classList.remove("typing"); });
