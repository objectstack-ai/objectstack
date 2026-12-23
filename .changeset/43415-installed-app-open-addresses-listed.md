---
'@objectstack/metadata': patch
'@objectstack/cloud-connection': patch
'@objectstack/cli': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(cloud-connection): an app's addresses that need no sign-in open at its install, and the install lists them

Clause-②: yes (widening)
Metadata-protocol: none

Who sees it: an administrator who installs or upgrades an app on a running server, and the author of an app that declares an endpoint with `authRequired: false`.

- **Such an endpoint works from the install on.** An installed app's endpoint that needs no sign-in is served like the app's other endpoints: from the install, through an upgrade, until the app is uninstalled. Its rate limit applies, a caller who is not signed in reads and writes only what your permissions grant such callers, and a package the server booted with keeps its route.
- **The install says so.** When an app opens such addresses, the result lists them: "This app opens 1 address that anyone can call without signing in:" and the address. `os package install`, the app's marketplace page, an install from your organization's list and the package import in Setup all show it. An upgrade lists them again and marks the ones it adds as new. An app that opens none shows nothing.
- **The list stays with the app.** The app's marketplace page shows it for as long as the app is installed.
- **After you upgrade the server.** An app that is already installed opens such addresses at the next start. The server log names them, and the app's marketplace page lists them from then on. To keep an address closed, uninstall the app.

New and optional: `openAddresses` on the answer of `POST /marketplace/install-local` (each with `kind`, `method`, `path`, `name`, `packageId`, and `new` on the ones an upgrade adds), on each app `GET /marketplace/install-local` lists, and on the install record.
