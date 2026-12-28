// Sign in, create account and password reset screens. Uses the helpers in app.js.
const COURT = `<svg class="court" viewBox="0 0 400 300" fill="none" stroke="currentColor" stroke-width="3" aria-hidden="true">
  <path d="M10 0V290H390V0M130 290V120H270V290M150 290V120M250 290V120M40 290V215A172 172 0 0 1 360 215V290"/>
  <circle cx="200" cy="120" r="50"/><path d="M165 290V262A35 35 0 0 1 235 262V290M175 272H225"/><circle class="rim" cx="200" cy="260" r="11"/></svg>`;
const AUTH = {
  signin: { head: ["Back in", "the game."], text: "Your teams are waiting.", title: "Sign in", button: "Sign in" },
  signup: { head: ["Build your", "squad."], text: "Draft college players, take on your friends, win the week. Free to play.", title: "Create account", button: "Create account" },
  forgot: { head: ["Shake", "it off."], text: "Everybody misses one. We'll get you back in.", title: "Reset password", button: "Send reset link" },
  newpassword: { head: ["Fresh", "start."], text: "Pick a password you'll remember.", title: "New password", button: "Save password" },
};
const FIELDS = {
  username: `<label>Username<input name="username" autocomplete="nickname" maxlength="24" required><small>Other players will see this.</small></label>`,
  email: `<label>Email<input name="email" type="email" autocomplete="email" required></label>`,
  password: (fresh) => `<label for="password">Password</label><div class="secret"><input id="password" name="password" type="password" autocomplete="${fresh ? "new" : "current"}-password"${fresh ? ' minlength="8" aria-describedby="hint"' : ""} required><button type="button" class="link" id="peek" aria-pressed="false" aria-label="Show password">Show</button></div>${fresh ? `<small id="hint">At least 8 characters.</small>` : ""}`,
};
const plainError = (err) => ({
  invalid_credentials: "That email and password don't match. Try again, or reset your password.",
  user_already_exists: "That email already has an account. Sign in instead.",
  email_exists: "That email already has an account. Sign in instead.",
  same_password: "That's your current password. Choose a different one.",
  over_email_send_rate_limit: "Too many emails sent. Wait a few minutes and try again.",
}[err.code] || err.message);

function authView(kind) {
  const a = AUTH[kind], invited = lastPage.startsWith("league-") && (kind === "signin" || kind === "signup");
  const tab = (k, label) => `<a href="#${k}"${k === kind ? ' class="on" aria-current="page"' : ""}>${label}</a>`;
  const fields = { signin: FIELDS.email + FIELDS.password(false), signup: FIELDS.username + FIELDS.email + FIELDS.password(true), forgot: FIELDS.email, newpassword: FIELDS.password(true) }[kind];
  $("app").innerHTML = `<div class="auth"><div class="pitch">${COURT}<div><h1>${a.head[0]} <em>${a.head[1]}</em></h1><p>${invited ? "Then we'll take you straight to the league." : a.text}</p></div></div>
  <div class="gate">${kind === "signin" || kind === "signup" ? `<div class="segment">${tab("signin", "Sign in")}${tab("signup", "Create account")}</div>` : `<h2>${a.title}</h2>`}
  <form id="auth">${fields}<p id="autherr" role="alert" hidden></p><button id="go">${a.button}</button></form>
  ${kind === "signin" ? `<p><a href="#forgot">Forgot password?</a></p>` : kind === "forgot" ? `<p><a href="#signin">&larr; Back to sign in</a></p>` : ""}</div></div>`;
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
        const { session } = await q(sb.auth.signUp({ email, password, options: { data: { username: username.trim() } } }));
        if (!session) return sent(`Open the link we sent to <b>${esc(email)}</b> to finish.`);
      }
      location.hash = lastPage;
    } catch (err) {
      $("autherr").textContent = plainError(err); $("autherr").hidden = false;
      go.disabled = false; go.textContent = a.button;
    }
  });
}
