---
'@object-ui/app-shell': patch
---

fix(console): the search results page lists only the navigation entries the sidebar shows

Clause-②: no
Metadata-protocol: none

The full-page search inside an app (`/apps/APP/search`) built its list from the app's whole navigation tree and never read an entry's `visible`, so it listed and linked entries the sidebar, the phone menu and the command palette hide: an entry whose `visible` is false, and every entry inside a group whose `visible` is false. It now reads the navigation through the sidebar's own gates, so it lists the same entries the sidebar shows the signed-in member, and searches records only in the objects of those entries.

`visible` stays a display rule: what a member may open is still judged where the record or page is served. No metadata changed. Nothing to migrate.
