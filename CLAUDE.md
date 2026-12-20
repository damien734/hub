# Gunnadoo Command Centre — notes for Claude

- Static site on GitHub Pages (damien734.github.io/hub), Firebase Auth + Firestore + AI Logic (Gemini).
- Before every commit that changes code, run `./bump-version.sh` (stamps ?v= on shared code and writes
  version.json; pages compare it with BUILD and reload themselves once) so phones pick up the new
  core.js / app.js / firebase-config.js straight away (GitHub Pages caches files ~10 minutes).
- Changes to `firestore.rules` are NOT deployed by pushing: send the user the updated rules to
  paste into Firebase console > Firestore Database > Rules > Publish, and say so.
- Prices, contracts, NGR share % are admin-only (grain_pricing, chem_purchases, workshop_prices, Firestore rules).
  Workshop records are stored without prices: workshop.html's secureDb() moves any price / $ text into
  workshop_prices (paths like "fluids|2|price"); admins merge them back with applySecret (core.js).
- Offline: core.js turns on Firestore's persistent cache and sw.js caches the app shell; db writes resolve once
  stored on the phone (badge shows what's waiting). Shared dashboard/report sums live in farmdata.js.
- Apps: index (app.js: dashboard, admin, backup, reports), grain, workshop, chemicals, spray (Spray Diary), ask, rain (Rain Chart).
- rain.html: rain_props (gauges), rain_records (id gaugeId_year: days{"MMDD":mm}, months{m: mm | null = not recorded}),
  rain_bom (extra Culcairn months). Culcairn BOM 074188 monthly 1912–Jun 2022 is embedded in the page (BOM0) for deciles.
- paddocks.html (Paddock Maps): boundaries + landmarks live ONLY in Firestore maps_data/main (JSON strings, Firestore can't
  hold nested arrays); never commit boundary files. Crops/t/ha come live from grain_deliveries + grain_settings/padcrops,
  withholding from spray_jobs. Names match loosely (norm(): case, spaces, Nth/Sth) plus each paddock's aliases.
  Only Damo (damschneider@hotmail.com, isHistoryEditor in rules) may write maps_data or use "Treat as one"; everyone else views.
  A paddock with linkedTo (e.g. W8 → W9) keeps its own boundary/ha but shares the group's crop, yield (over group ha) and withholding.
  Merging sets mergedFrom on moved grain_deliveries and mergedFrom[] on spray_jobs.
- Test with Playwright + fake Firebase modules (see /home/claude/work: home.js, fake/, fakecore.js).
- Never commit data exports (they contain prices); the repo is public.
