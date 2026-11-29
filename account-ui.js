// A small account dialog for the Deeple pages outside Classic (the home page and Ascent): sign in, create an account
// and choose a username, reset a forgotten password, set a new one from the email link, and sign out. It uses the same
// accounts and session as Deeple Classic (account.js), so signing in here signs you in everywhere.
//   <script src="account.js"></script><script src="account-ui.js"></script>
//   DeepleAccount.ready()  -> Promise (Account initialised)     DeepleAccount.open()   show the dialog
//   DeepleAccount.button(el)  keep an element's label in step ("Sign in" / the username), opening the dialog on click
(function () {
  "use strict";
  const A = window.Account;
  const BACKEND = window.DEEPLE_BACKEND || { url: "https://lrubyctrjrkzbbshlois.supabase.co", anonKey: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImxydWJ5Y3RyanJremJic2hsb2lzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU1NDAzODMsImV4cCI6MjExMTExNjM4M30.fHMwQT9ioTTmlrrC9PZku2brxuqffvGQ8kv7JohTinY", providers: [] };
  const css = `
.da-dlg { border: 1px solid rgba(200, 225, 255, .18); border-radius: 10px; background: #0f1824; color: #f1f6ff; padding: 20px; width: min(400px, calc(100vw - 24px)); font: 15px/1.45 Inter, system-ui, sans-serif; }
.da-dlg::backdrop { background: rgba(4, 9, 18, .65); }
.da-dlg h2 { margin: 0 0 4px; font-size: 20px; }
.da-dlg p { margin: 0 0 12px; color: #dfe6ee; }
.da-dlg label { display: block; font-size: 13px; color: #dfe6ee; margin: 10px 0 4px; }
.da-dlg input { width: 100%; box-sizing: border-box; height: 44px; border-radius: 6px; border: 1px solid rgba(223, 230, 238, .3); background: #0a1018; color: #f1f6ff; padding: 0 12px; font: inherit; }
.da-dlg input:focus { outline: none; border-color: #a9e4f5; box-shadow: 0 0 0 3px rgba(169, 228, 245, .25); }
.da-dlg .da-go { width: 100%; height: 46px; margin-top: 14px; border: 0; border-radius: 6px; background: #a9e4f5; color: #0b1f33; font: 800 16px/1 Inter, system-ui, sans-serif; cursor: pointer; }
.da-dlg .da-go:disabled { opacity: .6; }
.da-dlg .da-tabs { display: flex; gap: 4px; margin: 0 0 6px; }
.da-dlg .da-tabs button { flex: 1; height: 38px; border-radius: 6px; border: 1px solid rgba(223, 230, 238, .2); background: transparent; color: #dfe6ee; font: 700 14px/1 Inter, system-ui, sans-serif; cursor: pointer; }
.da-dlg .da-tabs button[aria-selected="true"] { background: rgba(169, 228, 245, .16); border-color: #a9e4f5; color: #fff; }
.da-dlg .da-links { display: flex; justify-content: space-between; gap: 10px; margin-top: 12px; font-size: 14px; }
.da-dlg .da-link { border: 0; background: none; padding: 0; color: #a9e4f5; font: 600 14px/1.3 Inter, system-ui, sans-serif; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
.da-dlg .da-msg { min-height: 1.3em; margin: 10px 0 0; font-size: 14px; }
.da-dlg .da-msg.bad { color: #ff9a90; } .da-dlg .da-msg.good { color: #7fe0b5; }
.da-dlg .da-close { position: absolute; top: 10px; right: 12px; border: 0; background: none; color: #dfe6ee; font-size: 22px; line-height: 1; cursor: pointer; }
.da-dlg { position: relative; }
.da-admin { display: inline-block; margin-left: 6px; padding: 2px 6px; border-radius: 3px; background: #d9443a; color: #fff; font: 800 10px/1.2 Inter, system-ui, sans-serif; letter-spacing: .1em; text-transform: uppercase; vertical-align: 2px; }`;
  const style = document.createElement("style"); style.textContent = css; document.head.append(style);
  const h = (tag, attrs, ...kids) => { const n = document.createElement(tag); for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k.startsWith("on")) n[k] = v; else if (k === "text") n.textContent = v; else n.setAttribute(k, v === true ? "" : v); } n.append(...kids.flat().filter(k => k != null && k !== false && k !== "")); return n; };
  let dlg = null, starting = null, view = "in", admin = false;
  // Whether the signed-in account is a Deeple admin (checked on the server: private.admins).
  async function checkAdmin() { admin = false; if (A && (A.state === "in" || A.state === "new")) { try { admin = !!(await A.rpc("studio_whoami", {})).admin; } catch { admin = false; } } listeners.forEach(f => f()); }
  const listeners = [];
  function ready() {
    if (!starting) starting = (A ? A.init(BACKEND).catch(() => false) : Promise.resolve(false)).then(() => {
      if (A) A.onChange(() => { listeners.forEach(f => f()); checkAdmin(); });
      checkAdmin();
      // Arriving from an email link: a password reset asks for the new password; a confirmed sign-up says welcome.
      if (A && A.recovery) open("recover-set");
      else if (A && A.takeArrival && A.takeArrival() === "signup") open("welcome");
      else if (A && A.state === "new") open("username");
    });
    return starting;
  }
  const field = (id, label, type, auto) => [h("label", { for: id }, label), h("input", { id, type, autocomplete: auto, required: true })];
  function open(which) {
    if (!dlg) { dlg = h("dialog", { class: "da-dlg", "aria-label": "Your Deeple account" }); document.body.append(dlg); }
    view = which || (A && A.state === "in" ? "account" : A && A.state === "new" ? "username" : view === "up" ? "up" : "in");
    paint(); if (!dlg.open) dlg.showModal();
  }
  function paint() {
    dlg.textContent = "";
    const msg = h("p", { class: "da-msg", role: "status" });
    const say = (t, kind) => { msg.textContent = t; msg.className = "da-msg " + (kind || ""); };
    const close = h("button", { class: "da-close", type: "button", "aria-label": "Close", onclick: () => dlg.close() }, "×");
    const busy = async (btn, fn) => { btn.disabled = true; say(""); try { await fn(); } catch (e) { say(e.message || "Something went wrong. Try again.", "bad"); } finally { btn.disabled = false; } };
    const tabs = () => h("div", { class: "da-tabs", role: "tablist" },
      h("button", { type: "button", role: "tab", "aria-selected": String(view === "in"), onclick: () => { view = "in"; paint(); } }, "Sign in"),
      h("button", { type: "button", role: "tab", "aria-selected": String(view === "up"), onclick: () => { view = "up"; paint(); } }, "Create account"));
    if (!A || A.state === "off") { dlg.append(close, h("h2", {}, "Accounts are unavailable"), h("p", {}, "Couldn't reach the account service just now. Your progress is kept on this device; try again later.")); return; }
    if (view === "in" || view === "up") {
      const go = h("button", { class: "da-go", type: "submit" }, view === "in" ? "Sign in" : "Create account");
      const form = h("form", { onsubmit: e => { e.preventDefault(); const email = dlg.querySelector("#da-email").value.trim(), pw = dlg.querySelector("#da-pw").value;
        busy(go, async () => { if (view === "in") { await A.signIn(email, pw); open(A.state === "new" ? "username" : "account"); } else { const r = await A.signUp(email, pw); if (r.confirm) { view = "confirm"; paint(); } else open("username"); } }); } },
        ...field("da-email", "Email", "email", "username"), ...field("da-pw", "Password", "password", view === "in" ? "current-password" : "new-password"), go);
      dlg.append(close, h("h2", {}, view === "in" ? "Sign in to Deeple" : "Create your Deeple account"), h("p", {}, "Keep your streaks, stats and expeditions on every device. One account for every Deeple game."), tabs(), form, msg,
        h("div", { class: "da-links" }, view === "in" ? h("button", { class: "da-link", type: "button", onclick: () => { view = "forgot"; paint(); } }, "Forgot your password?") : h("span"), h("span")));
    } else if (view === "confirm") {
      dlg.append(close, h("h2", {}, "Check your email"), h("p", {}, "We sent you a link to confirm your address. Open it on this device, then come back here to choose a username."), msg);
    } else if (view === "forgot") {
      const go = h("button", { class: "da-go", type: "submit" }, "Send a reset link");
      dlg.append(close, h("h2", {}, "Reset your password"), h("p", {}, "Enter your email. If it has a Deeple account, we'll send a link to set a new password."),
        h("form", { onsubmit: e => { e.preventDefault(); busy(go, async () => { await A.recover(dlg.querySelector("#da-email").value.trim()); say("If that email has an account, a reset link is on its way.", "good"); }); } }, ...field("da-email", "Email", "email", "username"), go),
        msg, h("div", { class: "da-links" }, h("button", { class: "da-link", type: "button", onclick: () => { view = "in"; paint(); } }, "Back to sign in")));
    } else if (view === "recover-set") {
      const go = h("button", { class: "da-go", type: "submit" }, "Save new password");
      dlg.append(close, h("h2", {}, "Choose a new password"),
        h("form", { onsubmit: e => { e.preventDefault(); busy(go, async () => { await A.setPassword(dlg.querySelector("#da-pw").value); say("Password saved. You're signed in.", "good"); setTimeout(() => open(), 900); }); } }, ...field("da-pw", "New password", "password", "new-password"), go), msg);
    } else if (view === "username" || view === "welcome") {
      const go = h("button", { class: "da-go", type: "submit" }, "Save username");
      dlg.append(close, h("h2", {}, view === "welcome" ? "Email confirmed. Welcome!" : "Choose a username"), h("p", {}, "This is how friends and rankings will show you. 3 to 20 letters, numbers or underscores, starting with a letter."),
        h("form", { onsubmit: e => { e.preventDefault(); busy(go, async () => { await A.claim(dlg.querySelector("#da-user").value.trim()); open("account"); }); } }, ...field("da-user", "Username", "text", "nickname"), go), msg);
    } else {
      const go = h("button", { class: "da-go", type: "button", onclick: () => busy(go, async () => { await A.signOut(); dlg.close(); }) }, "Sign out");
      dlg.append(close, h("h2", {}, `Signed in as ${A.profile ? A.profile.username : A.email}`, admin ? h("span", { class: "da-admin" }, "Admin") : null), h("p", {}, admin ? "You are a Deeple admin: play any expedition, past or upcoming, from the Ascent menu, and edit puzzles in Studio." : "Your Ascent expeditions, streaks and achievements are saved to your account."),
        h("div", { class: "da-links", style: "justify-content:flex-start;gap:18px;margin:0 0 4px" }, h("a", { class: "da-link", href: "/classic#friends" }, "Friends"), h("a", { class: "da-link", href: "/classic#log" }, "Profile and dive log"), admin ? h("a", { class: "da-link", href: "/studio", style: "color:#ff8a7e" }, "Studio") : null), go, msg);
    }
    const first = dlg.querySelector("input"); if (first) setTimeout(() => first.focus(), 30);
  }
  // Keep a header element showing "Sign in" or the player's name.
  function button(el) {
    const paintBtn = () => { el.textContent = A && A.state === "in" && A.profile ? A.profile.username : A && A.state === "new" ? "Choose a username" : "Sign in";
      if (admin && A && A.state === "in") { el.append(h("span", { class: "da-admin" }, "Admin")); el.style.borderColor = "rgba(255, 107, 94, .7)"; } else el.style.borderColor = ""; };
    el.onclick = e => { e.preventDefault(); ready().then(() => open()); };
    listeners.push(paintBtn); paintBtn(); ready().then(paintBtn);
  }
  window.DeepleAccount = { ready, open, button, onChange: f => listeners.push(f), get isAdmin() { return admin; } };
})();
