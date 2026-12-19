// Shared login + database helpers for the app pages (grain.html, chemicals.html).
import { firebaseConfig, OWNER_EMAILS, OWNER_NAMES, RECAPTCHA_SITE_KEY } from "./firebase-config.js?v=202612192336";
// Auto-update: if a newer version of the site has been published, reload once to get it.
const BUILD = "202612192336";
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
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js";
import {
  getFirestore, initializeFirestore, persistentLocalCache, persistentMultipleTabManager, memoryLocalCache, terminate, clearIndexedDbPersistence,
  doc, getDoc, setDoc, updateDoc, deleteDoc, collection, onSnapshot
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";

const fb = initializeApp(firebaseConfig);

// App Check must start before any other Firebase service (Firebase requires it for AI Logic).
let appCheckOn = false;
if (RECAPTCHA_SITE_KEY) {
  try {
    const { initializeAppCheck, ReCaptchaEnterpriseProvider } =
      await import("https://www.gstatic.com/firebasejs/12.19.0/firebase-app-check.js");
    initializeAppCheck(fb, { provider: new ReCaptchaEnterpriseProvider(RECAPTCHA_SITE_KEY), isTokenAutoRefreshEnabled: true });
    appCheckOn = true;
  } catch (e) { console.error("App Check failed to start", e); }
}
const auth = getAuth(fb);
// Offline: keep a copy of the data on the phone and queue changes made with no signal.
// Queued changes survive closing the app and are sent when the signal comes back.
// If the phone/iPad's offline storage got stuck before (see stallCheck), this device runs without it.
let fs, memOnly = false;
try { memOnly = localStorage.getItem("gc_memcache") === "1"; } catch (e) {}
try { fs = initializeFirestore(fb, { localCache: memOnly ? memoryLocalCache() : persistentLocalCache({ tabManager: persistentMultipleTabManager() }) }); }
catch (e) { console.warn("Offline storage unavailable", e); fs = getFirestore(fb); }
registerOffline();

// Resolves with { uid, email, name, role } for a signed-in, approved person.
// Anyone else is sent back to the Command Centre login page.
export function requireMember() {
  return new Promise((resolve) => {
    const stop = onAuthStateChanged(auth, async (user) => {
      stop();
      const back = () => { const here = location.pathname.split("/").pop() + location.hash; location.href = "./?next=" + encodeURIComponent(here); };
      if (!user || !user.emailVerified) return back();
      try {
        const snap = await getDoc(doc(fs, "users", user.uid));
        if (snap.exists()) return resolve({ uid: user.uid, ...snap.data() });
        if (OWNER_EMAILS.map((e) => e.toLowerCase()).includes(String(user.email).toLowerCase()))
          return resolve({ uid: user.uid, email: user.email, name: OWNER_NAMES?.[String(user.email).toLowerCase()] || user.email.split("@")[0], role: "admin" });
      } catch (e) { console.error(e); }
      back();
    });
  });
}

// ---------- offline support ----------
// The app shell is cached by sw.js so pages open with no signal.
function registerOffline() {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {});
}
// Writes made with no signal only finish once the server has them, so the apps would sit on
// "Saving…". Each write is counted, and the app is told it's done as soon as it's stored on the
// phone (a short wait), while a badge shows what is still waiting to be sent.
let pending = 0, failed = 0;
function badge() {
  let b = document.getElementById("syncBadge");
  if (!b) {
    b = document.createElement("div"); b.id = "syncBadge";
    b.style.cssText = "position:fixed;left:50%;transform:translateX(-50%);bottom:calc(12px + env(safe-area-inset-bottom));z-index:9999;padding:8px 14px;border-radius:20px;font:600 15px system-ui,sans-serif;box-shadow:0 2px 10px rgba(0,0,0,.25);max-width:92vw;text-align:center";
    (document.body || document.documentElement).appendChild(b);
  }
  if (failed) { b.style.background = "#c62828"; b.style.color = "#fff"; b.textContent = `⚠ ${failed} change${failed > 1 ? "s" : ""} could not be saved – check and enter again`; b.hidden = false; b.onclick = () => { failed = 0; badge(); }; return; }
  if (!pending) { b.hidden = true; return; }
  b.style.background = "#e09b1a"; b.style.color = "#111"; b.onclick = null; b.hidden = false;
  b.textContent = `⏳ ${pending} change${pending > 1 ? "s" : ""} saved on this phone – will send when there's signal`;
}
export const syncState = () => ({ pending, failed });
function track(p) {
  pending++; let told = false; const slow = setTimeout(badge, 1200);
  // a failure the app already saw is the app's to report; one after "saved" goes on the badge
  p.then(() => { pending--; clearTimeout(slow); badge(); },
         (e) => { pending--; clearTimeout(slow); if (told) { failed++; console.error("Save failed", e); } badge(); });
  // resolve the caller once the change is on the phone, or straight away if the server answers first
  return Promise.race([p, new Promise((ok) => setTimeout(() => { told = true; ok(); }, navigator.onLine === false ? 50 : 1500))]);
}
// Queued changes are kept in the offline storage and survive closing the app, so only warn when
// running without it (on iPad, Safari's "leave page?" box could hang the app).
addEventListener("beforeunload", (e) => { if (pending && memOnly && navigator.onLine === false) { e.preventDefault(); e.returnValue = ""; } });

// Stall check: if no data at all has arrived 12 s after an app starts listening, the offline storage
// is usually stuck (a sleeping Command Centre tab in the background, or Safari's storage gone bad).
let gotData = false, stallTimer = null, lastErr = "";
function stallCheck() {
  if (stallTimer || gotData) return;
  stallTimer = setTimeout(() => { if (!gotData) stallBanner(); }, 12000);
}
function dataArrived() { gotData = true; clearTimeout(stallTimer); document.getElementById("stallBanner")?.remove(); }
function stallBanner() {
  if (document.getElementById("stallBanner")) return;
  const b = document.createElement("div"); b.id = "stallBanner";
  b.style.cssText = "position:fixed;left:8px;right:8px;top:calc(8px + env(safe-area-inset-top));z-index:10000;background:#fff3cd;color:#3b2f00;border:2px solid #e09b1a;border-radius:12px;padding:12px;font:15px system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.25)";
  b.innerHTML = `<b>⏳ Your farm data is taking too long to load on this device.</b>
    <div style="margin:6px 0">${navigator.onLine === false ? "You look to be offline." : "Usually the offline storage is stuck. Close any other Command Centre tabs, then tap <b>Fix &amp; reload</b>."}${lastErr ? `<br><small>Error: ${lastErr}</small>` : ""}</div>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button id="stallFix" style="padding:10px 14px;border-radius:8px;border:0;background:#1b5e20;color:#fff;font-weight:700">Fix &amp; reload</button><button id="stallReload" style="padding:10px 14px;border-radius:8px;border:1px solid #999;background:#fff">Just reload</button><button id="stallX" style="padding:10px 14px;border-radius:8px;border:1px solid #999;background:#fff">Hide</button></div>`;
  (document.body || document.documentElement).appendChild(b);
  b.querySelector("#stallX").onclick = () => b.remove();
  b.querySelector("#stallReload").onclick = () => location.reload();
  b.querySelector("#stallFix").onclick = async (e) => {
    e.target.textContent = "Fixing…"; e.target.disabled = true;
    try { localStorage.setItem("gc_memcache", "1"); } catch (x) {}
    try { await Promise.race([(async () => { await terminate(fs); await clearIndexedDbPersistence(fs); })(), new Promise((r) => setTimeout(r, 4000))]); } catch (x) { console.warn(x); }
    location.reload();
  };
}
export const offlineStorage = () => (memOnly ? "off (fixed after it got stuck)" : "on");
export function offlineStorageOn() { try { localStorage.removeItem("gc_memcache"); } catch (e) {} location.reload(); }

// Small database helper with the same shape the apps were written against.
// Every collection name gets a prefix (e.g. "grain_") so apps never collide.
function listen(ref, cb, err) {
  stallCheck();
  return onSnapshot(ref, (s) => { dataArrived(); cb(s); }, (e) => { lastErr = e && e.code || String(e); if (err) err(e); else console.warn(e); });
}
export function makeDb(prefix) {
  const wrapDoc = (s) => ({ id: s.id, exists: s.exists(), data: () => s.data() });
  const wrapQuery = (s) => ({ docs: s.docs.map((x) => ({ id: x.id, data: () => x.data() })), size: s.size, empty: s.empty });
  const docApi = (r) => ({
    id: r.id,
    set: (d) => track(setDoc(r, d)),
    update: (d) => track(updateDoc(r, d)),
    delete: () => track(deleteDoc(r)),
    get: async () => wrapDoc(await getDoc(r)),
    onSnapshot: (cb, err) => listen(r, (s) => cb(wrapDoc(s)), err),
  });
  return {
    doc: (path) => {
      const parts = path.split("/");
      parts[0] = prefix + parts[0];
      return docApi(doc(fs, ...parts));
    },
    collection: (name) => {
      const cr = collection(fs, prefix + name);
      return {
        doc: (id) => docApi(id ? doc(cr, id) : doc(cr)),
        add: async (d) => { const r = doc(cr); await track(setDoc(r, d)); return { id: r.id }; },
        onSnapshot: (cb, err) => listen(cr, (s) => cb(wrapQuery(s)), err),
      };
    },
  };
}

// Save a generated file (CSV text or Excel bytes) to the person's device.
export const downloads = {
  async save({ filename, data }) {
    const blob = data instanceof Blob ? data : new Blob([data]);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  },
};

// ---------- Photo scanning (dockets / invoices) via Gemini ----------
// Same shape the apps were written against: scanner.json(prompt, {images}) and scanner.limits().
const SCAN_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];
const blobToBase64 = (b) => new Promise((ok, bad) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).split(",")[1]);
  r.onerror = () => bad(r.error);
  r.readAsDataURL(b);
});
// Models tried in order. Names from Firebase's supported-models list (Gemini Developer API).
// gemini-3.5-flash is a stable model with a longer support window; the others are fallbacks
// used when a model is busy ("high demand") or unavailable.
// Dec 2026: gemini-3.5-flash / 3.8-flash were hanging for 30 s – 3 min, while flash-lite read a test
// docket correctly in ~3 s. So lite goes first, the bigger models are the backup, and no single try
// may take longer than TRY_MS before we move on.
const SCAN_MODELS = ["gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-3.8-flash"];
const FAST_MODELS = ["gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-3.8-flash"];
const TRY_MS = 30000;
const busyErr = (msg) => /\b(500|502|503|504|429)\b|high demand|overloaded|unavailable|try again later|exhausted|deadline|timed? ?out|timeout/i.test(msg);
const goneErr = (msg) => /\b404\b|not found|is not supported|no longer available/i.test(msg);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export async function getScanner() {
  if (!appCheckOn) return null;
  let ai, getGenerativeModel;
  try {
    const mod = await import("https://www.gstatic.com/firebasejs/12.19.0/firebase-ai.js");
    getGenerativeModel = mod.getGenerativeModel;
    ai = mod.getAI(fb, { backend: new mod.GoogleAIBackend() });
  } catch (e) { console.error("Scanner failed to load", e); return null; }
  const models = {};
  // fast: for quick text jobs (like turning a spoken spray record into the form) use the lite model
  // with minimal "thinking", which answers in a few seconds instead of tens of seconds.
  const modelFor = (name, quick) => { const k = name + (quick ? "|q" : ""); return models[k] || (models[k] = getGenerativeModel(ai, {
    model: name, generationConfig: { responseMimeType: "application/json", temperature: 0, ...(quick ? { thinkingConfig: { thinkingLevel: "MINIMAL" } } : {}) },
  })); };
  const json = async (prompt, opts = {}) => {
    const parts = [prompt];
    const imgs = opts.images ? (Array.isArray(opts.images) ? opts.images : [opts.images]) : [];
    for (const img of imgs) {
      parts.push({ inlineData: { mimeType: img.type || "image/jpeg", data: await blobToBase64(img) } });
    }
    let res, lastMsg = "";
    const order = opts.fast ? FAST_MODELS : SCAN_MODELS;
    outer: for (const name of order) {
      let quick = !!opts.fast;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          res = await Promise.race([modelFor(name, quick).generateContent(parts),
            new Promise((_, bad) => setTimeout(() => bad(new Error("timed out after " + TRY_MS / 1000 + "s (busy)")), TRY_MS))]);
          break outer;
        }
        catch (e) {
          // a model that doesn't take the thinking setting: ask it again without
          if (quick && /thinking|invalid.?argument|\b400\b/i.test(String(e?.message || e))) { quick = false; attempt--; continue; }
          lastMsg = String(e?.message || e) + (e?.code ? " [" + e.code + "]" : "");
          console.warn("Gemini " + name + " attempt " + (attempt + 1) + " failed", e);
          if (/app.?check|\b403\b|permission/i.test(lastMsg) && !busyErr(lastMsg)) {
            const err = new Error(lastMsg); err.code = "not_granted"; throw err;
          }
          if (goneErr(lastMsg)) break;            // this model isn't available: try the next one
          if (!busyErr(lastMsg)) { const err = new Error(lastMsg); err.code = "error"; throw err; }
          if (attempt === 0) await wait(1500);    // busy: one quick retry, then the next model
        }
      }
    }
    if (!res) {
      const err = new Error("Google's AI is busy right now. Wait a minute and try again. (" + lastMsg.slice(0, 160) + ")");
      err.code = "busy"; throw err;
    }
    let text = "";
    try { text = res.response.text(); }
    catch (e) { const err = new Error("The scanner gave no answer (" + (e?.message || e) + ")"); err.code = "no_answer"; throw err; }
    text = String(text).trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
    try { return JSON.parse(text); }
    catch (e) {
      const m = text.match(/\{[\s\S]*\}/);
      if (m) { try { return JSON.parse(m[0]); } catch (e2) {} }
      const err = new Error("Reply wasn't readable: " + text.slice(0, 160)); err.code = "bad_reply"; throw err;
    }
  };
  return { json, limits: async () => ({ images: { mediaTypes: SCAN_TYPES, maxCount: 6 } }) };
}

// ---------- Workshop prices kept admin-only ----------
// Machines, jobs and oils are readable by everyone, so any price (a "price" field, or text with a
// $ amount such as "CNH 84565867 ($86)") is moved into workshop_prices, which only admins can read.
// Paths look like "fluids|2|price". The public copy keeps priced:true so staff know a price exists.
const MONEY = /\$\s?\d/;
export const scrubMoney = (v) => String(v ?? "").replace(/\s*\((?:[^()]*?)\$\s?[\d,.]+[^()]*\)/g, "").replace(/\$\s?[\d,.]+/g, "").replace(/\s{2,}/g, " ").trim();
export function splitSecret(obj, base = "") {
  const sec = {};
  const walk = (v, path) => {
    if (Array.isArray(v)) return v.map((x, i) => walk(x, path + i + "|"));
    if (v && typeof v === "object" && !(v instanceof Date) && typeof v.toMillis !== "function") {
      const o = {};
      for (const [k, x] of Object.entries(v)) {
        if (k === "price" && x != null && x !== "" && isFinite(Number(x))) { sec[path + k] = Number(x); o.priced = true; continue; }
        if (typeof x === "string" && MONEY.test(x) && !x.startsWith("data:")) { sec[path + k] = x; o[k] = scrubMoney(x); continue; }
        o[k] = walk(x, path + k + "|");
      }
      return o;
    }
    return v;
  };
  return { pub: walk(obj, base), sec };
}
export function applySecret(pub, sec) {
  if (!sec) return pub;
  const out = structuredClone(pub);
  for (const [path, val] of Object.entries(sec)) {
    const ks = path.split("|"); let o = out, ok = true;
    for (let i = 0; i < ks.length - 1; i++) { const k = /^\d+$/.test(ks[i]) ? +ks[i] : ks[i]; if (o[k] == null || typeof o[k] !== "object") { ok = false; break; } o = o[k]; }
    if (ok) o[ks[ks.length - 1]] = val;
  }
  return out;
}
