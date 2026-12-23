# Source of the 设备报修 (equipment repair) test app

Evidence branch, never merged. Material for the card that turns this app into a repeatable internal test fixture.

- `app1.mjs` objects and hooks · `app2.mjs` views, pages, dashboards, reports · `app3.mjs` flows, permissions, positions, docs, email templates, seed, translation
- `load.mjs` saves each item the way Studio does · `data.mjs` creates the records and the expected figures · `personas.mjs` creates four test accounts with passwords generated at run time
- `objectstack.json` the package as `GET /packages/:id/export` answered it (no email templates, seed or translation: the export leaves them out)
- `plan.txt` the 282 test items (Chinese) · `results.tsv` the result of each on `main` 69ac64eb76, 2026-12-22
- `u*.mjs`, `ui.mjs`, `h.mjs`, `lib.mjs` the browser scripts, as they were used once: they print and do not assert

`REPO_ROOT`, `OUT_DIR` and `WORK_DIR` stand for local paths that were removed.
