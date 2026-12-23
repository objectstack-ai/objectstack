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
- **The install says so.** When an app opens such addresses, the result lists them: "This app opens 1 address that anyone can call without signing in:" and the address. `os package install`, the app's marketplace page, an install from your organization's list and the package import in Setup all show it. An upgrade lists them again and marks the ones it adds as new. An app that opens none shows nothing. When the server cannot read the list at that moment, the result says that instead: the app is installed, it may open some, and where to look.
- **The list stays with the app.** For as long as the app is installed, its marketplace page shows the addresses it opens now.
- **After you upgrade the server.** An app that is already installed opens such addresses at the next start. The server log names them, and the app's marketplace page lists them from then on. To keep an address closed, uninstall the app.
- **If you embed the runtime** and install packages without the install-local ledger, your server serves these addresses too, and it must list them for the installer itself: call `openAddressesOfPackages(metadata, registry, packageIds)` from `@objectstack/cloud-connection` once the packages are registered. It throws when the list cannot be read, which is not the same as none. The types `InstalledOpenAddress` and `AnsweredOpenAddress` are exported with it.

New and optional: `openAddresses` on the answer of `POST /marketplace/install-local` (each with `kind`, `method`, `path`, `name`, `packageId`, and `new` on the ones an upgrade adds), on each app `GET /marketplace/install-local` lists, and on the install record. No key: the app opens none. `null`: the list could not be read.
