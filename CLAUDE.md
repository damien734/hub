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
- Apps: index (app.js: dashboard, admin, backup, reports), grain, workshop, chemicals, spray (Spray Diary), ask.
- Test with Playwright + fake Firebase modules (see /home/claude/work: home.js, fake/, fakecore.js).
- Never commit data exports (they contain prices); the repo is public.
