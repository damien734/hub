// Gunnadoo Command Centre — main app.
// Uses Firebase Auth (logins) + Cloud Firestore (data). No build step needed.
import { firebaseConfig, OWNER_EMAILS, OWNER_NAMES } from "./firebase-config.js?v=202612220104";
// Auto-update: if a newer version of the site has been published, reload once to get it.
const BUILD = "202612220104";
(async () => {
  try {
    if (navigator.onLine === false) return;
    const r = await fetch("version.json?t=" + Date.now(), { cache: "no-store" });
    const v = String((await r.json()).v || "");
    const u = new URL(location.href);
    if (v && v !== BUILD && u.searchParams.get("r") !== v) { u.searchParams.set("r", v); location.replace(u.toString()); }
  } catch (e) { /* offline or no version file: carry on */ }
})();
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  sendEmailVerification, sendPasswordResetEmail, signOut
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js";
import {
  getFirestore, initializeFirestore, persistentLocalCache, persistentMultipleTabManager, memoryLocalCache, doc, getDoc, setDoc, updateDoc, deleteDoc, addDoc, collection, getDocs,
  query, where, orderBy, serverTimestamp, writeBatch
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";

import { loadFarm, grain, workshop, spray, today } from "./farmdata.js?v=202612220104";
const fb = initializeApp(firebaseConfig);
const auth = getAuth(fb);
let db, memOnly = false;
try { memOnly = localStorage.getItem("gc_memcache") === "1"; } catch (e) {}
try { db = initializeFirestore(fb, { localCache: memOnly ? memoryLocalCache() : persistentLocalCache({ tabManager: persistentMultipleTabManager() }) }); }
catch (e) { db = getFirestore(fb); }
if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {});

const ROLES = ["admin", "staff", "family"];
const ROLE_LABEL = { admin: "Admin", staff: "Staff", family: "Family" };
const app = document.getElementById("app");
let me = null; // { uid, email, name, role }

// ---------- helpers ----------
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const safeUrl = (u) => (/^https?:\/\//i.test(String(u || "").trim()) ? String(u).trim() : "");
const lower = (s) => String(s || "").trim().toLowerCase();
const isAdmin = () => me?.role === "admin";
const canWork = () => me?.role === "admin" || me?.role === "staff";
function toast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), 2600);
}
function friendlyError(e) {
  const code = e?.code || "";
  if (code.includes("invalid-credential") || code.includes("wrong-password") || code.includes("user-not-found"))
    return "Email or password not right.";
  if (code.includes("email-already-in-use")) return "That email already has an account — use Sign in instead.";
  if (code.includes("weak-password")) return "Password needs at least 6 characters.";
  if (code.includes("too-many-requests")) return "Too many tries. Wait a few minutes and try again.";
  if (code.includes("permission-denied")) return "You don't have permission to do that.";
  return e?.message || "Something went wrong.";
}
const fmtDate = (d) => (d ? new Date(d + "T00:00:00").toLocaleDateString("en-AU",
  { day: "numeric", month: "short", year: "numeric" }) : "");

// ---------- auth flow ----------
document.getElementById("signOutBtn").onclick = () => signOut(auth);

onAuthStateChanged(auth, async (user) => {
  me = null;
  document.getElementById("topbar").hidden = true;
  if (!user) return renderLogin();
  if (!user.emailVerified) return renderVerify(user);
  try {
    try { await user.getIdToken(true); } catch (e) { /* no signal: carry on with the saved login */ } // make sure the "verified" flag is fresh
    me = await loadOrCreateProfile(user);
  } catch (e) {
    console.error(e);
    return renderMessage("Couldn't load your account", friendlyError(e), true);
  }
  if (!me) return renderMessage("Not invited yet",
    "Your login works, but Damo or Carissa need to add your email on the Admin page before you can get in. Once they have, sign out and back in.", true);
  document.getElementById("topbar").hidden = false;
  document.getElementById("who").textContent = `${me.name || me.email} · ${ROLE_LABEL[me.role]}`;
  // came from a scanned QR sticker or a link before logging in: go back there
  const next = new URLSearchParams(location.search).get("next");
  if (next && /^[a-z]+\.html([?#][^:]*)?$/i.test(next)) return location.replace(next);
  route();
});

async function loadOrCreateProfile(user) {
  const ref = doc(db, "users", user.uid);
  const snap = await getDoc(ref);
  const email = lower(user.email);
  if (snap.exists()) {
    const p = snap.data();
    const nice = OWNER_NAMES?.[email];
    if (nice && p.name !== nice && p.name === email.split("@")[0]) {
      try { await updateDoc(ref, { name: nice }); p.name = nice; } catch (e) { console.error(e); }
    }
    return { uid: user.uid, ...p };
  }
  if (OWNER_EMAILS.map(lower).includes(email)) {
    const p = { email, name: OWNER_NAMES?.[email] || user.displayName || email.split("@")[0], role: "admin", joined: serverTimestamp() };
    await setDoc(ref, p);
    return { uid: user.uid, ...p };
  }
  const inv = await getDoc(doc(db, "invites", email));
  if (!inv.exists()) return null;
  const p = { email, name: inv.data().name || email.split("@")[0], role: inv.data().role, joined: serverTimestamp() };
  await setDoc(ref, p);
  return { uid: user.uid, ...p };
}

function renderLogin(mode = "signin") {
  const titles = { signin: "Sign in", signup: "First time? Set your password", reset: "Reset password" };
  app.innerHTML = `
  <div class="card auth-card">
    <div class="brand-mark">G</div>
    <h1 class="center">Gunnadoo Command Centre</h1>
    <p class="center muted">${titles[mode]}</p>
    <form id="authForm">
      <label for="em">Email</label>
      <input id="em" type="email" autocomplete="email" required>
      ${mode !== "reset" ? `<label for="pw">Password</label>
      <input id="pw" type="password" minlength="6" autocomplete="${mode === "signup" ? "new-password" : "current-password"}" required>` : ""}
      <p class="err" id="authErr"></p>
      <button class="btn" style="width:100%">${mode === "signin" ? "Sign in" : mode === "signup" ? "Create my login" : "Email me a reset link"}</button>
    </form>
    <p class="center" style="margin-top:16px;font-size:.9rem">
      ${mode !== "signin" ? `<a href="#" data-mode="signin">Back to sign in</a>` :
        `<a href="#" data-mode="signup">First time here?</a> · <a href="#" data-mode="reset">Forgot password?</a>`}
    </p>
  </div>`;
  app.querySelectorAll("[data-mode]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); renderLogin(a.dataset.mode); }));
  document.getElementById("authForm").onsubmit = async (e) => {
    e.preventDefault();
    const email = lower(document.getElementById("em").value);
    const pw = document.getElementById("pw")?.value;
    const err = document.getElementById("authErr");
    err.textContent = "";
    try {
      if (mode === "signin") await signInWithEmailAndPassword(auth, email, pw);
      else if (mode === "signup") {
        const cred = await createUserWithEmailAndPassword(auth, email, pw);
        await sendEmailVerification(cred.user);
      } else {
        await sendPasswordResetEmail(auth, email);
        err.style.color = "var(--brand)";
        err.textContent = "If that email has a login, a reset link is on its way.";
      }
    } catch (ex) { err.textContent = friendlyError(ex); }
  };
}

function renderVerify(user) {
  app.innerHTML = `
  <div class="card auth-card center">
    <div class="brand-mark">G</div>
    <h1>Check your email</h1>
    <p class="muted">We sent a link to <b>${esc(user.email)}</b>. Tap it to confirm your email, then come back and press the button below. (Check junk mail too.)</p>
    <div class="row" style="justify-content:center;margin-top:14px">
      <button class="btn" id="vDone">I've confirmed it</button>
      <button class="btn ghost" id="vResend">Resend email</button>
    </div>
    <p class="err" id="vErr"></p>
    <p style="margin-top:14px"><a href="#" id="vOut">Use a different email</a></p>
  </div>`;
  document.getElementById("vDone").onclick = async () => {
    await user.reload();
    if (auth.currentUser.emailVerified) { await auth.currentUser.getIdToken(true); location.reload(); }
    else document.getElementById("vErr").textContent = "Not confirmed yet — tap the link in the email first.";
  };
  document.getElementById("vResend").onclick = async () => {
    try { await sendEmailVerification(user); toast("Email sent"); }
    catch (e) { document.getElementById("vErr").textContent = friendlyError(e); }
  };
  document.getElementById("vOut").onclick = (e) => { e.preventDefault(); signOut(auth); };
}

function renderMessage(title, text, withSignOut) {
  app.innerHTML = `<div class="card auth-card center"><div class="brand-mark">G</div><h1>${esc(title)}</h1>
    <p class="muted">${esc(text)}</p>${withSignOut ? `<button class="btn ghost" id="mOut">Sign out</button>` : ""}</div>`;
  if (withSignOut) document.getElementById("mOut").onclick = () => signOut(auth);
}

// ---------- router ----------
window.addEventListener("hashchange", () => me && route());
function route() {
  const parts = location.hash.replace(/^#\/?/, "").split("/");
  const page = parts[0] || "";
  window.scrollTo(0, 0);
  if (page === "machines" && parts[1]) return renderMachine(parts[1]);
  if (page === "machines") return renderMachines();
  if (page === "maps") return location.replace("paddocks.html");
  if (page === "admin" && isAdmin()) return renderAdmin(parts[1] || "people");
  if (page === "reports" && isAdmin()) return renderReports();
  return renderHome();
}

// ---------- home ----------

/* ---------- 7-day forecast on the home page (Open-Meteo, free, no key) ---------- */
const WX_MODELS = [["best_match", "Best"], ["bom_access_global", "BOM"], ["ecmwf_ifs025", "ECMWF"], ["gfs_seamless", "GFS (US)"], ["icon_seamless", "ICON (DE)"], ["ukmo_seamless", "UK Met"]];
const WX_ICON = (c) => c == null ? "" : c === 0 ? "☀️" : c <= 2 ? "🌤️" : c === 3 ? "☁️" : c <= 48 ? "🌫️" : c <= 57 ? "🌦️" : c <= 67 ? "🌧️" : c <= 77 ? "🌨️" : c <= 82 ? "🌦️" : c <= 86 ? "🌨️" : "⛈️";
const WX_DIRS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
const wxDir = (d) => d == null ? "" : WX_DIRS[Math.round(((d % 360) + 360) % 360 / 22.5) % 16];
let wxModel = (() => { try { return localStorage.getItem("gc_wxmodel") || "best_match"; } catch (e) { return "best_match"; } })();
let WX = null;
async function wxLoc() {
  try { const s = await getOne("spray_settings", "main"); const la = Number(s && s.lat), lo = Number(s && s.lon); if (la && lo) return { la, lo, name: "the farm" }; } catch (e) {}
  return { la: -35.667, lo: 147.038, name: "Culcairn" };
}
async function wxFetch(loc, model, full) {
  const daily = full ? "weather_code,temperature_2m_max,temperature_2m_min,wind_speed_10m_max,wind_gusts_10m_max,wind_direction_10m_dominant,precipitation_probability_max,precipitation_sum" : "precipitation_sum";
  const u = `https://api.open-meteo.com/v1/forecast?latitude=${loc.la}&longitude=${loc.lo}&daily=${daily}&forecast_days=7&timezone=Australia%2FSydney&wind_speed_unit=kmh${full ? "&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,wind_gusts_10m,wind_direction_10m,weather_code,precipitation" : ""}${model === "best_match" ? "" : "&models=" + model}`;
  const r = await fetch(u); if (!r.ok) throw new Error("HTTP " + r.status); const j = await r.json();
  if (!j.daily || !j.daily.time) throw new Error("no data"); if (j.current) j.daily.current = j.current; return j.daily;
}
async function renderForecast() {
  const box = document.getElementById("wxCard"); if (!box) return;
  let cached = null; try { cached = JSON.parse(localStorage.getItem("gc_wx2") || "null"); } catch (e) {}
  if (cached && Date.now() - cached.at < 30 * 60e3) { WX = cached; drawForecast(); return; }
  if (cached) { WX = cached; drawForecast(true); } else box.innerHTML = `<div class="card muted">🌦️ Getting the 7-day forecast…</div>`;
  try {
    const loc = await wxLoc(), main = await wxFetch(loc, "best_match", true), rain = { best_match: main.precipitation_sum };
    await Promise.all(WX_MODELS.slice(1).map(async ([m]) => { try { const d = await wxFetch(loc, m, false); if (d.precipitation_sum && d.precipitation_sum.some((v) => v != null)) rain[m] = d.precipitation_sum; } catch (e) {} }));
    WX = { at: Date.now(), loc, main, rain }; try { localStorage.setItem("gc_wx2", JSON.stringify(WX)); } catch (e) {}
    drawForecast();
  } catch (e) { if (!cached) box.innerHTML = `<div class="card muted">🌦️ Couldn't get the forecast right now${navigator.onLine === false ? " (offline)" : ""}.</div>`; }
}
function wxDeltaT(t, rh) { if (t == null || rh == null) return null; const tw = t * Math.atan(0.151977 * Math.sqrt(rh + 8.313659)) + Math.atan(t + rh) - Math.atan(rh - 1.676331) + 0.00391838 * Math.pow(rh, 1.5) * Math.atan(0.023101 * rh) - 4.686035; return t - tw; }
const WX_DESC = (c) => c == null ? "" : c === 0 ? "Clear" : c <= 2 ? "Partly cloudy" : c === 3 ? "Cloudy" : c <= 48 ? "Fog" : c <= 57 ? "Drizzle" : c <= 67 ? "Rain" : c <= 77 ? "Snow" : c <= 82 ? "Showers" : c <= 86 ? "Snow showers" : "Storm";
function drawForecast(old) {
  const box = document.getElementById("wxCard"); if (!box || !WX) return;
  const d = WX.main, now = d.current, avail = WX_MODELS.filter(([m]) => WX.rain[m]); if (!WX.rain[wxModel] && wxModel !== "all") wxModel = "best_match";
  const f1 = (v) => v == null ? "–" : v < 0.05 ? "0" : (Math.round(v * 10) / 10).toString(), R = (v) => v == null ? "–" : Math.round(v);
  const dayName = (t, i) => i === 0 ? "Today" : i === 1 ? "Tomorrow" : new Date(t + "T12:00:00").toLocaleDateString("en-AU", { weekday: "long" });
  const arrow = (dg) => dg == null ? "" : `<span class="wxarr" style="transform:rotate(${dg + 180}deg)">⬆</span>`;
  const dt = now ? wxDeltaT(now.temperature_2m, now.relative_humidity_2m) : null, dtC = dt == null ? "" : dt < 2 ? "#d98200" : dt <= 8 ? "#1f9e47" : dt <= 10 ? "#d98200" : "#d9362a";
  const nowHtml = now ? `<div class="wxnow">
      <div class="wxnow-main"><span class="wxnow-ic">${WX_ICON(now.weather_code)}</span><div><div class="wxnow-t">${R(now.temperature_2m)}°</div><div class="muted">${WX_DESC(now.weather_code)} · feels ${R(now.apparent_temperature)}°</div></div></div>
      <div class="wxnow-grid">
        <div><span class="muted">Wind</span><b>${arrow(now.wind_direction_10m)} ${R(now.wind_speed_10m)} km/h ${wxDir(now.wind_direction_10m)}</b>${now.wind_gusts_10m != null ? `<small class="muted">gusts ${R(now.wind_gusts_10m)}</small>` : ""}</div>
        <div><span class="muted">Humidity</span><b>${R(now.relative_humidity_2m)}%</b></div>
        <div><span class="muted">Delta T</span><b style="color:${dtC}">${dt == null ? "–" : (Math.round(dt * 10) / 10)}</b><small class="muted">${dt == null ? "" : dt < 2 ? "too low to spray" : dt <= 8 ? "good for spraying" : dt <= 10 ? "marginal" : "too high"}</small></div>
        <div><span class="muted">Rain now</span><b>${f1(now.precipitation)} mm</b></div>
      </div></div>` : "";
  const sel = wxModel === "all" ? avail : [[wxModel, (WX_MODELS.find(([m]) => m === wxModel) || [, "Best"])[1]]];
  const days = d.time.map((t, i) => {
    const p = d.precipitation_probability_max && d.precipitation_probability_max[i], dg = d.wind_direction_10m_dominant[i];
    return `<div class="wxday${i === 0 ? " today" : ""}">
      <div class="wxday-n">${dayName(t, i)}</div><div class="muted wxday-d">${new Date(t + "T12:00:00").toLocaleDateString("en-AU", { day: "numeric", month: "short" })}</div>
      <div class="wxday-ic">${WX_ICON(d.weather_code && d.weather_code[i])}</div>
      <div class="wxday-t"><span style="color:#d9362a">${R(d.temperature_2m_max[i])}°</span> <span style="color:#1565c0">${R(d.temperature_2m_min[i])}°</span></div>
      <div class="wxday-row">💨 ${arrow(dg)} <b>${R(d.wind_speed_10m_max[i])}</b> km/h ${wxDir(dg)}</div>
      ${d.wind_gusts_10m_max && d.wind_gusts_10m_max[i] != null ? `<div class="wxday-row muted">gusts ${R(d.wind_gusts_10m_max[i])}</div>` : ""}
      <div class="wxday-row">☔ <b style="color:${p >= 60 ? "#1565c0" : p >= 30 ? "#3f86cf" : "inherit"}">${p == null ? "–" : p + "%"}</b></div>
      ${sel.map(([m, l]) => `<div class="wxday-row wxmm"><b>${f1(WX.rain[m] && WX.rain[m][i])} mm</b>${sel.length > 1 ? ` <small class="muted">${esc(l)}</small>` : ""}</div>`).join("")}
    </div>`;
  }).join("");
  box.innerHTML = `<div class="card wxcard">
    <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:baseline"><b class="wxh">🌦️ Weather${WX.loc && WX.loc.name ? " · " + esc(WX.loc.name) : ""}</b><span class="muted" style="font-size:12px">${old ? "updating… " : ""}updated ${new Date(WX.at).toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" })}</span></div>
    ${nowHtml}
    <div class="wxdays-h"><b>Next 7 days</b><span class="muted wxswipe">swipe ›</span></div>
    <div class="wxdays">${days}</div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:8px"><span class="muted" style="font-size:13px">Rain mm from:</span>${avail.map(([m, l]) => `<button type="button" class="wxm${m === wxModel ? " on" : ""}" data-wxm="${m}">${esc(l)}</button>`).join("")}${avail.length > 1 ? `<button type="button" class="wxm${wxModel === "all" ? " on" : ""}" data-wxm="all">Compare all</button>` : ""}</div>
    <div class="muted" style="font-size:11px;margin-top:4px">Forecast from Open-Meteo. "Best" picks the most suitable model for the farm; BOM is the Bureau's ACCESS-G model.</div></div>`;
  box.querySelectorAll("[data-wxm]").forEach((b) => b.onclick = () => { wxModel = b.dataset.wxm; try { localStorage.setItem("gc_wxmodel", wxModel); } catch (e) {} drawForecast(); });
}
async function renderHome() {
  app.innerHTML = `<h1>G'day ${esc(me.name)}</h1><p class="muted">Everything for running Gunnadoo Grain, in one spot.</p>
    <div id="wxCard"></div><div id="bkNudge"></div><div id="dash"></div>
    <h2>Farm apps</h2><div class="tiles" id="tiles"></div><div id="dashGrain"></div>`;
  renderForecast();
  if (isAdmin()) lastBackup().then((b) => {
    const days = b ? Math.floor((Date.now() - b.at) / 864e5) : null;
    if (days != null && days < 30) return;
    const el = document.getElementById("bkNudge"); if (!el) return;
    el.innerHTML = `<a class="card" href="#/admin/backup" style="display:block;text-decoration:none;color:inherit;border-left:6px solid #e09b1a">💾 <b>${days == null ? "No backup yet" : `Last backup was ${days} days ago`}</b> – tap to download a fresh one.</a>`;
  });
  const builtIn = [
    { icon: "💬", title: "Ask the farm", desc: me.role === "admin" ? "Ask about loads, silos, contracts, money, machines and chemicals" : "Ask about loads, silos, machines, services and chemical labels", href: "ask.html" },
    { icon: "🌾", title: "Harvest Grain Tracker", desc: me.role === "admin" ? "Loads, contracts, payments and totals" : "Log loads into silos, bags and receival sites", href: "grain.html" },
    { icon: "🔧", title: "Gunnadoo Workshop", desc: me.role === "admin" ? "Machinery, services, parts, oils and costs" : "Machinery, service schedules, parts and manuals", href: "workshop.html" },
    { icon: "🧪", title: me.role === "admin" ? "Chemical Costs & Labels" : "Chemical Labels", desc: me.role === "admin" ? "Chemical spend, invoices and label facts" : "Label facts, rates and withholding periods", href: "chemicals.html" },
    { icon: "💧", title: "Spray Diary", desc: me.role === "family" ? "Spray records and withholding periods" : "Record every spray: paddock, mix, weather, withholding", href: "spray.html" },
    { icon: "🗺️", title: "Paddock maps", desc: "Paddocks on satellite with this season's crops, yields, gates and water points", href: "paddocks.html" },
    { icon: "🌧️", title: "Rain chart", desc: me.role === "family" ? "Rainfall at each gauge, deciles and past years" : "Record rain at each gauge, running totals and deciles vs Culcairn", href: "rain.html" },
  ];
  if (isAdmin()) builtIn.push({ icon: "📈", title: "Reports", desc: "Paddock gross margins and the year-end report for the accountant", href: "#/reports" });
  if (isAdmin()) builtIn.push({ icon: "⚙️", title: "Admin", desc: "People, logins, backup and homepage links", href: "#/admin" });

  let links = [];
  try {
    const q = isAdmin() ? query(collection(db, "tiles"))
                        : query(collection(db, "tiles"), where("roles", "array-contains", me.role));
    links = (await getDocs(q)).docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.order ?? 99) - (b.order ?? 99) || String(a.title).localeCompare(b.title));
  } catch (e) { console.error(e); }

  const linkTiles = links.map((t) => {
    const url = safeUrl(t.url);
    return `<a class="tile" href="${esc(url) || "#"}" target="_blank" rel="noopener">
      <span class="ico">${esc(t.icon || "🔗")}</span><h3>${esc(t.title)}</h3><p>${esc(t.desc || "")}</p>
      ${isAdmin() ? `<span><span class="badge">${(t.roles || []).map((r) => ROLE_LABEL[r]).join(" · ")}</span></span>` : ""}</a>`;
  }).join("");
  const builtTiles = builtIn.map((t) => `<a class="tile ${t.soon ? "soon" : ""}" href="${t.href}">
      <span class="ico">${t.icon}</span><h3>${esc(t.title)}</h3><p>${esc(t.desc)}</p>
      ${t.soon ? `<span><span class="badge">Coming soon</span></span>` : ""}</a>`).join("");
  document.getElementById("tiles").innerHTML = linkTiles + builtTiles;
  renderDash();
}

// ---------- at-a-glance dashboard ----------
const getAll = async (c) => (await getDocs(collection(db, c))).docs.map((d) => ({ id: d.id, ...d.data() }));
const getOne = async (c, id) => { const s = await getDoc(doc(db, c, id)); return s.exists() ? s.data() : null; };
const nf = (n, d = 0) => (n == null || !isFinite(n) ? "—" : Number(n).toLocaleString("en-AU", { minimumFractionDigits: d, maximumFractionDigits: d }));
const $m = (n) => "$" + nf(n, 0);
const dshort = (d) => new Date((d.length === 10 ? d + "T00:00:00" : d)).toLocaleDateString("en-AU", { day: "numeric", month: "short" });
async function renderDash() {
  const el = document.getElementById("dash"); if (!el) return;
  let F; try { F = await loadFarm(getAll, getOne, isAdmin()); } catch (e) { console.warn(e); return; }
  if (!document.getElementById("dash")) return;
  const g = grain(F), w = workshop(F), sp = spray(F), t = today(), yr = t.slice(0, 4);
  const inn = F.D.filter((d) => (d.date || "").startsWith(yr) && !d._out);
  const sum = (a) => a.reduce((x, d) => x + g.cleanT(d), 0);
  const tod = inn.filter((d) => d.date === t), byCrop = {}; inn.forEach((d) => (byCrop[d.crop] = (byCrop[d.crop] || 0) + g.cleanT(d)));
  const lv = g.levels().filter((x) => x.left > 0.005).sort((a, b) => (b.pct ?? -1) - (a.pct ?? -1));
  const cards = [];
  const gcards = [];
  if (lv.length) gcards.push(`<a class="dcard" href="grain.html#silo"><div class="dh">🛢 Silos & bags</div>
    <div class="dbig">${nf(lv.reduce((a, x) => a + x.left, 0), 0)} t <small>stored on farm</small></div>
    ${lv.slice(0, 4).map((x) => `<div class="dbar"><span>${esc(x.site)}${x.main ? ` <span class="dsm">${esc(x.main)}</span>` : ""}</span><span>${x.pct != null && !x.bag ? nf(x.pct, 0) + "%" : nf(x.left, 0) + " t"}</span>${x.pct != null ? `<i style="width:${Math.min(100, x.pct)}%;background:${x.bag ? "#1565c0" : x.pct >= 95 ? "#c62828" : x.pct >= 80 ? "#e09b1a" : "#2e7d32"}"></i>` : ""}</div>`).join("")}</a>`);
  if (F.machines.length) { const bad = w.due.filter((x) => x.s === "bad");
    cards.push(`<a class="dcard${w.problems.length ? " alert" : ""}" href="workshop.html"><div class="dh">🔧 Workshop</div>
    <div class="dbig">${w.problems.length} <small>open problem${w.problems.length === 1 ? "" : "s"}</small></div>
    <div>${bad.length ? `<b class="dred">${bad.length} service${bad.length > 1 ? "s" : ""} overdue</b> · ` : ""}${w.due.length - bad.length} due soon</div>
    <div class="dsm">${w.problems.slice(0, 2).map((l) => esc((F.machines.find((m) => m.id === l.machineId) || {}).name || "") + ": " + esc(l.title)).join("<br>")}</div>
    <div class="dsm">Pre-starts today: ${w.preToday.length}</div></a>`); }
  if (sp.active.length || F.jobs.length) cards.push(`<a class="dcard${sp.active.length ? " alert" : ""}" href="spray.html"><div class="dh">💧 Spraying</div>
    ${sp.active.length ? `<div class="dbig">${sp.active.length} <small>withholding period${sp.active.length > 1 ? "s" : ""} running</small></div>${sp.active.slice(0, 3).map((a) => `<div class="dsm">${esc(a.what)}: ${esc(a.pads.join(", "))} until ${dshort(a.until)}</div>`).join("")}`
      : `<div>No withholding periods running</div>`}<div class="dsm">${(() => { const n = F.jobs.filter((j) => (j.date || "") >= addD(t, -7)).length; return `${n} spray${n === 1 ? "" : "s"} in the last 7 days`; })()}</div></a>`);
  if (isAdmin()) {
    const sold = g.sales.filter((d) => g.saleOf(d) === "sold" && !d.paid);
    let owing = 0, over = 0, nOver = 0, nNo = 0;
    sold.forEach((d) => { const v = g.valueOf(d); if (v == null) { nNo++; return; } owing += v; const tm = g.termsOf(d); if (tm && g.dleft(g.dueOf(d.date, tm.n, tm.eow)) < 0) { over += v; nOver++; } });
    { const unsold = {}; g.levels().forEach((x) => { if (x.left > 0.005 && x.main) Object.entries(x.crops).forEach(([c, t]) => { if (t > 0.005) unsold[c] = (unsold[c] || 0) + t; }); });
      g.sales.filter((d) => g.saleOf(d) === "warehouse").forEach((d) => (unsold[d.crop] = (unsold[d.crop] || 0) + g.cleanT(d)));
      const ent = Object.entries(unsold).filter(([, t]) => t > 0.005); let v = 0, miss = 0; ent.forEach(([c, t]) => F.EST[c] != null ? (v += F.EST[c] * t) : miss++);
      if (ent.length) gcards.push(`<a class="dcard" href="grain.html#tot"><div class="dh">📦 Unsold grain</div><div class="dbig">${v ? $m(v) : "—"} <small>estimated value</small></div>
        <div class="dsm">${ent.map(([c, t]) => `${esc(c)} ${nf(t, 0)} t${F.EST[c] != null ? ` @ $${nf(F.EST[c])}` : ""}`).join(" · ")}</div>${miss ? `<div class="dsm">Put estimated $/t in Grain Tracker → Totals</div>` : ""}</a>`); }
    if (sold.length) gcards.push(`<a class="dcard${over ? " alert" : ""}" href="grain.html#con"><div class="dh">💰 Grain payments</div>
      <div class="dbig">${$m(owing)} <small>owing</small></div>
      ${over ? `<div><b class="dred">${$m(over)} overdue</b> (${nOver} load${nOver > 1 ? "s" : ""})</div>` : `<div>Nothing overdue ✓</div>`}
      ${nNo ? `<div class="dsm">${nNo} sold load${nNo > 1 ? "s have" : " has"} no price yet</div>` : ""}</a>`);
  }
  el.innerHTML = cards.length ? `<div class="dgrid">${cards.join("")}</div>` : "";
  const eg = document.getElementById("dashGrain");
  if (eg) eg.innerHTML = gcards.length ? `<h2>Grain</h2><div class="dgrid">${gcards.join("")}</div>` : "";
}
const addD = (d, n) => { const x = new Date(d + "T00:00:00"); x.setDate(x.getDate() + n); return x.toLocaleDateString("en-CA"); };

// ---------- reports (admin): paddock gross margins + year-end report for the accountant ----------
const loadScript = (src) => new Promise((ok, bad) => { if (document.querySelector(`script[src="${src}"]`)) return ok(); const x = document.createElement("script"); x.src = src; x.onload = ok; x.onerror = () => bad(new Error(src)); document.head.appendChild(x); });
async function pdfLib() { if (!window.jspdf) await loadScript("https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js"); if (!window.jspdf.jsPDF.API.autoTable) await loadScript("https://cdn.jsdelivr.net/npm/jspdf-autotable@3.8.4/dist/jspdf.plugin.autotable.min.js"); return window.jspdf.jsPDF; }
const saveBlob = (name, blob) => { const u = URL.createObjectURL(blob), a = document.createElement("a"); a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 8000); };
const $2 = (n) => n == null || !isFinite(n) ? "—" : (n < 0 ? "-$" : "$") + Math.abs(n).toLocaleString("en-AU", { minimumFractionDigits: 0, maximumFractionDigits: 0 });
let RF = null;
async function renderReports() {
  app.innerHTML = `<a class="back" href="#/">← Home</a><h1>Reports</h1>
  <nav class="tabs"><a href="#/reports" id="rtGm" class="on">Paddock gross margins</a><a href="#/reports" id="rtFy">Year-end report</a></nav>
  <div id="repBody"><p class="muted">Loading the farm's numbers…</p></div>`;
  RF = await loadFarm(getAll, getOne, true);
  RF.chemsLoaded = true;
  const show = (k) => { document.getElementById("rtGm").classList.toggle("on", k === "gm"); document.getElementById("rtFy").classList.toggle("on", k === "fy"); k === "gm" ? reportGM() : reportFY(); };
  document.getElementById("rtGm").onclick = (e) => { e.preventDefault(); show("gm"); };
  document.getElementById("rtFy").onclick = (e) => { e.preventDefault(); show("fy"); };
  show("gm");
}
function gmData(F, Y, incMach) {
  const g = grain(F), sp = spray(F), w = workshop(F), L = F.L || {};
  const crops = {}, pads = new Set();
  const cropOf = (p) => ((F.PC[Y] || {})[p] || {}).crop || ((L.pcrops || {})[Y] || {})[p] || "";
  F.D.filter((d) => (d.date || "").startsWith(Y) && d.paddock).forEach((d) => pads.add(d.paddock));
  Object.keys(F.PC[Y] || {}).forEach((p) => pads.add(p));
  F.jobs.filter((j) => (j.date || "").startsWith(Y)).forEach((j) => (j.paddocks || []).forEach((p) => pads.add(p)));
  // average sold $/t per crop this season, used to value grain not yet sold (estimate)
  const avg = {}; F.D.filter((d) => (d.date || "").startsWith(Y)).forEach((d) => { if (g.saleOf(d) !== "sold") return; const v = g.valueOf(d); if (v == null) return; const a = (avg[d.crop] = avg[d.crop] || { v: 0, t: 0 }); a.v += v; a.t += g.cleanT(d); });
  const haOf = (p) => { const v = Number(F.PA[p]); return v > 0 ? v : null; };
  const totHa = [...pads].reduce((a, p) => a + (haOf(p) || 0), 0);
  const mach = F.logs.filter((l) => (l.date || "").startsWith(Y)).reduce((a, l) => a + w.logCost(l), 0), machHa = incMach && totHa ? mach / totHa : 0;
  const other = (F.GM[Y] || {});
  const rows = [...pads].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((p) => {
    const ls = F.D.filter((d) => d.paddock === p && (d.date || "").startsWith(Y)), t = ls.reduce((a, d) => a + g.cleanT(d), 0);
    let inc = 0, est = false; ls.forEach((d) => { const v = g.saleOf(d) === "sold" ? g.valueOf(d) : null; if (v != null) inc += v; else { const e = F.EST[d.crop], a = avg[d.crop]; if (e != null) { inc += e * g.cleanT(d); est = true; } else if (a && a.t) { inc += a.v / a.t * g.cleanT(d); est = true; } } });
    const crop = cropOf(p) || [...new Set(ls.map((d) => d.crop))].join(" / "), ha = haOf(p);
    let chem = 0; F.jobs.filter((j) => (j.date || "").startsWith(Y) && (j.paddocks || []).includes(p)).forEach((j) => { const tot = (j.paddocks || []).reduce((a, q) => a + (haOf(q) || 0), 0), own = j.padHa && j.areaHa ? Number(j.padHa[p]) : NaN, share = isFinite(own) ? own / j.areaHa : tot && ha ? ha / tot : 1 / (j.paddocks || [1]).length; chem += sp.jobCost(j) * share; });
    const oth = ha && num0(other[crop]) ? num0(other[crop]) * ha : 0, mc = ha ? machHa * ha : 0, gm = inc - chem - oth - mc;
    return { p, crop, ha, t, inc, est, chem, oth, mc, gm };
  });
  return { rows, mach, machHa, totHa, crops: [...new Set(rows.map((r) => r.crop).filter(Boolean))] };
}
const num0 = (v) => { const n = Number(v); return isFinite(n) && v !== "" && v != null ? n : null; };
function reportGM() {
  const F = RF, ys = [...new Set([...F.D.map((d) => (d.date || "").slice(0, 4)), ...F.jobs.map((j) => (j.date || "").slice(0, 4)), today().slice(0, 4)])].filter(Boolean).sort().reverse();
  const body = document.getElementById("repBody");
  body.innerHTML = `<div class="card"><div class="grid2"><div><label>Season</label><select id="gmY">${ys.map((y) => `<option>${y}</option>`).join("")}</select></div>
    <div><label>&nbsp;</label><label style="display:flex;gap:8px;align-items:center;font-weight:600"><input type="checkbox" id="gmM" checked style="width:auto"> Spread machinery repairs &amp; maintenance across the hectares</label></div></div>
    <p class="muted" style="margin:6px 0 0">Income = sold grain at its price (after spreads, oil and admix) plus grain not sold yet at your estimated $/t from the Grain Tracker's Totals tab, or this season's average sold price if there's no estimate (<b>est.</b>). Costs = chemicals from the Spray Diary, your "other costs" per hectare below, and (if ticked) the Workshop's repairs &amp; maintenance spread evenly per hectare. Fertiliser, seed, fuel, freight and contractors only count if you put them in "other costs".</p></div>
    <div id="gmOut"></div>`;
  const draw = () => {
    const Y = document.getElementById("gmY").value, D = gmData(F, Y, document.getElementById("gmM").checked);
    const tot = D.rows.reduce((a, r) => ({ ha: a.ha + (r.ha || 0), t: a.t + r.t, inc: a.inc + r.inc, chem: a.chem + r.chem, oth: a.oth + r.oth, mc: a.mc + r.mc, gm: a.gm + r.gm }), { ha: 0, t: 0, inc: 0, chem: 0, oth: 0, mc: 0, gm: 0 });
    const ph = (v, ha) => ha ? `<div class="muted" style="font-size:.8rem">${$2(v / ha)}/ha</div>` : "";
    document.getElementById("gmOut").innerHTML = D.rows.length ? `<div class="card" style="overflow-x:auto"><table class="rt"><thead><tr><th>Paddock</th><th>Crop</th><th class="r">Ha</th><th class="r">t/ha</th><th class="r">Income</th><th class="r">Chemicals</th><th class="r">Other</th><th class="r">Machinery</th><th class="r">Gross margin</th></tr></thead><tbody>
      ${D.rows.map((r) => `<tr><td><b>${esc(r.p)}</b></td><td>${esc(r.crop)}</td><td class="r">${r.ha ? nf(r.ha, 0) : "<span class='err'>?</span>"}</td><td class="r">${r.ha && r.t ? nf(r.t / r.ha, 2) : "—"}</td>
        <td class="r">${$2(r.inc)}${r.est ? " <span class='muted'>est.</span>" : ""}${ph(r.inc, r.ha)}</td><td class="r">${$2(r.chem)}${ph(r.chem, r.ha)}</td><td class="r">${$2(r.oth)}</td><td class="r">${$2(r.mc)}</td>
        <td class="r"><b style="color:${r.gm < 0 ? "#c62828" : "inherit"}">${$2(r.gm)}</b>${ph(r.gm, r.ha)}</td></tr>`).join("")}
      <tr style="font-weight:800"><td>Whole farm</td><td></td><td class="r">${nf(tot.ha, 0)}</td><td class="r">${tot.ha ? nf(tot.t / tot.ha, 2) : "—"}</td><td class="r">${$2(tot.inc)}</td><td class="r">${$2(tot.chem)}</td><td class="r">${$2(tot.oth)}</td><td class="r">${$2(tot.mc)}</td><td class="r">${$2(tot.gm)}${ph(tot.gm, tot.ha)}</td></tr></tbody></table>
      ${D.rows.some((r) => !r.ha) ? `<p class="muted">Paddocks marked <b>?</b> have no hectares yet. Add them in the Grain Tracker (Totals → Farms &amp; paddocks).</p>` : ""}
      <p class="muted">Machinery R&amp;M logged in ${esc(Y)}: ${$2(D.mach)}${D.machHa ? ` = ${$2(D.machHa)}/ha over ${nf(D.totHa, 0)} ha` : ""}.</p></div>
      <div class="card"><h3 style="margin-top:0">Other costs per hectare (${esc(Y)})</h3><p class="muted" style="margin-top:0">Seed, fertiliser, fuel, freight, contractors, insurance: anything not in the Spray Diary. Put a total $/ha for each crop.</p>
      <div class="grid2">${D.crops.map((c) => `<div><label>${esc(c)} $/ha</label><input type="number" step="1" inputmode="decimal" data-oc="${esc(c)}" value="${esc((F.GM[Y] || {})[c] ?? "")}"></div>`).join("")}</div></div>
      <div class="row"><button class="btn" id="gmPdf">⬇ PDF</button><button class="btn ghost" id="gmCsv">⬇ Spreadsheet (CSV)</button></div>`
      : `<div class="card muted">No paddock data for ${esc(Y)} yet.</div>`;
    document.querySelectorAll("[data-oc]").forEach((i) => i.onchange = async () => { const next = { ...(F.GM || {}) }; next[Y] = { ...(next[Y] || {}) }; const v = num0(i.value); if (v == null) delete next[Y][i.dataset.oc]; else next[Y][i.dataset.oc] = v;
      try { await setDoc(doc(db, "grain_pricing", "gm"), { years: next }); F.GM = next; draw(); toast("Saved"); } catch (e) { toast("Couldn't save – " + friendlyError(e)); } });
    const cols = ["Paddock", "Crop", "Ha", "t/ha", "Income", "Chemicals", "Other", "Machinery", "Gross margin", "GM $/ha"];
    const rowsOut = D.rows.map((r) => [r.p, r.crop, r.ha ? nf(r.ha, 1) : "", r.ha && r.t ? nf(r.t / r.ha, 2) : "", $2(r.inc) + (r.est ? " est." : ""), $2(r.chem), $2(r.oth), $2(r.mc), $2(r.gm), r.ha ? $2(r.gm / r.ha) : ""]);
    const g1 = document.getElementById("gmPdf"); if (g1) g1.onclick = async () => { try { const J = await pdfLib(), d = new J({ orientation: "landscape", unit: "mm", format: "a4" });
      d.setFontSize(15); d.setFont(undefined, "bold"); d.text(`Gunnadoo Grain – paddock gross margins ${Y}`, 14, 15); d.setFontSize(9); d.setFont(undefined, "normal");
      d.text(`Printed ${new Date().toLocaleDateString("en-AU")} · ex GST · est. = grain not sold yet valued at this season's average sold price`, 14, 21);
      d.autoTable({ startY: 25, head: [cols], body: [...rowsOut, ["Whole farm", "", nf(tot.ha, 1), tot.ha ? nf(tot.t / tot.ha, 2) : "", $2(tot.inc), $2(tot.chem), $2(tot.oth), $2(tot.mc), $2(tot.gm), tot.ha ? $2(tot.gm / tot.ha) : ""]], headStyles: { fillColor: [57, 147, 142] }, styles: { fontSize: 9 } });
      saveBlob(`Gunnadoo gross margins ${Y}.pdf`, d.output("blob")); } catch (e) { toast("Couldn't make the PDF – check your signal"); } };
    const g2 = document.getElementById("gmCsv"); if (g2) g2.onclick = () => saveBlob(`Gunnadoo gross margins ${Y}.csv`, new Blob([[cols, ...rowsOut].map((r) => r.map((x) => `"${String(x).replace(/"/g, '""')}"`).join(",")).join("\n")], { type: "text/csv" }));
  };
  document.getElementById("gmY").onchange = draw; document.getElementById("gmM").onchange = draw; draw();
}
function fyOf(d) { const y = +d.slice(0, 4), m = +d.slice(5, 7); return m >= 7 ? y : y - 1; }
function reportFY() {
  const F = RF, g = grain(F), w = workshop(F), sp = spray(F), cur = fyOf(today());
  const body = document.getElementById("repBody");
  body.innerHTML = `<div class="card"><label>Financial year</label><select id="fyY">${[cur, cur - 1, cur - 2].map((y) => `<option value="${y}">1 July ${y} – 30 June ${y + 1}</option>`).join("")}</select>
    <p class="muted" style="margin:6px 0 0">A summary to hand to the accountant: grain sold by NGR, money received and still owing, grain on hand at 30 June, chemical purchases and machinery repairs. All ex GST. It's a summary from the app's records, not a tax return. Check it against your invoices and bank statements.</p></div><div id="fyOut"></div>`;
  const draw = () => {
    const y = +document.getElementById("fyY").value, a = `${y}-07-01`, b = `${y + 1}-06-30`, inFY = (d) => d && d >= a && d <= b;
    const ngrName = (no) => { const n = F.NG.find((x) => x.no === no); return no ? (n && n.name ? `${n.name} (${no})` : no) : "No NGR"; };
    const sold = g.sales.filter((d) => inFY(d.date) && g.saleOf(d) === "sold"), byN = {};
    sold.forEach((d) => { const k = ngrName(d.ngr) + "|" + d.crop, x = (byN[k] = byN[k] || { t: 0, v: 0, paid: 0, owe: 0, np: 0 }), v = g.valueOf(d); x.t += g.cleanT(d); if (v == null) { x.np++; return; } x.v += v; d.paid ? (x.paid += v) : (x.owe += v); });
    const wh = g.sales.filter((d) => d.date && d.date <= b && g.saleOf(d) !== "sold"), whC = {}; wh.forEach((d) => (whC[d.crop] = (whC[d.crop] || 0) + g.cleanT(d)));
    const farm = {}; F.D.filter((d) => g.onFarm(d) && !d._out && d.date && d.date <= b).forEach((d) => (farm[d.crop] = (farm[d.crop] || 0) + g.cleanT(d))); F.O.filter((o) => o.date && o.date <= b && o.kind !== "transfer").forEach((o) => (farm[o.crop] = (farm[o.crop] || 0) - g.cleanT(o)));
    const pu = F.purch.filter((p) => inFY(p.date)), pB = {}; pu.forEach((p) => { const k = (F.chems || {})[p.productId] || p.productId; pB[k] = (pB[k] || 0) + (+p.totalExGst || 0); });
    const undated = F.purch.filter((p) => !p.date).length;
    const ws = {}; F.logs.filter((l) => inFY(l.date)).forEach((l) => { const c = w.logCost(l); if (!c) return; const k = (F.machines.find((m) => m.id === l.machineId) || {}).name || "?"; ws[k] = (ws[k] || 0) + c; });
    const sprayUsed = F.jobs.filter((j) => inFY(j.date)).reduce((s2, j) => s2 + sp.jobCost(j), 0);
    const S = { sales: Object.entries(byN).sort(), wh: Object.entries(whC).filter(([, t]) => t > 0.05), farm: Object.entries(farm).filter(([, t]) => t > 0.05), chem: Object.entries(pB).sort((p, q) => q[1] - p[1]), ws: Object.entries(ws).sort((p, q) => q[1] - p[1]) };
    const tot = (arr, i) => arr.reduce((s2, r) => s2 + r[1][i], 0);
    const sT = { t: S.sales.reduce((s2, [, x]) => s2 + x.t, 0), v: S.sales.reduce((s2, [, x]) => s2 + x.v, 0), paid: S.sales.reduce((s2, [, x]) => s2 + x.paid, 0), owe: S.sales.reduce((s2, [, x]) => s2 + x.owe, 0), np: S.sales.reduce((s2, [, x]) => s2 + x.np, 0) };
    const chemT = S.chem.reduce((s2, r) => s2 + r[1], 0), wsT = S.ws.reduce((s2, r) => s2 + r[1], 0);
    document.getElementById("fyOut").innerHTML = `<div class="card" style="overflow-x:auto"><h3 style="margin-top:0">Grain sold</h3>${S.sales.length ? `<table class="rt"><thead><tr><th>NGR</th><th>Crop</th><th class="r">Tonnes</th><th class="r">Value</th><th class="r">Received</th><th class="r">Still owing</th></tr></thead><tbody>
      ${S.sales.map(([k, x]) => `<tr><td>${esc(k.split("|")[0])}</td><td>${esc(k.split("|")[1])}</td><td class="r">${nf(x.t, 2)}</td><td class="r">${$2(x.v)}${x.np ? ` <span class="muted">(+${x.np} unpriced)</span>` : ""}</td><td class="r">${$2(x.paid)}</td><td class="r">${$2(x.owe)}</td></tr>`).join("")}
      <tr style="font-weight:800"><td>Total</td><td></td><td class="r">${nf(sT.t, 2)}</td><td class="r">${$2(sT.v)}</td><td class="r">${$2(sT.paid)}</td><td class="r">${$2(sT.owe)}</td></tr></tbody></table>` : `<p class="muted">No grain sold in this year.</p>`}
      <p class="muted">"Received" means marked paid in the Grain Tracker. Value is after spreads, oil and admix, before levies and freight unless your prices already allow for them.</p></div>
      <div class="card"><h3 style="margin-top:0">Grain on hand at 30 June ${y + 1}</h3>${S.farm.length || S.wh.length ? `${S.farm.map(([c, t]) => `<div>${esc(c)} on farm: <b>${nf(t, 1)} t</b>${F.EST[c] != null ? ` ≈ ${$2(F.EST[c] * t)} at your estimate of $${nf(F.EST[c])}/t` : ""}</div>`).join("")}${S.wh.map(([c, t]) => `<div>${esc(c)} warehoused (not sold): <b>${nf(t, 1)} t</b>${F.EST[c] != null ? ` ≈ ${$2(F.EST[c] * t)}` : ""}</div>`).join("")}` : `<p class="muted">None.</p>`}</div>
      <div class="card" style="overflow-x:auto"><h3 style="margin-top:0">Chemical purchases</h3>${S.chem.length ? `<table class="rt"><tbody>${S.chem.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="r">${$2(v)}</td></tr>`).join("")}<tr style="font-weight:800"><td>Total</td><td class="r">${$2(chemT)}</td></tr></tbody></table>` : `<p class="muted">No dated purchases in this year.</p>`}
      ${undated ? `<p class="muted">${undated} purchase${undated > 1 ? "s have" : " has"} no date (opening stock or season totals), so ${undated > 1 ? "they aren't" : "it isn't"} counted here.</p>` : ""}<p class="muted">Chemicals applied in the Spray Diary this year cost about ${$2(sprayUsed)}.</p></div>
      <div class="card" style="overflow-x:auto"><h3 style="margin-top:0">Machinery repairs &amp; maintenance (parts &amp; oils logged)</h3>${S.ws.length ? `<table class="rt"><tbody>${S.ws.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="r">${$2(v)}</td></tr>`).join("")}<tr style="font-weight:800"><td>Total</td><td class="r">${$2(wsT)}</td></tr></tbody></table>` : `<p class="muted">No priced jobs in this year.</p>`}</div>
      <div class="row"><button class="btn" id="fyPdf">⬇ PDF for the accountant</button></div>`;
    document.getElementById("fyPdf").onclick = async () => { try { const J = await pdfLib(), d = new J({ unit: "mm", format: "a4" }), H = { headStyles: { fillColor: [57, 147, 142] }, styles: { fontSize: 9 } };
      d.setFontSize(15); d.setFont(undefined, "bold"); d.text(`Gunnadoo Grain – year-end summary`, 14, 15); d.setFontSize(10); d.setFont(undefined, "normal");
      d.text(`Financial year 1 July ${y} – 30 June ${y + 1} · all figures ex GST · printed ${new Date().toLocaleDateString("en-AU")}`, 14, 21);
      const sec = (t) => { const yy = (d.lastAutoTable ? d.lastAutoTable.finalY : 22) + 9; d.setFontSize(12); d.setFont(undefined, "bold"); d.text(t, 14, yy); d.setFont(undefined, "normal"); return yy + 2; };
      d.autoTable({ ...H, startY: sec("Grain sold"), head: [["NGR", "Crop", "Tonnes", "Value", "Received", "Still owing"]], body: [...S.sales.map(([k, x]) => [k.split("|")[0], k.split("|")[1], nf(x.t, 2), $2(x.v) + (x.np ? ` (+${x.np} unpriced)` : ""), $2(x.paid), $2(x.owe)]), ["Total", "", nf(sT.t, 2), $2(sT.v), $2(sT.paid), $2(sT.owe)]] });
      d.autoTable({ ...H, startY: sec(`Grain on hand at 30 June ${y + 1}`), head: [["Crop", "Where", "Tonnes", "Est. value"]], body: [...S.farm.map(([c, t]) => [c, "On farm", nf(t, 1), F.EST[c] != null ? $2(F.EST[c] * t) : ""]), ...S.wh.map(([c, t]) => [c, "Warehoused, not sold", nf(t, 1), F.EST[c] != null ? $2(F.EST[c] * t) : ""])] });
      d.autoTable({ ...H, startY: sec("Chemical purchases"), head: [["Product", "Total ex GST"]], body: [...S.chem.map(([k, v]) => [k, $2(v)]), ["Total", $2(chemT)]] });
      d.autoTable({ ...H, startY: sec("Machinery repairs & maintenance (parts & oils logged)"), head: [["Machine", "Total ex GST"]], body: [...S.ws.map(([k, v]) => [k, $2(v)]), ["Total", $2(wsT)]] });
      const yy = d.lastAutoTable.finalY + 8; d.setFontSize(8); d.text(d.splitTextToSize("Summary from the Gunnadoo Command Centre records. 'Received' = marked paid. Undated chemical purchases (opening stock / season totals) are not included. Check against invoices and bank statements.", 180), 14, yy);
      saveBlob(`Gunnadoo year-end ${y}-${String(y + 1).slice(2)}.pdf`, d.output("blob")); } catch (e) { console.error(e); toast("Couldn't make the PDF – check your signal"); } };
  };
  document.getElementById("fyY").onchange = draw; draw();
}

// ---------- machinery ----------
async function renderMachines() {
  app.innerHTML = `<a class="back" href="#/">← Home</a>
  <div class="item"><h1>Machinery</h1>${canWork() ? `<button class="btn" id="addM">+ Add machine</button>` : ""}</div>
  <p class="muted">Tap a machine for its service history, parts links and manuals.</p>
  <div class="list" id="mList"><p class="muted">Loading…</p></div>`;
  if (canWork()) document.getElementById("addM").onclick = () => machineDialog();
  const snap = await getDocs(query(collection(db, "machines"), orderBy("name")));
  const list = document.getElementById("mList");
  if (snap.empty) { list.innerHTML = `<div class="card muted">No machines yet. ${canWork() ? "Add your first one above." : ""}</div>`; return; }
  list.innerHTML = snap.docs.map((d) => {
    const m = d.data();
    const sub = [m.make, m.model, m.year].filter(Boolean).join(" · ");
    return `<a class="card item" href="#/machines/${d.id}" style="text-decoration:none;color:inherit">
      <div><h3>${esc(m.name)}</h3><span class="muted">${esc(sub)}</span></div>
      <span class="muted">${m.hours ? esc(m.hours) + " hrs" : ""}</span></a>`;
  }).join("");
}

function machineDialog(existing, id) {
  const m = existing || {};
  const linksText = (m.links || []).map((l) => `${l.label} | ${l.url}`).join("\n");
  const dlg = document.createElement("dialog");
  dlg.innerHTML = `<form method="dialog">
    <h2 style="margin-top:0">${id ? "Edit machine" : "Add machine"}</h2>
    <label>Name (what you call it)</label><input name="name" required value="${esc(m.name)}" placeholder="e.g. Volvo truck, Big tractor">
    <div class="grid2">
      <div><label>Make</label><input name="make" value="${esc(m.make)}"></div>
      <div><label>Model</label><input name="model" value="${esc(m.model)}"></div>
      <div><label>Year</label><input name="year" value="${esc(m.year)}"></div>
      <div><label>Serial / VIN</label><input name="serial" value="${esc(m.serial)}"></div>
      <div><label>Current hours / km</label><input name="hours" value="${esc(m.hours)}"></div>
      <div><label>Rego</label><input name="rego" value="${esc(m.rego)}"></div>
    </div>
    <label>Manuals & parts links — one per line as: Label | https://link</label>
    <textarea name="links" placeholder="Workshop manual | https://onedrive.live.com/...&#10;Air filter (dealer) | https://...">${esc(linksText)}</textarea>
    <label>Notes (oil types, filter part numbers, quirks)</label><textarea name="notes">${esc(m.notes)}</textarea>
    <p class="err" id="mErr"></p>
    <div class="row" style="justify-content:flex-end;margin-top:8px">
      <button class="btn ghost" value="cancel" formnovalidate>Cancel</button><button class="btn" value="save">Save</button>
    </div></form>`;
  document.body.appendChild(dlg); dlg.showModal();
  dlg.addEventListener("close", () => dlg.remove());
  dlg.querySelector("form").onsubmit = async (e) => {
    if (e.submitter?.value !== "save") return;
    e.preventDefault();
    const f = new FormData(e.target);
    const links = String(f.get("links") || "").split("\n").map((line) => {
      const [label, ...rest] = line.split("|");
      const url = safeUrl(rest.join("|"));
      return url ? { label: label.trim() || "Link", url } : null;
    }).filter(Boolean);
    const data = { name: f.get("name").trim(), make: f.get("make").trim(), model: f.get("model").trim(),
      year: f.get("year").trim(), serial: f.get("serial").trim(), hours: f.get("hours").trim(),
      rego: f.get("rego").trim(), notes: f.get("notes").trim(), links, updated: serverTimestamp() };
    try {
      if (id) await updateDoc(doc(db, "machines", id), data);
      else { const r = await addDoc(collection(db, "machines"), data); id = r.id; }
      dlg.close(); toast("Saved"); location.hash = `#/machines/${id}`; route();
    } catch (ex) { dlg.querySelector("#mErr").textContent = friendlyError(ex); }
  };
}

async function renderMachine(id) {
  const snap = await getDoc(doc(db, "machines", id));
  if (!snap.exists()) { app.innerHTML = `<a class="back" href="#/machines">← Machinery</a><p>Machine not found.</p>`; return; }
  const m = snap.data();
  const facts = [["Make", m.make], ["Model", m.model], ["Year", m.year], ["Serial / VIN", m.serial],
    ["Hours / km", m.hours], ["Rego", m.rego]].filter(([, v]) => v);
  app.innerHTML = `<a class="back" href="#/machines">← Machinery</a>
  <div class="item"><h1>${esc(m.name)}</h1>
    <div class="row">${canWork() ? `<button class="btn ghost small" id="editM">Edit</button>` : ""}
    ${isAdmin() ? `<button class="btn danger small" id="delM">Delete</button>` : ""}</div></div>
  <div class="card"><div class="grid2">${facts.map(([k, v]) => `<div><span class="muted" style="font-size:.8rem">${k}</span><div>${esc(v)}</div></div>`).join("") || `<p class="muted">No details yet.</p>`}</div>
  ${m.notes ? `<p style="white-space:pre-wrap;margin-bottom:0">${esc(m.notes)}</p>` : ""}</div>
  <h2>Manuals & parts</h2>
  <div class="card">${(m.links || []).length ? `<ul style="margin:0;padding-left:18px">${m.links.map((l) =>
    `<li><a href="${esc(safeUrl(l.url))}" target="_blank" rel="noopener">${esc(l.label)}</a></li>`).join("")}</ul>` :
    `<p class="muted" style="margin:0">No links yet.${canWork() ? " Use Edit to add manual and parts links." : ""}</p>`}</div>
  <div class="item"><h2>Service history</h2>${canWork() ? `<button class="btn small" id="addS">+ Add service</button>` : ""}</div>
  <div class="card scroll-x" id="sList"><p class="muted">Loading…</p></div>`;
  if (canWork()) {
    document.getElementById("editM").onclick = () => machineDialog(m, id);
    document.getElementById("addS").onclick = () => serviceDialog(id);
  }
  if (isAdmin()) document.getElementById("delM").onclick = async () => {
    if (!confirm(`Delete ${m.name}? Its service records will stay in the database but won't show here.`)) return;
    await deleteDoc(doc(db, "machines", id)); toast("Deleted"); location.hash = "#/machines";
  };
  const ss = await getDocs(query(collection(db, "machines", id, "services"), orderBy("date", "desc")));
  const box = document.getElementById("sList");
  if (ss.empty) { box.innerHTML = `<p class="muted" style="margin:0">No service records yet.</p>`; return; }
  box.innerHTML = `<table class="table"><thead><tr><th>Date</th><th>Hrs/km</th><th>Work done</th><th>Parts used</th><th>By</th>${isAdmin() ? "<th></th>" : ""}</tr></thead><tbody>
    ${ss.docs.map((d) => { const s = d.data(); return `<tr><td>${esc(fmtDate(s.date))}</td><td>${esc(s.hours)}</td>
      <td style="white-space:pre-wrap">${esc(s.work)}</td><td style="white-space:pre-wrap">${esc(s.parts)}</td><td>${esc(s.by)}</td>
      ${isAdmin() ? `<td><button class="btn danger small" data-del="${d.id}">✕</button></td>` : ""}</tr>`; }).join("")}
  </tbody></table>`;
  box.querySelectorAll("[data-del]").forEach((b) => (b.onclick = async () => {
    if (!confirm("Delete this service record?")) return;
    await deleteDoc(doc(db, "machines", id, "services", b.dataset.del)); toast("Deleted"); route();
  }));
}

function serviceDialog(machineId) {
  const dlg = document.createElement("dialog");
  const today = new Date().toLocaleDateString("en-CA");
  dlg.innerHTML = `<form method="dialog"><h2 style="margin-top:0">Add service record</h2>
    <div class="grid2"><div><label>Date</label><input type="date" name="date" required value="${today}"></div>
    <div><label>Hours / km at service</label><input name="hours"></div></div>
    <label>Work done</label><textarea name="work" required placeholder="e.g. Engine oil + filter, greased all points"></textarea>
    <label>Parts used (part numbers)</label><textarea name="parts"></textarea>
    <label>Done by</label><input name="by" value="${esc(me.name)}">
    <p class="err" id="sErr"></p>
    <div class="row" style="justify-content:flex-end;margin-top:8px">
      <button class="btn ghost" value="cancel" formnovalidate>Cancel</button><button class="btn" value="save">Save</button></div></form>`;
  document.body.appendChild(dlg); dlg.showModal();
  dlg.addEventListener("close", () => dlg.remove());
  dlg.querySelector("form").onsubmit = async (e) => {
    if (e.submitter?.value !== "save") return;
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      await addDoc(collection(db, "machines", machineId, "services"), {
        date: f.get("date"), hours: f.get("hours").trim(), work: f.get("work").trim(),
        parts: f.get("parts").trim(), by: f.get("by").trim(), addedBy: me.uid, created: serverTimestamp() });
      if (f.get("hours").trim()) await updateDoc(doc(db, "machines", machineId), { hours: f.get("hours").trim() });
      dlg.close(); toast("Service saved"); route();
    } catch (ex) { dlg.querySelector("#sErr").textContent = friendlyError(ex); }
  };
}

// ---------- admin ----------
async function renderAdmin(tab) {
  app.innerHTML = `<a class="back" href="#/">← Home</a><h1>Admin</h1>
  <nav class="tabs"><a href="#/admin/people" class="${tab === "people" ? "on" : ""}">People & logins</a>
  <a href="#/admin/links" class="${tab === "links" ? "on" : ""}">Homepage links</a>
  <a href="#/admin/backup" class="${tab === "backup" ? "on" : ""}">Backup</a>
  <a href="#/admin/import" class="${tab === "import" ? "on" : ""}">Import / restore</a></nav><div id="adminBody"></div>`;
  if (tab === "import") return adminImport();
  if (tab === "backup") return adminBackup();
  return tab === "links" ? adminLinks() : adminPeople();
}

async function adminPeople() {
  const body = document.getElementById("adminBody");
  body.innerHTML = `<div class="card"><h3>Add a person</h3>
    <p class="muted" style="margin-top:0">Add their email here, then tell them to open the site, tap <b>First time here?</b> and set their own password.</p>
    <form id="invForm"><div class="grid2">
      <div><label>Name</label><input name="name" required></div>
      <div><label>Email</label><input name="email" type="email" required></div></div>
      <label>Access level</label><select name="role">
        <option value="staff">Staff — machinery (can add records) + links you allow</option>
        <option value="family">Family — view only + links you allow</option>
        <option value="admin">Admin — everything</option></select>
      <p class="err" id="invErr"></p><button class="btn">Add person</button></form></div>
    <h2>Everyone with access</h2><div class="card scroll-x" id="pList"><p class="muted">Loading…</p></div>`;
  document.getElementById("invForm").onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const email = lower(f.get("email"));
    try {
      await setDoc(doc(db, "invites", email), { name: f.get("name").trim(), role: f.get("role"), invitedBy: me.email, at: serverTimestamp() });
      await adminPeople();
      inviteDialog(f.get("name").trim(), email);
    } catch (ex) { document.getElementById("invErr").textContent = friendlyError(ex); }
  };
  const [inv, users] = await Promise.all([getDocs(collection(db, "invites")), getDocs(collection(db, "users"))]);
  const byEmail = {};
  inv.docs.forEach((d) => (byEmail[d.id] = { email: d.id, name: d.data().name, role: d.data().role, invited: true }));
  users.docs.forEach((d) => { const u = d.data(); byEmail[u.email] = { ...(byEmail[u.email] || {}), ...u, uid: d.id, joined: true }; });
  OWNER_EMAILS.map(lower).forEach((e) => (byEmail[e] = { ...(byEmail[e] || { email: e, name: e }), role: "admin", owner: true }));
  const rows = Object.values(byEmail).sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role) || String(a.name).localeCompare(b.name));
  document.getElementById("pList").innerHTML = `<table class="table"><thead><tr><th>Name</th><th>Email</th><th>Access</th><th>Status</th><th></th></tr></thead><tbody>
  ${rows.map((p) => `<tr><td>${esc(p.name)}</td><td>${esc(p.email)}</td>
    <td>${p.owner ? "Admin (owner)" : `<select data-role="${esc(p.email)}" style="width:auto;padding:4px 8px">
      ${ROLES.map((r) => `<option value="${r}" ${p.role === r ? "selected" : ""}>${ROLE_LABEL[r]}</option>`).join("")}</select>`}</td>
    <td>${p.joined ? "Active" : `<span class="badge">Waiting to sign up</span>`}</td>
    <td><div class="row" style="flex-wrap:nowrap">${!p.owner && !p.joined ? `<button class="btn ghost small" data-inv="${esc(p.email)}">Send invite</button>` : ""}${p.owner ? "" : `<button class="btn danger small" data-rm="${esc(p.email)}">Remove</button>`}</div></td></tr>`).join("")}
  </tbody></table>`;
  const find = (email) => byEmail[email];
  document.querySelectorAll("[data-role]").forEach((s) => (s.onchange = async () => {
    const p = find(s.dataset.role);
    try {
      if (p.invited) await updateDoc(doc(db, "invites", p.email), { role: s.value });
      else await setDoc(doc(db, "invites", p.email), { name: p.name || "", role: s.value, at: serverTimestamp() });
      if (p.uid) await updateDoc(doc(db, "users", p.uid), { role: s.value });
      toast("Access updated");
    } catch (ex) { toast(friendlyError(ex)); }
  }));
  document.querySelectorAll("[data-inv]").forEach((b) => (b.onclick = () => { const p = find(b.dataset.inv); inviteDialog(p.name || "", p.email); }));
  document.querySelectorAll("[data-rm]").forEach((b) => (b.onclick = async () => {
    const p = find(b.dataset.rm);
    if (!confirm(`Remove ${p.name || p.email}? They will lose access straight away.`)) return;
    try {
      await deleteDoc(doc(db, "invites", p.email));
      if (p.uid) await deleteDoc(doc(db, "users", p.uid));
      toast("Removed"); adminPeople();
    } catch (ex) { toast(friendlyError(ex)); }
  }));
}

async function adminLinks() {
  const body = document.getElementById("adminBody");
  body.innerHTML = `<div class="item"><p class="muted" style="margin:0">Links show as tiles on the homepage. Tick who can see each one.</p>
    <button class="btn" id="addL">+ Add link</button></div><div class="list" id="lList" style="margin-top:14px"></div>`;
  document.getElementById("addL").onclick = () => linkDialog();
  const snap = await getDocs(collection(db, "tiles"));
  const tiles = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
  const list = document.getElementById("lList");
  if (!tiles.length) {
    list.innerHTML = `<div class="card muted">No extra links yet. Grain Tracker, Chemicals and Machinery are built in, so add anything else here (weather, BOM radar, GrainCorp, bank, etc).</div>`;
    return;
  }
  list.innerHTML = tiles.map((t) => `<div class="card item"><div><h3>${esc(t.icon || "🔗")} ${esc(t.title)}</h3>
    <span class="muted" style="font-size:.85rem">${esc(t.url)}</span><br><span class="badge">${(t.roles || []).map((r) => ROLE_LABEL[r]).join(" · ") || "Nobody"}</span></div>
    <div class="row"><button class="btn ghost small" data-edit="${t.id}">Edit</button><button class="btn danger small" data-del="${t.id}">Delete</button></div></div>`).join("");
  list.querySelectorAll("[data-edit]").forEach((b) => (b.onclick = () => linkDialog(tiles.find((t) => t.id === b.dataset.edit))));
  list.querySelectorAll("[data-del]").forEach((b) => (b.onclick = async () => {
    if (!confirm("Delete this link?")) return;
    await deleteDoc(doc(db, "tiles", b.dataset.del)); toast("Deleted"); adminLinks();
  }));
}

function linkDialog(t = {}) {
  const roles = t.roles || ["admin"];
  const dlg = document.createElement("dialog");
  dlg.innerHTML = `<form method="dialog"><h2 style="margin-top:0">${t.id ? "Edit link" : "Add link"}</h2>
    <div class="grid2"><div><label>Title</label><input name="title" required value="${esc(t.title)}"></div>
    <div><label>Icon (one emoji)</label><input name="icon" value="${esc(t.icon || "🔗")}" maxlength="4"></div></div>
    <label>Web address</label><input name="url" type="url" required value="${esc(t.url)}" placeholder="https://">
    <label>Short description</label><input name="desc" value="${esc(t.desc)}">
    <div class="grid2"><div><label>Order (1 = first)</label><input name="order" type="number" value="${esc(t.order ?? 10)}"></div></div>
    <label>Who can see it</label><div class="checks">${ROLES.map((r) => `<label><input type="checkbox" name="roles" value="${r}" ${roles.includes(r) ? "checked" : ""}>${ROLE_LABEL[r]}</label>`).join("")}</div>
    <p class="err" id="lErr"></p>
    <div class="row" style="justify-content:flex-end;margin-top:8px">
      <button class="btn ghost" value="cancel" formnovalidate>Cancel</button><button class="btn" value="save">Save</button></div></form>`;
  document.body.appendChild(dlg); dlg.showModal();
  dlg.addEventListener("close", () => dlg.remove());
  dlg.querySelector("form").onsubmit = async (e) => {
    if (e.submitter?.value !== "save") return;
    e.preventDefault();
    const f = new FormData(e.target);
    const url = safeUrl(f.get("url"));
    if (!url) { dlg.querySelector("#lErr").textContent = "Web address must start with https://"; return; }
    const data = { title: f.get("title").trim(), icon: f.get("icon").trim(), url, desc: f.get("desc").trim(),
      order: Number(f.get("order")) || 10, roles: f.getAll("roles") };
    if (!data.roles.includes("admin")) data.roles.push("admin");
    try {
      if (t.id) await setDoc(doc(db, "tiles", t.id), data); else await addDoc(collection(db, "tiles"), data);
      dlg.close(); toast("Saved"); adminLinks();
    } catch (ex) { dlg.querySelector("#lErr").textContent = friendlyError(ex); }
  };
}

// ---------- admin: full backup ----------
// Every collection the site uses. The file is in the same shape the Import tab reads, so a backup
// can be put back with Import / restore. Dates are kept as {"__ts": milliseconds}.
const BACKUP_COLS = ["users", "invites", "tiles",
  "grain_deliveries", "grain_outloads", "grain_contracts", "grain_pricing", "grain_lists", "grain_settings",
  "chem_products", "chem_purchases", "chem_labels",
  "workshop_machines", "workshop_logs", "workshop_oils", "workshop_photos", "workshop_prices", "workshop_prestart",
  "spray_jobs", "spray_settings", "maps_data", "rain_props", "rain_records", "rain_bom"];
const toPlain = (v) => v && typeof v.toMillis === "function" ? { __ts: v.toMillis() }
  : Array.isArray(v) ? v.map(toPlain) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toPlain(x)])) : v;
const fromPlain = (v) => v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 1 && typeof v.__ts === "number" ? new Date(v.__ts)
  : Array.isArray(v) ? v.map(fromPlain) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fromPlain(x)])) : v;
async function lastBackup() { try { const s = await getDoc(doc(db, "grain_settings", "backup")); return s.exists() ? s.data() : null; } catch (e) { return null; } }
function adminBackup() {
  const body = document.getElementById("adminBody");
  body.innerHTML = `<div class="card"><h3>Download a full backup</h3>
    <p class="muted" style="margin-top:0">Saves everything (grain loads, contracts, prices, chemicals, spray records, machinery, people) into one file on this device.
    Keep it somewhere safe off the phone, such as Google Drive, OneDrive or a USB stick. Do it once a month, and before and after harvest.</p>
    <p class="muted"><b>The file has your prices in it.</b> Don't email it around or upload it anywhere public.</p>
    <p id="bkLast" class="muted"></p>
    <button class="btn" id="bkGo">⬇ Download full backup</button> <span class="muted" id="bkMsg"></span>
    <p class="muted" style="margin-top:14px">To put a backup back, open <b>Import / restore</b> and choose the file. Records are put back as they were in the backup; anything added since is kept.</p></div>`;
  lastBackup().then((b) => { document.getElementById("bkLast").textContent = b ? `Last backup: ${new Date(b.at).toLocaleString("en-AU")} by ${b.by || "?"}` : "No backup has been downloaded yet."; });
  document.getElementById("bkGo").onclick = async () => {
    const btn = document.getElementById("bkGo"), msg = document.getElementById("bkMsg"); btn.disabled = true;
    const out = { backup_of: "Gunnadoo Command Centre", made: new Date().toISOString(), made_by: me.email }; let n = 0; const missed = [];
    for (const c of BACKUP_COLS) {
      msg.textContent = `Reading ${c}…`;
      try { const snap = await getDocs(collection(db, c)); if (snap.size) { out[c] = {}; snap.docs.forEach((d) => { out[c][d.id] = toPlain(d.data()); n++; }); } }
      catch (e) { missed.push(c); }
    }
    const name = `gunnadoo-backup-${new Date().toLocaleDateString("en-CA")}.json`;
    const blob = new Blob([JSON.stringify(out)], { type: "application/json" });
    const file = new File([blob], name, { type: "application/json" });
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] }) && /iphone|ipad|android/i.test(navigator.userAgent)) await navigator.share({ files: [file], title: name });
      else { const u = URL.createObjectURL(blob), a = document.createElement("a"); a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 8000); }
    } catch (e) { if (e && e.name === "AbortError") { btn.disabled = false; msg.textContent = "Cancelled."; return; } }
    try { await setDoc(doc(db, "grain_settings", "backup"), { at: Date.now(), by: me.name || me.email, records: n }); } catch (e) {}
    btn.disabled = false;
    msg.textContent = `Done: ${n} records in ${name}.` + (missed.length ? ` (Couldn't read: ${missed.join(", ")})` : "");
    document.getElementById("bkLast").textContent = `Last backup: ${new Date().toLocaleString("en-AU")} by ${me.name || me.email}`;
  };
}

// ---------- admin: import data file ----------
const IMPORTABLE = /^(users|invites|tiles|grain_(deliveries|outloads|contracts|pricing|lists|settings)|chem_(products|purchases|labels)|workshop_(machines|logs|oils|photos|prices|prestart)|spray_(jobs|settings)|rain_(props|records|bom)|maps_data|machines)$/;
function adminImport() {
  const body = document.getElementById("adminBody");
  body.innerHTML = `<div class="card"><h3>Import a data file</h3>
    <p class="muted" style="margin-top:0">Use this to bring in a data file Claude gives you (for example your existing grain loads and chemical list). Records with the same ID are updated, not doubled up, so it's safe to run twice.</p>
    <p class="muted">Keep data files on your own computer. Never upload them to GitHub, because they can contain prices.</p>
    <input type="file" id="impFile" accept=".json,application/json">
    <div id="impInfo" style="margin-top:12px"></div></div>`;
  document.getElementById("impFile").onchange = async (e) => {
    const info = document.getElementById("impInfo");
    const f = e.target.files[0]; if (!f) return;
    let data;
    try { data = JSON.parse(await f.text()); } catch { info.innerHTML = `<p class="err">That file isn't a valid data file.</p>`; return; }
    if (Array.isArray(data.workshop_merge)) return mergePreview(info, data.workshop_merge);
    const cols = Object.keys(data).filter((k) => IMPORTABLE.test(k) && data[k] && typeof data[k] === "object");
    if (data.backup_of) info.dataset.backup = "1";
    const skipped = Object.keys(data).filter((k) => !cols.includes(k));
    if (!cols.length) { info.innerHTML = `<p class="err">Nothing in that file this site knows how to import.</p>`; return; }
    info.innerHTML = `<p>This file has:</p><ul>${cols.map((c) => `<li>${esc(c)}: ${Object.keys(data[c]).length} records</li>`).join("")}</ul>
      ${skipped.length ? `<p class="muted">Ignored: ${skipped.map(esc).join(", ")}</p>` : ""}
      <button class="btn" id="impGo">Import now</button> <span class="muted" id="impMsg"></span>`;
    document.getElementById("impGo").onclick = async () => {
      const btn = document.getElementById("impGo"), msg = document.getElementById("impMsg");
      btn.disabled = true;
      const writes = [];
      cols.forEach((c) => Object.entries(data[c]).forEach(([id, d]) => writes.push([c, id, d])));
      try {
        for (let i = 0; i < writes.length; i += 400) {
          const batch = writeBatch(db);
          writes.slice(i, i + 400).forEach(([c, id, d]) => batch.set(doc(db, c, id), fromPlain(d)));
          await batch.commit();
          msg.textContent = `Saved ${Math.min(i + 400, writes.length)} of ${writes.length}…`;
        }
        msg.textContent = `Done: ${writes.length} records imported.`;
        toast("Import finished");
      } catch (ex) {
        btn.disabled = false;
        msg.innerHTML = `<span class="err">${esc(friendlyError(ex))} Check the latest security rules are published in Firebase.</span>`;
      }
    };
  };
}

// ---------- invite message (the site doesn't send emails itself) ----------
function inviteDialog(name, email) {
  const site = location.origin + location.pathname.replace(/[^/]*$/, "");
  const first = String(name || "").split(/\s+/)[0] || "there";
  const msg = `G'day ${first}, you've been given access to the Gunnadoo Grain Command Centre.\n\n` +
    `1. Open ${site}\n2. Tap "First time here?"\n3. Enter this email: ${email}\n4. Choose a password, then tap the confirm link we email you (check junk).\n\n` +
    `On a phone, open it in Safari or Chrome and use Share > Add to Home Screen to keep it as an app.`;
  const dlg = document.createElement("dialog");
  dlg.innerHTML = `<form method="dialog"><h2 style="margin-top:0">Send the invite</h2>
    <p class="muted" style="margin-top:0"><b>${esc(name || email)}</b> is on the list. This site doesn't email people itself, so send them this message by text or email:</p>
    <textarea readonly rows="9" style="font-size:.9rem">${esc(msg)}</textarea>
    <div class="row" style="margin-top:12px">
      ${navigator.share ? `<button type="button" class="btn" id="invShare">Share / text</button>` : ""}
      <a class="btn ${navigator.share ? "ghost" : ""}" style="text-decoration:none" href="mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent("Your Gunnadoo Command Centre login")}&body=${encodeURIComponent(msg)}">Email</a>
      <a class="btn ghost" style="text-decoration:none" href="sms:?&body=${encodeURIComponent(msg)}">Text message</a>
      <button type="button" class="btn ghost" id="invCopy">Copy</button>
      <button class="btn ghost" value="close" style="margin-left:auto">Done</button>
    </div></form>`;
  document.body.appendChild(dlg); dlg.showModal();
  dlg.addEventListener("close", () => dlg.remove());
  dlg.querySelector("#invShare")?.addEventListener("click", async () => { try { await navigator.share({ title: "Gunnadoo Command Centre", text: msg }); } catch (e) {} });
  dlg.querySelector("#invCopy").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(msg); toast("Copied"); }
    catch (e) { const t = dlg.querySelector("textarea"); t.focus(); t.select(); toast("Select the text and copy it"); }
  });
}

// ---------- workshop merge import: add specs + history to an existing machine (matched by name) ----------
const mWords = (t) => String(t || "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
async function findMachine(match) {
  const want = mWords(match), snap = await getDocs(collection(db, "workshop_machines"));
  const hit = snap.docs.find((d) => { const have = mWords(d.data().name + " " + (d.data().make || "") + " " + (d.data().model || "")); return want.every((w) => have.includes(w)); });
  return hit ? { id: hit.id, data: hit.data() } : null;
}
function mergeRows(oldRows, newRows, key) {
  const out = [...(oldRows || [])];
  (newRows || []).forEach((r) => { const k = String(r[key] || "").toLowerCase(), i = out.findIndex((o) => String(o[key] || "").toLowerCase() === k);
    if (i < 0) out.push(r);
    else { const o = { ...out[i] }; Object.entries(r).forEach(([f, v]) => {
      if (f === "lastAt") { if (v != null && (o.lastAt == null || Number(v) > Number(o.lastAt))) { o.lastAt = v; o.lastDate = r.lastDate ?? o.lastDate; } }
      else if (f !== "lastDate" && (o[f] == null || o[f] === "") && v != null && v !== "") o[f] = v; }); out[i] = o; } });
  return out;
}
async function mergePreview(info, list) {
  const plan = [];
  for (const m of list) plan.push({ m, found: await findMachine(m.match) });
  info.innerHTML = `<p>This file adds specs and service history to:</p><ul>${plan.map(({ m, found }) =>
    `<li><b>${esc(m.machine.name)}</b>: ${found ? `will be added to your existing machine <b>${esc(found.data.name)}</b> (nothing you've already typed is overwritten)` : "not found, so it will be created as a new machine"} · ${Object.keys(m.logs || {}).length} history entries</li>`).join("")}</ul>
    <button class="btn" id="impGo">Import now</button> <span class="muted" id="impMsg"></span>`;
  document.getElementById("impGo").onclick = async () => {
    const btn = document.getElementById("impGo"), msg = document.getElementById("impMsg"); btn.disabled = true;
    try {
      let n = 0;
      for (const { m, found } of plan) {
        const nm = m.machine, id = found ? found.id : (m.id || mWords(nm.name).join("-") + "-" + Math.random().toString(36).slice(2, 6));
        const old = found ? found.data : {}, merged = { ...old };
        Object.entries(nm).forEach(([f, v]) => { if (["intervals", "fluids", "tyres", "otherIds", "manuals", "videos"].includes(f)) return;
          if (f === "reading") { if (old.reading == null || old.reading === "" || Number(v) > Number(old.reading)) { merged.reading = v; merged.readingDate = nm.readingDate; } return; }
          if (f === "readingDate") return;
          if (old[f] == null || old[f] === "") merged[f] = v; });
        merged.intervals = mergeRows(old.intervals, nm.intervals, "task");
        merged.fluids = mergeRows(old.fluids, nm.fluids, "system");
        merged.tyres = mergeRows(old.tyres, nm.tyres, "pos");
        merged.otherIds = mergeRows(old.otherIds, nm.otherIds, "label");
        if (nm.notes && old.notes && !String(old.notes).includes(nm.notes)) merged.notes = old.notes + "\n" + nm.notes;
        await setDoc(doc(db, "workshop_machines", id), merged);
        const batch = writeBatch(db);
        Object.entries(m.logs || {}).forEach(([lid, l]) => { batch.set(doc(db, "workshop_logs", lid), { ...l, machineId: id }); n++; });
        await batch.commit();
      }
      msg.textContent = `Done: ${plan.length} machine${plan.length > 1 ? "s" : ""} updated, ${n} history entries added.`; toast("Import finished");
    } catch (ex) { btn.disabled = false; msg.innerHTML = `<span class="err">${esc(friendlyError(ex))}</span>`; }
  };
}
