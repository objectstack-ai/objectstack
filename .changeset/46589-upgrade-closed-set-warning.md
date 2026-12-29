---
"@objectstack/cloud-connection": patch
"@objectstack/cli": patch
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

fix(marketplace): an upgrade that leaves an adjusted permission set granting nothing says so

Clause-②: no
Metadata-protocol: none

An organization can adjust the permission sets an app ships. When the app's next version no longer fits an adjustment, the platform closes the set: it grants nothing until an administrator acts. The upgrade used to report success and say nothing about it.

- **The install answer names it.** `POST /api/v1/marketplace/install-local` lists each set the upgrade closes in `advisories`, with how many people hold it and the way back. A count that could not be read is `null`, never 0. When another finding stops the upgrade, the refusal carries the same list in `error.details.advisories`. The upgrade is not stopped for it, and what is granted does not change.
- **The CLI and the Console print it.** `os package install` prints it on success and on a stop for access or schema changes. The Console's install result and its confirmation dialog show it, with a link to Upgrade Notices.
- **Upgrade Notices** lists an adjustment that cannot be applied under "Needs your attention", with a sentence for its own kind (permission set, position or object).
- **The permission set's page** no longer shows the app's ticks for a set that grants nothing. Adjust still starts from the app's set.

Nothing to migrate.
