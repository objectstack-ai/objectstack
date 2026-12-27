---
'@object-ui/app-shell': patch
'@object-ui/layout': patch
'@objectstack/service-datasource': patch
---

fix(app-shell): a menu entry whose `url` names its own app is marked while its page is open

Clause-②: no
Metadata-protocol: none

A `url` entry such as `/apps/setup/system/settings/auth` opens `/apps/com.objectstack.setup/system/settings/auth`, the app's one address. The menu compared the two as text, so the entry was never the current page: its row was not marked, a closed group that holds it stayed closed, and in an app with areas its area was not chosen. Every such entry of Setup was affected.

- The sidebar, the `nav:menu` block and the lookup that names a list page in Setup after its entry now read such an entry on the app's own address. Its link goes there directly, without a redirect. An entry that points into another app is unchanged.
- Of two entries that open one path with different queries, the one whose query the page carries is marked.
- An entry that opens the app's root is marked on that address only, not on every page of the app that no other entry opens.
- The Datasources entry of Setup now names the page it opens, `/apps/setup/metadata/datasource`. The old address still redirects there.

No app has to change.
