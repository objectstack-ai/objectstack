---
'@objectstack/spec': minor
'@objectstack/runtime': patch
'@object-ui/app-shell': patch
'@object-ui/console': patch
'@objectstack/console': patch
---

perf(console): the Studio entry buttons read a slim package list the browser revalidates, instead of downloading every manifest on every page load

Clause-②: yes (widening)
Metadata-protocol: added

A new read, `GET /api/v1/packages/summary`, answers the installed-package list cut to what an entry gate needs: each row's `manifest.id`, `manifest.name`, `manifest.scope`, `manifest.namespace` and the server's `writable` verdict, kernel packages included, in the full list's own row nesting. It is declared as `ListPackageSummariesResponseSchema` in `@objectstack/spec/api`. It has the read gate of `GET /api/v1/packages` (`studio.access` or `setup.access`; a refused caller gets `403` with or without a validator) and refuses any query parameter `400 VALIDATION_ERROR`.

The answer carries `Cache-Control: private, no-cache` and a weak `ETag` that is the hash of the answer being sent; a request whose `If-None-Match` names it is answered `304` with no body. Because the hash covers the answer itself, any change to these members (a package installed, removed or turning read-only, by a client or by a server-side producer such as an agent) changes the validator. No registry counter goes on the wire.

The console's app → Studio entries (the app bar's Edit app, the sidebar's Design, a page's Edit in Studio) and a shared list view's "Save to this view" now read this summary with `cache: 'no-cache'` instead of the full `GET /api/v1/packages` with `no-store`. On a hosted tenant the full list was 605 KB per full page load; the summary is a few KB, and a reload whose list has not changed answers `304`. The console's own package writes still drop the held list. Studio's package pages and every other reader keep the full `GET /api/v1/packages`, unchanged.

Nothing to do on upgrade.
