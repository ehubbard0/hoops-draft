// Sign in, create account and password reset screens. Uses the helpers in app.js.
const AUTH = {
  signin: { head: ["Back in", "the game."], text: "Your teams are waiting.", title: "Sign in", button: "Sign in" },
  signup: { head: ["Build your", "squad."], text: "Draft college players, take on your friends, win the week. Free to play.", title: "Create account", button: "Create account" },
  forgot: { head: ["Shake", "it off."], text: "Everybody misses one. We'll get you back in.", title: "Reset password", button: "Send reset link" },
  newpassword: { head: ["Fresh", "start."], text: "Pick a password you'll remember.", title: "New password", button: "Save password" },
};
const FIELDS = {
  username: `<label>Username<input name="username" autocomplete="nickname" maxlength="24" required></label>`,
  email: `<label>Email<input name="email" type="email" autocomplete="email" required></label>`,
  password: (fresh) => `<label for="password">Password</label><div class="secret"><input id="password" name="password" type="password" autocomplete="${fresh ? "new" : "current"}-password"${fresh ? ' minlength="8" aria-describedby="hint"' : ""} required><button type="button" class="link" id="peek" aria-pressed="false" aria-label="Show password">Show</button></div>${fresh ? `<small id="hint">At least 8 characters.</small>` : ""}`,
};
const GOOGLE_G = `<svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>`;

const APPLE = `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701"/></svg>`;
const WAYS = { apple: ["Apple", APPLE], google: ["Google", GOOGLE_G] };

// Each button only appears once Apple or Google is turned on in the database's settings.
let waysOn;
const signInWays = () => (waysOn ??= fetch(`${cfg.url}/auth/v1/settings`, { headers: { apikey: cfg.key } })
  .then((r) => r.json()).then((s) => Object.keys(WAYS).filter((k) => s.external?.[k] === true)).catch(() => { waysOn = undefined; return []; }));
async function signInWith(provider) {
  sessionStorage.setItem("after-sign-in", lastPage); // Apple and Google send people back to the front page
  await q(sb.auth.signInWithOAuth({ provider, options: { redirectTo: location.origin + location.pathname, ...(provider === "google" ? { queryParams: { prompt: "select_account" } } : {}) } })); // always let people pick which Google account
}
function afterSignIn() {
  const page = sessionStorage.getItem("after-sign-in");
  sessionStorage.removeItem("after-sign-in");
  const confirmed = recall("after-confirm");
  if (confirmed) remember("after-confirm", "");
  if (page || confirmed) location.hash = page || confirmed;
}
// Another confirmation email, at most once a minute.
function resendButton(email) {
  const b = Object.assign(document.createElement("button"), { type: "button", className: "plain", textContent: "Send it again" });
  document.querySelector(".sent").append(b);
  b.onclick = async () => {
    b.disabled = true;
    const { error } = await sb.auth.resend({ type: "signup", email, options: { emailRedirectTo: location.origin + location.pathname } });
    b.textContent = error ? plainError(error) : "Sent. Check your inbox";
    setTimeout(() => { b.disabled = false; b.textContent = "Send it again"; }, 60000);
  };
}
const plainError = (err) => ({
  invalid_credentials: "That email and password don't match. Try again, or reset your password.",
  user_already_exists: "That email already has an account. Sign in instead.",
  email_not_confirmed: "Open the link in the email we sent you first, then sign in.",
  email_exists: "That email already has an account. Sign in instead.",
  same_password: "That's your current password. Choose a different one.",
  over_email_send_rate_limit: "Too many emails sent. Wait a few minutes and try again.",
}[err.code] || err.message);

function authView(kind) {
  const a = AUTH[kind], invited = lastPage.startsWith("league-") && (kind === "signin" || kind === "signup");
  const tab = (k, label) => `<a href="#${k}"${k === kind ? ' class="on" aria-current="page"' : ""}>${label}</a>`;
  const fields = { signin: FIELDS.email + FIELDS.password(false), signup: FIELDS.username + FIELDS.email + FIELDS.password(true), forgot: FIELDS.email, newpassword: FIELDS.password(true) }[kind];
  $("app").innerHTML = `<div class="auth"><div class="pitch"><h1>${a.head[0]} <em>${a.head[1]}</em></h1><p>${invited ? "Then we'll take you straight to the league." : a.text}</p></div>
  <div class="gate">${kind === "signin" || kind === "signup" ? `<div class="segment">${tab("signin", "Sign in")}${tab("signup", "Create account")}</div>` : `<h2>${a.title}</h2>`}
  ${kind === "signin" || kind === "signup" ? `<div id="ways" hidden>${Object.entries(WAYS).map(([k, [name, logo]]) => `<button type="button" class="way ${k}" data-way="${k}" hidden>${logo}<span>Continue with ${name}</span></button>`).join("")}<p class="or">or use email</p></div>` : ""}
  <form id="auth">${fields}<p id="autherr" role="alert" hidden></p><button id="go">${a.button}</button></form>
  ${kind === "signup" ? `<p class="dim agree">By creating an account, you confirm you're 13 or older and agree to our <a href="#fair-play">fair play rules</a> and <a href="#privacy">privacy policy</a>.</p>` : ""}
  ${kind === "signin" ? `<p><a class="pill" href="#forgot">Forgot password?</a></p>` : kind === "forgot" ? `<p><a class="pill" href="#signin">&larr; Back to sign in</a></p>` : ""}</div></div>`;
  const box = $("ways");
  if (box) {
    const buttons = [...box.querySelectorAll("[data-way]")];
    signInWays().then((on) => { buttons.forEach((x) => (x.hidden = !on.includes(x.dataset.way))); box.hidden = !on.length; });
    buttons.forEach((x) => (x.onclick = async () => {
      buttons.forEach((y) => (y.disabled = true));
      try { await signInWith(x.dataset.way); } catch (err) { buttons.forEach((y) => (y.disabled = false)); $("autherr").textContent = plainError(err); $("autherr").hidden = false; }
    }));
  }
  const form = $("auth"), go = $("go"), peek = $("peek");
  if (peek) peek.onclick = () => {
    const show = $("password").type === "password";
    $("password").type = show ? "text" : "password";
    peek.textContent = show ? "Hide" : "Show";
    peek.setAttribute("aria-pressed", String(show));
  };
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const { email, password, username } = Object.fromEntries(new FormData(form));
    $("autherr").hidden = true; go.disabled = true; go.textContent = "One second…";
    const sent = (text) => { form.outerHTML = `<div class="sent" role="status"><h3>Check your email</h3><p>${text}</p><p class="dim">Nothing after a few minutes? Look in your spam folder.</p></div>`; };
    try {
      if (kind === "forgot") {
        await q(sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname }));
        return sent(`If <b>${esc(email)}</b> has an account, a reset link is on its way.`);
      }
      if (kind === "newpassword") { await q(sb.auth.updateUser({ password })); location.hash = "home"; return; }
      if (kind === "signin") await q(sb.auth.signInWithPassword({ email, password }));
      else {
        const { data: fine } = await sb.rpc("name_ok", { p_name: username });
        if (fine === false) throw new Error("That username isn't allowed on Heave. Try a different one.");
        const { session, user: made } = await q(sb.auth.signUp({ email, password, options: { data: { username: username.trim() }, emailRedirectTo: location.origin + location.pathname } }));
        if (!session && made?.identities?.length === 0) throw new Error("That email already has an account. Sign in instead.");
        if (!session) {
          remember("after-confirm", lastPage); // the link in the email opens the front page
          sent(`Open the link we sent to <b>${esc(email)}</b> to finish.`);
          return resendButton(email);
        }
      }
      location.hash = lastPage;
    } catch (err) {
      $("autherr").textContent = plainError(err); $("autherr").hidden = false;
      go.disabled = false; go.textContent = a.button;
    }
  });
}
