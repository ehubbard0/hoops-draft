// Trades between teams. Uses the helpers in app.js, team.js and home.js.
const tradeIds = (list) => [...new Set(list.flatMap((t) => [...t.give, ...t.get]))];
async function tradePlayers(ids, league) {
  if (!ids.length) return new Map();
  return new Map((await q(poolOf(league).in("id", ids))).map((p) => [p.id, p]));
}
const waitingFor = (teamIds) => (teamIds.length ? q(sb.from("trades").select("id, league_id, to_team").in("to_team", teamIds).eq("status", "pending")) : []);
const namesOf = (ids, players) => ids.map((id) => esc(players.get(id)?.name || "A player")).join(", ");

async function tradesView(id, withTeam, me) {
  const [league, teams, spots, trades] = await Promise.all([
    q(sb.from("leagues").select("*").eq("id", id).single()),
    q(sb.from("teams").select("*").eq("league_id", id).order("slot")),
    currentRoster(id),
    q(sb.from("trades").select("*").eq("league_id", id).in("status", ["pending", "accepted"]).order("id", { ascending: false }).limit(100)),
  ]);
  const mine = teams.find((t) => t.user_id === user?.id);
  if (!mine || league.status !== "active" || league.mode !== "season") { location.hash = "league-" + id; return; }
  const others = teams.filter((t) => t !== mine), other = others.find((t) => t.id === withTeam);
  const team = (x) => teams.find((t) => t.id === x);
  const players = await tradePlayers([...new Set([...spots.map((s) => s.player_id), ...tradeIds(trades)])], league);
  const colors = await teamColors([...players.values()]);
  // In a Lock-In league, a starter's points this week leave with them.
  const [standing, captains] = league.lock_in ? await Promise.all([
    q(sb.rpc("spots_now", { p_league: id })),
    q(sb.from("captains").select("week, player_id").eq("team_id", mine.id).lte("week", mondayOf(easternDay())).order("week", { ascending: false }).limit(1)),
  ]) : [[], []];
  const lost = (ids) => { const text = pointsLost(standing.filter((s) => s.team_id === mine.id), ids.map(Number), (x) => players.get(x)?.name || "", (x) => (x === Number(captains[0]?.player_id) ? 1.5 : 1)); return text && `${text} `; };
  if (me !== run) return;

  const total = (ids) => ids.reduce((n, x) => n + Number(players.get(x)?.proj || 0), 0);
  const side = (title, ids) => `<div><h3>${title} <small>${total(ids).toFixed(1)} proj</small></h3><ul class="lineup">${ids.map((x) => {
    const p = players.get(x);
    return p ? `<li>${playerLink(p, x, colors, true)}<span class="num"><b>${Number(p.proj).toFixed(1)}</b>Proj</span></li>` : "";
  }).join("")}</ul></div>`;
  const offer = (t) => {
    const incoming = t.to_team === mine.id;
    return `<section class="offer${incoming ? " in" : ""}"><h2>${incoming ? "Offer from" : "You offered"} ${teamTag(team(incoming ? t.from_team : t.to_team))}</h2>
      <div class="versus">${side("You get", incoming ? t.give : t.get)}${side("You give", incoming ? t.get : t.give)}</div>
      <p class="actions">${incoming ? `${tradesOver(league) ? "" : `<button data-trade="${t.id}" data-do="accept">Accept</button>`}<button class="plain" data-trade="${t.id}" data-do="decline">Decline</button>` : `<button class="plain" data-trade="${t.id}" data-do="cancel">Cancel offer</button>`}</p></section>`;
  };
  const shut = tradesOver(league), open = trades.filter((t) => t.status === "pending"), done = trades.filter((t) => t.status === "accepted");
  const choices = (t, name) => spots.filter((s) => s.team_id === t.id).map((s) => players.get(s.player_id)).filter(Boolean)
    .sort((a, b) => b.proj - a.proj).map((p) => `<label class="choice"><input type="checkbox" name="${name}" value="${Number(p.id)}"${name === "give" && Number(p.id) === carry.trade ? " checked" : ""}>${badge(p, colors)}<span>${esc(p.name)}${hurtTag(p.id)}<small>${esc(p.team)}${p.position ? ` &middot; ${esc(p.position)}` : ""}</small></span><b>${Number(p.proj).toFixed(1)}</b></label>`).join("");

  const sending = mine && players.get(carry.trade);
  $("app").innerHTML = `<p class="narrow-only"><a href="#table/${id}">&larr; League</a></p><h1 class="small">Trades</h1>
  ${open.filter((t) => t.to_team === mine.id).map(offer).join("")}${open.filter((t) => t.from_team === mine.id).map(offer).join("")}
  ${shut ? `<section><h2>Trades are closed</h2><p>${seasonOver(league) ? "The season is over." : `The last day for trades in this league was ${shortDate(day(league.trades_until))}.`}</p></section>` : `<section><h2>Offer a trade</h2>${sending && !other ? `<p class="tip">Trading <b>${esc(sending.name)}</b>. Pick a team to trade with.</p>` : ""}<p class="dim">Swap 1, 2 or 3 players each way. ${league.lock_in ? "A trade counts right away. Players who are locked in have to wait until Monday." : league.lineup ? "A starter you trade away stops counting the next day, and you can start the player you get from then on." : "Traded players start counting for their new team the next day."} Trades don't use up your adds.${league.trades_until ? ` The last day for trades is ${shortDate(day(league.trades_until))}.` : ""}</p>
  <label class="drop">Trade with<select id="partner"><option value="">Choose a team</option>${others.map((t) => `<option value="${t.id}"${t === other ? " selected" : ""}>${esc(t.name)}${t.is_bot ? " (robot)" : ""}</option>`).join("")}</select></label>
  ${other ? `<form id="offer"><div class="versus"><fieldset><legend>You get</legend>${choices(other, "get")}</fieldset><fieldset><legend>You give</legend>${choices(mine, "give")}</fieldset></div>
    <div class="deal"><span id="deal" role="status"></span><button id="send">Send offer</button></div></form>
    ${other.is_bot ? `<p class="dim">Robots answer right away. They say yes when the projections don't leave them worse off.${league.lock_in ? " They keep any starter who has already played this week, and count a player who's Out or Inactive as worth nothing to them." : ""}</p>` : ""}` : ""}</section>`}
  ${done.length ? `<section><h2>Completed trades</h2>${done.slice(0, 20).map((t) => tradeLine(t, team, players)).join("")}</section>` : ""}`;

  if ($("partner")) $("partner").onchange = (e) => { location.hash = `trades/${id}${e.target.value ? "/" + e.target.value : ""}`; };
  document.querySelectorAll("[data-trade]").forEach((b) => (b.onclick = async () => {
    const t = open.find((x) => x.id === Number(b.dataset.trade)), what = b.dataset.do;
    if (what === "accept" && !confirm(`Trade away ${t.get.map((x) => players.get(x)?.name).join(", ")} for ${t.give.map((x) => players.get(x)?.name).join(", ")}? ${lost(t.get)}This can't be undone.`)) return;
    b.disabled = true; say("");
    let note = { accept: "Trade complete.", decline: "Offer declined.", cancel: "Offer canceled." }[what];
    try { await q(sb.rpc("answer_trade", { p_trade: t.id, p_action: what })); forgetShell(); } catch (err) { note = err.message; }
    await render(); say(note);
  }));
  const form = $("offer");
  if (!form) return;
  const picked = (name) => [...form.querySelectorAll(`[name=${name}]:checked`)].map((x) => Number(x.value));
  const paint = () => {
    const get = picked("get"), give = picked("give"), ok = get.length === give.length && get.length >= 1 && get.length <= 3;
    $("send").disabled = !ok;
    $("deal").innerHTML = ok ? `You get <b>${total(get).toFixed(1)}</b>, you give <b>${total(give).toFixed(1)}</b> projected`
      : get.length > 3 || give.length > 3 ? "Up to 3 players each way" : get.length || give.length ? `Pick the same number each way (${get.length} for ${give.length})` : "Pick players from both teams";
  };
  form.onchange = paint;
  paint();
  form.addEventListener("submit", async (e) => {
    e.preventDefault(); say("");
    const give = picked("give"), get = picked("get");
    if (other.is_bot && !confirm(`Offer ${give.map((x) => players.get(x).name).join(", ")} for ${get.map((x) => players.get(x).name).join(", ")}? ${lost(give)}If the robot says yes, it can't be undone.`)) return;
    $("send").disabled = true;
    try {
      const answer = await q(sb.rpc("propose_trade", { p_league: id, p_to: other.id, p_give: give, p_get: get }));
      carry.trade = null;
      if (answer === "declined") { paint(); return say(`${other.name} said no. Try offering more.`); }
      await render();
      say(answer === "accepted" ? `${other.name} said yes. Trade complete.` : `Offer sent to ${other.name}.`);
    } catch (err) { paint(); say(err.message); }
  });
}

const tradeLine = (t, team, players) => `<p><b>${esc(team(t.from_team)?.name)}</b> traded ${namesOf(t.give, players)} to <b>${esc(team(t.to_team)?.name)}</b> for ${namesOf(t.get, players)}</p>`;
