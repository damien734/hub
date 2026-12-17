// Shared by the Spray Diary and Chemical Costs: read a chemical label photo with Gemini and put it in the
// shared chemical list (chem_products), its label facts (chem_labels) and a small copy of the photo
// (chem_photos). Whatever one app adds, the other sees straight away. No prices are stored here:
// a new chemical shows "price needed" in Chemical Costs until a purchase is added.
// Callers pass in their own scanner / database so core.js is only loaded once per page.

export const WHP_SHAPE = `{"harvest":{"default":days or null,"crops":{"Wheat":days,"Barley":days,"Oats":days,"Canola":days,"Faba Beans":days,"Lupins":days,"Pasture":days}},"graze":{same shape},"esi":days or null}`;
export const WHP_RULES = `Days as numbers (weeks x7). "Not required when used as directed" = 0. Only include crops the label covers (winter cereals = Wheat, Barley, Oats; pulses = Faba Beans, Lupins). Unknown = null.`;
const slug = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || ("chem-" + Date.now());

// shrink a phone photo to a readable ~1400px JPEG so it fits comfortably in the database
export async function shrinkPhoto(file, max = 1400, q = 0.62) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url; });
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    let d = c.toDataURL("image/jpeg", q);
    if (d.length > 700000) d = c.toDataURL("image/jpeg", 0.45);
    return d.length > 900000 ? null : d;
  } catch (e) { return null; } finally { URL.revokeObjectURL(url); }
}

/**
 * scanner: result of getScanner(); CH: makeDb("chem_"); products: Map id -> product; who: the user's name.
 * Returns { id, r (what was read), added (new to the list), labelAdded (label facts filled in) }.
 */
export async function scanChemLabel(file, { scanner, CH, products, labels, who }) {
  if (!scanner) throw Object.assign(new Error("Label scanning isn't switched on for this site yet."), { code: "off" });
  const r = await scanner.json(`This is a photo of an Australian agricultural chemical label (it may be part of a drum or pack). Read it and return JSON only:
{"name":"full product name as on the label","active":"active constituent(s) with concentration","type":"herbicide|fungicide|insecticide|adjuvant|tank cleaner|seed treatment|fertiliser|other","unit":"L or kg (how it's sold)","apvma":"APVMA approval / registration number","registrant":"company","batch":"batch number","expiry":"date or null","pack":"pack size","group":"mode of action group e.g. Group 1","crops":"crops / situations it's registered for, short","rates":"short summary of the main broadacre rates per ha (cereals, canola, pulses, fallow)","whp":"short summary of withholding periods (harvest, grazing, ESI)","whpData":${WHP_SHAPE},"rainfast":"or null","reentry_hours":number or null,"droplet":"label droplet size or null","notes":"key restrictions: spray drift, buffer zones, plant-back"}
${WHP_RULES} Use null for anything you can't read. Don't guess numbers.`, { images: file });
  if (!r || !r.name) throw new Error("Couldn't read a product name. Try a clearer, closer photo of the front of the label.");
  const unit = String(r.unit || "").toLowerCase() === "kg" ? "kg" : "L";
  let id = [...products.entries()].find(([, x]) => (x.name || "").toLowerCase() === r.name.toLowerCase())?.[0], added = false;
  if (!id) {
    id = slug(r.name); if (products.has(id)) id += "-" + Date.now().toString(36).slice(-4);
    await CH.doc("products/" + id).set({ name: r.name, active: r.active || "", unit, type: (r.type || "").toLowerCase() || null, typeV: 2, apvma: r.apvma || null, group: r.group || null,
      unconfirmed: !r.active, addedBy: who || "", addedFrom: "label photo", createdAt: new Date().toISOString() });
    products.set(id, { name: r.name, active: r.active, unit, type: r.type });
    added = true;
  }
  // label facts in the shape the Chemical Costs label list shows; only fill a missing label (never overwrite a researched one)
  const facts = { productName: r.name, apvmaNo: r.apvma || "", registrant: r.registrant || "", labelActive: r.active || "", crops: r.crops || "", rates: r.rates || "", whp: r.whp || "",
    whpData: r.whpData || null, rainfast: r.rainfast || "", docType: "label", source: "label photo", hasPhoto: false, checked: new Date().toLocaleDateString("en-AU"),
    other: [r.group, r.droplet && ("Droplet: " + r.droplet), r.notes, r.reentry_hours != null && `Re-entry ${r.reentry_hours} hrs`, r.pack && ("Pack " + r.pack)].filter(Boolean).join(" · ") };
  let labelAdded = false;
  const photo = await shrinkPhoto(file);
  if (photo) { try { await CH.doc("photos/" + id).set({ data: photo, at: Date.now(), by: who || "" }); facts.hasPhoto = true; } catch (e) { console.warn("label photo not saved", e); } }
  if (!labels || !labels.get(id)) { await CH.doc("labels/" + id).set(facts); if (labels) labels.set(id, facts); labelAdded = true; }
  else if (facts.hasPhoto && !labels.get(id).hasPhoto) { await CH.doc("labels/" + id).update({ hasPhoto: true }).catch(() => {}); }
  return { id, r, added, labelAdded };
}

// show a saved label photo full screen
export async function showLabelPhoto(CH, id, title) {
  const s = await CH.doc("photos/" + id).get().catch(() => null);
  const d = s && s.exists && s.data().data; if (!d) { alert("No photo saved for this label."); return; }
  const w = document.createElement("div");
  w.style.cssText = "position:fixed;inset:0;z-index:999;background:rgba(0,0,0,.88);display:flex;flex-direction:column;align-items:center;justify-content:center;padding:12px";
  w.innerHTML = `<div style="color:#fff;font:600 16px system-ui;margin-bottom:8px;text-align:center">${String(title || "").replace(/[<>&]/g, "")} – tap to close</div><img src="${d}" style="max-width:100%;max-height:85vh;object-fit:contain;border-radius:8px">`;
  w.onclick = () => w.remove(); document.body.appendChild(w);
}
