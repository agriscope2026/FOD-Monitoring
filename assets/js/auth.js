// Simple login screen for the dashboard.
//
// IMPORTANT: this is a convenience gate, not real security. It keeps casual visitors out,
// but the page code (including the published sheet link) can still be read by anyone who
// opens the site's files. Real accounts belong in the future backend.
//
// Passwords are never stored in plain text: config.auth.users holds a random salt and a
// PBKDF2-SHA-256 hash for each user. Create entries with tools/make-user.html.
window.FOD = window.FOD || {};

(function () {
  const cfg = window.FOD.config.auth;
  const SESSION_KEY = "fod-session";
  let onAuthenticated = null;
  let failures = 0;

  const $ = (sel) => document.querySelector(sel);
  const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const fromHex = (h) => new Uint8Array(h.match(/../g).map((b) => parseInt(b, 16)));

  async function hashPassword(password, saltHex, iterations) {
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: fromHex(saltHex), iterations }, key, 256);
    return hex(bits);
  }

  // Constant-time comparison of two hex strings.
  function same(a, b) {
    if (a.length !== b.length) return false;
    let d = 0;
    for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return d === 0;
  }

  function readSession() {
    try {
      const s = JSON.parse(sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(SESSION_KEY) || "null");
      if (!s || s.exp < Date.now()) return null;
      if (!cfg.users.some((u) => u.username === s.username)) return null; // account removed
      return s;
    } catch (_) {
      return null;
    }
  }

  function saveSession(user, remember) {
    const hours = remember ? cfg.rememberDays * 24 : cfg.sessionHours;
    const s = { username: user.username, name: user.name || user.username, exp: Date.now() + hours * 3600e3 };
    (remember ? localStorage : sessionStorage).setItem(SESSION_KEY, JSON.stringify(s));
    return s;
  }

  function signOut() {
    sessionStorage.removeItem(SESSION_KEY);
    localStorage.removeItem(SESSION_KEY);
    location.reload();
  }

  function unlock(session) {
    document.documentElement.classList.remove("locked");
    $("#login").hidden = true;
    $("#app").hidden = false;
    $("#user-name").textContent = session.name;
    if (onAuthenticated) {
      const cb = onAuthenticated;
      onAuthenticated = null;
      cb(session);
    }
  }

  async function submit(e) {
    e.preventDefault();
    const btn = $("#login-submit");
    const err = $("#login-error");
    const username = $("#login-user").value.trim().toLowerCase();
    const password = $("#login-pass").value;
    err.hidden = true;
    btn.disabled = true;
    btn.textContent = "Signing in…";
    try {
      // Slow down repeated guesses.
      if (failures) await new Promise((r) => setTimeout(r, Math.min(failures, 5) * 800));
      const user = cfg.users.find((u) => u.username.toLowerCase() === username);
      const hash = await hashPassword(password, user ? user.salt : "00".repeat(16), cfg.iterations);
      if (!user || !same(hash, user.hash)) {
        failures++;
        err.textContent = "Incorrect username or password.";
        err.hidden = false;
        $("#login-pass").select();
        return;
      }
      failures = 0;
      unlock(saveSession(user, $("#login-remember").checked));
    } catch (ex) {
      err.textContent = "Sign-in failed: " + ex.message;
      err.hidden = false;
    } finally {
      btn.disabled = false;
      btn.textContent = "Sign in";
    }
  }

  // Runs cb once the user is signed in (immediately if a session already exists).
  function whenAuthenticated(cb) {
    onAuthenticated = cb;
    const s = readSession();
    if (s) {
      unlock(s);
      return;
    }
    $("#app").hidden = true;
    $("#login").hidden = false;
    $("#login-user").focus();
  }

  document.addEventListener("DOMContentLoaded", () => {
    $("#login-form").addEventListener("submit", submit);
    $("#sign-out").addEventListener("click", signOut);
  });

  window.FOD.auth = { whenAuthenticated, signOut, hashPassword };
})();
