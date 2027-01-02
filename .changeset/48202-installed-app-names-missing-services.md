---
'@objectstack/cloud-connection': patch
'@objectstack/core': patch
'@objectstack/runtime': patch
'@objectstack/cli': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
'@object-ui/console': patch
---

fix(cloud-connection): an installed app that needs a service the server does not run says so

Clause-②: yes (widening)
Metadata-protocol: none

- Installing an app whose `requires` list names a service this server does not run now answers a warning: which services, what does not work without them, and how to turn them on. Before, the install reported success, and the app's flows or approvals never ran. Nothing is refused, and the status is as before.
- `POST /api/v1/marketplace/install-local` carries it in `advisories`, as an entry of rule `required-capability-not-running` with the fields `packageId` and `capabilities` (`[{ capability, edition }]`). A dry run, an upgrade, a reinstall and an unmanaged copy answer the same. The answer about a package that lacks nothing is unchanged.
- `os package install` prints the warning, also with `--dry-run`. With `--dry-run` it now prints every advisory of the answer. The Console shows the warning where an install ends: on the package's page, in the Marketplace list and after an import in Studio's package list.
- At each start the server logs one line for each installed app that still lacks a service.
- A service of another edition of ObjectStack is named as that, with no advice to turn it on. In an environment that someone else hosts, the entry carries `hosted: true` and says that whoever provides the environment has to turn the services on.
- `@objectstack/core` exports `CLOUD_TIER_PROVIDER_IDENTITIES`, and `@objectstack/runtime` exports `EMPTY_BOOT_STUB_ID`. `@object-ui/i18n` gains the keys `marketplace.install.missingServices` in every console language.
