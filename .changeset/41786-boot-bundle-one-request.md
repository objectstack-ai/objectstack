---
'@object-ui/console': patch
'@objectstack/console': patch
'@object-ui/app-shell': patch
---

perf(console): a full load of an app page downloads the app's metadata bundle once, not twice

Clause-②: no
Metadata-protocol: none

The console's `index.html` asks the app's metadata bundle during parse, by the app segment in the URL, which is the app's package id (`/apps/app.objectstack.hotcrm/…`). The console then asked the same bundle by the app's name (`crm_enterprise`), which only the app list knows. The two URLs differed, so the parse-time answer was never used and every full load downloaded the bundle twice (720 KB each on HotCRM).

Now the console keeps, per app segment it entered, the name it asked the bundle under (`localStorage` key `os:boot:app-bundle`, at most 20 segments). The next load's parse-time read asks by that name and the console adopts its answer: one bundle request per full load. The first load of a segment, a segment that is the app's own name, and blocked storage ask as before. A stale entry costs one request, never a wrong answer: the console only adopts a parse-time read for the exact same URL and headers. The key is cleared on sign-out with the rest of the user's client state.

Revalidation is unchanged by this release. Measured on local Chromium against `examples/app-crm`, a warm reload and a load after a browser restart revalidated the bundle and the translations through the browser's HTTP cache (`If-None-Match` → `304`), before and after this change. A reload on staging that downloaded the bundle again (`200`) was not reproduced locally; it is re-measured there after this release.

Nothing to do on upgrade.
