// Shared farm numbers for the Command Centre dashboard and reports.
// The sums mirror the Grain Tracker, Workshop and Spray Diary so every page agrees.
// Prices are only read (and only shown) for admins; the database rules stop anyone else reading them.
// workshop prices sit in workshop_prices as "path|to|field": value (see core.js splitSecret)
function applySecret(pub, sec) {
  if (!sec) return pub; const out = JSON.parse(JSON.stringify(pub));
  for (const [path, val] of Object.entries(sec)) { const ks = path.split("|"); let o = out, ok = true;
    for (let i = 0; i < ks.length - 1; i++) { const k = /^\d+$/.test(ks[i]) ? +ks[i] : ks[i]; if (o[k] == null || typeof o[k] !== "object") { ok = false; break; } o = o[k]; }
    if (ok) o[ks[ks.length - 1]] = val; }
  return out;
}

const num = (v) => { if (v == null || v === "") return null; const n = Number(String(v).replace(/,/g, "")); return isFinite(n) ? n : null; };
export const today = () => new Date().toLocaleDateString("en-CA");
const nnorm = (v) => String(v || "").toLowerCase().replace(/[^a-z0-9]/g, "");

// getAll(name) -> [{id, ...data}] (empty when not allowed); getOne(name, id) -> data or null
export async function loadFarm(getAll, getOne, admin) {
  const safe = (p) => p.catch(() => []), one = (c, id) => getOne(c, id).catch(() => null);
  const [D, O, C, lists, main, capacity, padarea, padcrops, ngrs, jobs, machines, logs, prestart, wset] = await Promise.all([
    safe(getAll("grain_deliveries")), safe(getAll("grain_outloads")), safe(getAll("grain_contracts")),
    one("grain_lists", "main"), one("grain_settings", "main"), one("grain_settings", "capacity"), one("grain_settings", "padarea"),
    one("grain_settings", "padcrops"), one("grain_settings", "ngrs"),
    safe(getAll("spray_jobs")), safe(getAll("workshop_machines")), safe(getAll("workshop_logs")), safe(getAll("workshop_prestart")),
    admin ? one("grain_pricing", "gm") : Promise.resolve(null)]);
  const F = { D, O: O.map((o) => ({ ...o, _out: true })), C, L: lists || {}, S: { oilBase: 42, oilRate: 1.5, weekEnd: 0, ...(main || {}) },
    CAP: capacity?.map || {}, CM3: capacity?.m3 || {}, DENS: capacity?.dens || {}, PA: padarea?.map || {}, PC: padcrops || {}, NG: ngrs?.list || [],
    jobs, machines, logs, prestart, EST: {}, GM: (wset && wset.years) || {}, P: {}, SP: {}, purch: [], admin };
  if (admin) {
    const [pricing, purch, wp, oils, chems] = await Promise.all([safe(getAll("grain_pricing")), safe(getAll("chem_purchases")), safe(getAll("workshop_prices")), safe(getAll("workshop_oils")), safe(getAll("chem_products"))]);
    F.chems = Object.fromEntries(chems.map((c) => [c.id, c.name]));
    pricing.forEach((x) => { if (x.v != null) F.P[x.id] = x.v; if (x.spreads) F.SP[x.id] = x.spreads; if (x.id === "est") F.EST = x.crops || {}; });
    F.purch = purch;
    const W = {}; wp.forEach(({ id, ...r }) => (W[id] = r));
    const put = (arr, k) => arr.map(({ id, ...r }) => ({ id, ...applySecret(r, W[k + id]) }));
    F.machines = put(machines, "m_"); F.logs = put(logs, "l_"); F.oils = put(oils, "o_");
  }
  return F;
}

/* ---------- grain ---------- */
export function grain(F) {
  const { P, SP, S } = F;
  const adj = (crop, oil, p) => crop === "Canola" && oil != null ? p * (1 + S.oilRate / 100 * (oil - S.oilBase)) : p;
  const payT = (d) => d.crop === "Canola" ? d.t * (1 - (d.adm || 0) / 100) : d.t;
  const cleanT = (d) => Number(d.t) || 0;
  const spreadFor = (cid, grade) => { const t = cid && SP["c_" + cid]; if (!t || !grade) return 0; const k = Object.keys(t).find((g) => nnorm(g) === nnorm(grade)); return k ? Number(t[k]) || 0 : 0; };
  const pk = (d) => (d._out ? "o_" : "d_") + d.id;
  const saleOf = (d) => d.sale || ((P[pk(d)] != null || d.cid) ? "sold" : "warehouse");
  const priceOf = (d) => { const own = P[pk(d)], b = own != null ? own : (d.cid && P["c_" + d.cid] != null ? P["c_" + d.cid] : null); return b == null ? null : adj(d.crop, d.oil, b + spreadFor(d.cid, d.grade)); };
  const valueOf = (d) => { const p = priceOf(d); return p == null ? null : p * payT(d); };
  const onFarm = (d) => !/receival/i.test(d.store || "");
  const all = [...F.D, ...F.O];
  // sales = loads delivered to a buyer: receival-site deliveries plus out loads
  const isMove = (o) => o.kind === "transfer" || o.kind === "feed";   // stays on the farm: not a sale
  const sales = all.filter((d) => (d._out && !isMove(d)) || (!d._out && !onFarm(d)));
  const tdays = (c) => { const n = parseInt(c.terms, 10); return Number.isFinite(n) ? n : (c.days != null ? c.days : (c.basis === "eow" ? 0 : null)); };
  const termsOf = (d) => { if (d.cash) { if (d.pdays == null && d.pbasis !== "eow") return null; return { n: d.pdays ?? 0, eow: d.pbasis === "eow" }; }
    const c = d.cid && F.C.find((x) => x.id === d.cid); return c && tdays(c) != null ? { n: tdays(c), eow: c.basis === "eow" } : null; };
  const dueOf = (s, n, eow) => { const x = new Date(s + "T00:00:00"); if (eow) x.setDate(x.getDate() + ((S.weekEnd - x.getDay() + 7) % 7)); x.setDate(x.getDate() + n); return x; };
  const dleft = (x) => { const t = new Date(); t.setHours(0, 0, 0, 0); return Math.round((x - t) / 864e5); };
  // on-farm silos and bags, same as the Silos tab
  const DENS0 = { Wheat: 0.80, Barley: 0.65, Canola: 0.68, "Faba Beans": 0.80, Lupins: 0.77, Oats: 0.50 };
  function levels() {
    const m = {};
    F.D.filter(onFarm).forEach((d) => { const k = d.store + "|" + (d.site || ""), x = (m[k] = m[k] || { store: d.store, site: d.site || "", inn: 0, out: 0, crops: {} }); x.inn += cleanT(d); x.crops[d.crop] = (x.crops[d.crop] || 0) + cleanT(d); });
    F.O.forEach((o) => { const k = o.store + "|" + (o.site || ""), x = (m[k] = m[k] || { store: o.store, site: o.site || "", inn: 0, out: 0, crops: {} }); x.out += cleanT(o); x.crops[o.crop] = (x.crops[o.crop] || 0) - cleanT(o); });
    F.O.filter((o) => o.kind === "transfer" && o.toSite).forEach((o) => { const k = o.toStore + "|" + o.toSite, x = (m[k] = m[k] || { store: o.toStore, site: o.toSite, inn: 0, out: 0, crops: {} }); x.inn += cleanT(o); x.crops[o.crop] = (x.crops[o.crop] || 0) + cleanT(o); });
    return Object.entries(m).map(([k, x]) => { const left = x.inn - x.out, main = Object.keys(x.crops).sort((a, b) => x.crops[b] - x.crops[a])[0];
      const bag = /bag/i.test(x.store); let cap = bag ? x.inn : Number(F.CAP[k]) || 0; const m3 = Number(F.CM3[k]) || 0;
      if (!bag && m3 && main) cap = m3 * (Number(F.DENS[main]) || DENS0[main] || 0.75);
      return { ...x, left, cap, bag, main: left > 0.005 ? main : null, pct: cap ? left / cap * 100 : null }; });
  }
  return { adj, payT, cleanT, priceOf, valueOf, saleOf, onFarm, sales, termsOf, dueOf, dleft, levels, all };
}

/* ---------- workshop ---------- */
export function workshop(F) {
  const m2 = (m) => String(m.meter2 || "").trim();
  const cur = (m, iv) => iv.meter === "2" && m2(m) ? num(m.reading2) : num(m.reading);
  function ivState(m, iv) {
    const hrs = iv.unit === "months" ? null : num(iv.every), mo = iv.unit === "months" ? num(iv.every) : num(iv.months), out = [];
    if (!hrs && !mo) return "none";
    const last = num(iv.lastAt), c = cur(m, iv);
    if (hrs && last != null && c != null) { const left = last + hrs - c; out.push(left < 0 ? "bad" : left <= hrs * 0.1 ? "warn" : "ok"); }
    const ld = iv.lastDate ? new Date(String(iv.lastDate).slice(0, 10) + "T00:00:00") : null;
    if (mo && ld && !isNaN(ld)) { const d = new Date(ld); d.setMonth(d.getMonth() + mo); const days = Math.round((d - new Date()) / 864e5); out.push(days < 0 ? "bad" : days <= 14 ? "warn" : "ok"); }
    if (!out.length) return "warn";
    return out.includes("bad") ? "bad" : out.includes("warn") ? "warn" : "ok";
  }
  const problems = F.logs.filter((l) => l.type === "issue" && !l.resolved);
  const due = []; F.machines.forEach((m) => (m.intervals || []).forEach((iv) => { const s = ivState(m, iv); if (s === "bad" || s === "warn") due.push({ m, iv, s }); }));
  const itemCost = (it) => { const p = num(it.price), q = num(it.qty); return p == null ? 0 : p * (q == null ? 1 : q); };
  const logCost = (l) => (l.items || []).reduce((a, it) => a + itemCost(it), 0);
  return { problems, due, logCost, preToday: F.prestart.filter((p) => p.date === today()) };
}

/* ---------- spray ---------- */
export function spray(F) {
  const add = (d, n) => { const x = new Date(d + "T00:00:00"); x.setDate(x.getDate() + n); return x.toLocaleDateString("en-CA"); };
  const t = today(), active = [];
  F.jobs.forEach((j) => { const w = j.whp || {}; [["graze", "No grazing"], ["harvest", "No harvest"]].forEach(([k, l]) => { if (w[k]) { const until = add(j.date, w[k]); if (until > t) active.push({ pads: j.paddocks || [], what: l, until }); } }); });
  active.sort((a, b) => a.until.localeCompare(b.until));
  // chemical $/unit: average paid ex GST in the latest season the chemical was bought
  const unitPrice = (id) => { const ps = F.purch.filter((p) => p.productId === id && +p.qty > 0 && +p.totalExGst > 0); if (!ps.length) return null;
    const sOf = (p) => p.season || (p.date || "").slice(0, 4), s = ps.map(sOf).sort().pop(), u = ps.filter((p) => sOf(p) === s);
    return u.reduce((a, p) => a + +p.totalExGst, 0) / u.reduce((a, p) => a + +p.qty, 0); };
  const toBase = (q, u) => (u === "mL" || u === "g" ? q / 1000 : q);
  // rates are per ha, or per 100 L of water (wetters, adjuvants, tank cleaners)
  const haQ = (p, water) => /\/100L$/.test(p.unit || "") ? { r: p.rate != null && water ? p.rate * water / 100 : null, u: p.unit.split("/")[0] } : { r: p.rate, u: p.unit };
  const jobCost = (j) => (j.products || []).reduce((a, p) => { const up = unitPrice(p.productId), h = haQ(p, j.water); return up == null || h.r == null || !j.areaHa ? a : a + up * toBase(h.r * j.areaHa, h.u); }, 0);
  return { active, jobCost };
}
