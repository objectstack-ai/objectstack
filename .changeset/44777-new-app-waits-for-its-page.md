---
"@object-ui/app-shell": patch
---

New blank app: the dialog stays on screen until the new app has opened, and the new app's page says it is loading.

Clause-②: no
Metadata-protocol: none

After Create, the dialog closed at once and the console drew the page's empty
grey frame until the server had answered the app list again. On a slow
environment that was several seconds of a nearly black screen in the dark
theme. The dialog now keeps showing "Creating…" until the app's page has drawn,
and the "Created" notice appears with the app.

The page a new app opens on, the one that says its menu is empty, was blank
while the console read the app's stored menu. It now says it is loading.
