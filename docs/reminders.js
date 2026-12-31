// Reminders on this phone or computer. The database decides what to send; see supabase/reminders.sql.
const REMINDERS = {
  big: ["Big games", "When one of your starters hits 40 fantasy points, three a day at most"],
  morning: ["Morning update", "At 9 AM Eastern: last night, who plays today and one move to make"],
  draft: ["Drafts", "15 minutes before a public draft, when a friends' draft starts, and when it's your pick in a slow one"],
  lineup: ["Your starters", "When a score is worth locking in, when you have a spot to fill, and when a claim goes through"],
  trades: ["Trade offers", "When another team sends you one"],
  chat: ["League chat", "When there's something new, once until you read it, and the Monday recap"],
};
const canPush = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
// iPhones only allow reminders for a site that's been added to the Home Screen.
const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const onHomeScreen = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const needsHomeScreen = () => isApple && !onHomeScreen();

const mySub = async () => (canPush() ? (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription() ?? null : null);
async function saveSub(sub) {
  const { endpoint, keys } = sub.toJSON();
  await q(sb.rpc("save_push", { p_endpoint: endpoint, p_p256dh: keys.p256dh, p_auth: keys.auth }));
  remember("push-user", user.id);
}
// Must start from a tap, or browsers refuse to ask.
async function remindersOn() {
  const answer = await Notification.requestPermission();
  if (answer !== "granted") throw new Error(answer === "denied" ? "Your browser is blocking notifications for Heave. Allow them in its site settings, then try again." : "Choose Allow when your browser asks, and you're set.");
  const { key } = await q(sb.rpc("my_reminders"));
  if (!key) throw new Error("Reminders aren't ready yet. Try again in a minute.");
  await navigator.serviceWorker.register("sw.js");
  const { pushManager } = await navigator.serviceWorker.ready;
  const bytes = Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const old = await pushManager.getSubscription();
  if (old && String(new Uint8Array(old.options.applicationServerKey || [])) !== String(bytes)) await old.unsubscribe();
  let sub;
  try { sub = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes }); }
  catch { throw new Error("This browser couldn't turn on reminders. Try Chrome, Edge, Firefox or Safari, outside of a private window."); }
  await saveSub(sub);
}
async function remindersOff() {
  const sub = await mySub().catch(() => null);
  remember("push-user", "");
  if (!sub) return;
  await sb.rpc("drop_push", { p_endpoint: sub.endpoint });
  await sub.unsubscribe().catch(() => {});
}
// Browsers sometimes swap a subscription for a new one, so check once a day that ours still matches.
async function keepReminders() {
  if (!user || recall("push-user") !== user.id || recall("push-day") === easternDay()) return;
  const sub = await mySub().catch(() => null);
  if (sub) await saveSub(sub).then(() => remember("push-day", easternDay()), () => {});
}
const remindersLive = async () => recall("push-user") === user?.id && canPush() && Notification.permission === "granted" && !!(await mySub().catch(() => null));

const HOME_SCREEN = `<p>On an iPhone or iPad, add Heave to your Home Screen first:</p><ol class="steps"><li>Open Heave in Safari and tap <b>Share</b>.</li><li>Tap <b>Add to Home Screen</b>.</li><li>Open Heave from its new icon, then come back here.</li></ol>`;

// The Reminders box on the Account page.
async function reminderBox(box) {
  const [mine, on] = await Promise.all([q(sb.rpc("my_reminders")).catch(() => null), remindersLive()]);
  if (!box.isConnected) return;
  if (!mine?.key) { box.hidden = true; return; }
  const others = mine.devices.length - (on ? 1 : 0);
  const choices = on || others ? `<div class="picks">${Object.entries(REMINDERS).map(([k, [name, what]]) => `<label class="check"><input type="checkbox" data-remind="${k}"${mine[k] ? " checked" : ""}><span><b>${name}</b><small>${what}</small></span></label>`).join("")}</div>` : "";
  box.innerHTML = `<h2>Reminders</h2>${on ? `<p>On for this ${isApple || /Android/.test(navigator.userAgent) ? "device" : "browser"}.</p>`
    : needsHomeScreen() ? HOME_SCREEN : !canPush() ? `<p>This browser can't show reminders. Chrome, Edge, Firefox and Safari can.</p>`
    : `<p>Hear about your players' big games, and get a nudge before your draft or when you have an open spot.</p>`}
    ${others > 0 ? `<p class="dim">Also on for ${count(others, "other device")}.</p>` : ""}${choices}<p class="note bad" role="alert" hidden></p>
    ${on ? `<button type="button" class="plain" data-push="off">Turn off here</button>` : canPush() && !needsHomeScreen() ? `<button type="button" data-push="on">Turn on reminders</button>` : ""}`;
  const note = box.querySelector(".note"), fail = (err) => { note.textContent = err.message; note.hidden = false; };
  box.querySelectorAll("[data-remind]").forEach((x) => (x.onchange = async () => {
    try { await q(sb.rpc("set_reminder", { p_kind: x.dataset.remind, p_on: x.checked })); } catch (err) { x.checked = !x.checked; fail(err); }
  }));
  const b = box.querySelector("[data-push]");
  if (b) b.onclick = async () => {
    b.disabled = true; note.hidden = true;
    try { await (b.dataset.push === "on" ? remindersOn() : remindersOff()); await reminderBox(box); } catch (err) { b.disabled = false; fail(err); }
  };
}

// "Remind me" while waiting for a draft.
async function remindMe(box, done) {
  if (!canPush() && !needsHomeScreen()) return;
  const [mine, live] = await Promise.all([q(sb.rpc("my_reminders")).catch(() => null), remindersLive()]);
  if (!mine?.key || !box.isConnected) return;
  if (live && mine.draft) { box.innerHTML = `<p class="dim">${done}</p>`; return; }
  box.innerHTML = `<button type="button">Remind me</button><p class="note bad" role="alert" hidden></p>`;
  const [b, note] = box.children;
  b.onclick = async () => {
    if (needsHomeScreen()) { openSheet("Reminders", `<h2>Reminders on iPhone</h2>${HOME_SCREEN}`); return; }
    b.disabled = true; note.hidden = true;
    try {
      if (!live) await remindersOn();
      if (!mine.draft) await q(sb.rpc("set_reminder", { p_kind: "draft", p_on: true }));
      box.innerHTML = `<p role="status">${done}</p>`;
    } catch (err) { b.disabled = false; note.textContent = err.message; note.hidden = false; }
  };
}

if ("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("message", (e) => { if (typeof e.data?.go === "string") location.hash = e.data.go; });
