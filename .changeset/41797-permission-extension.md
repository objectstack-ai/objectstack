---
'@objectstack/spec': minor
'@objectstack/metadata-protocol': minor
'@objectstack/core': minor
'@objectstack/objectql': patch
'@objectstack/plugin-security': minor
'@objectstack/rest': minor
'@objectstack/cloud-connection': patch
'@objectstack/platform-objects': patch
'@object-ui/i18n': patch
---

feat: an admin changes cells of an installed app's permission set, and authorization enforces the changed set everywhere — `permission_extension` (ADR-0168 D3.3)

Clause-②: yes — new published type `permission_extension` and stack collection `permissionExtensions`; contract L2 at CONTRACT_REVIEW_TIER via the seat
Metadata-protocol: added

A customer can now keep a difference on a permission set an installed app ships, without cloning it: a `permission_extension` item in the app's paired `.custom` package names the set (`extend`) and the app (`package`), and carries only the cells it changes — `objects` (the eleven object bits and `readScope` / `writeScope`), `fields` keyed `object.field` (`readable` / `editable`), `systemPermissions` (`add` / `remove`) and `tabPermissions`. Per cell, the customer's value where the item names the cell, the app's current value everywhere else: a later app version that adds an object or a field arrives on the adjusted set, and the item is never rewritten. Deleting the item returns exactly the app's set.

- **Who may write it.** Only the app's pair (`<app id>.custom`), and `package` must be the pair's base. `os validate`, `os build`, `defineStack`, the install and the item doors (save, draft publish, restore) refuse `permissionExtensions` on any other package. A platform set is not adjustable, and the target must be a set the app ships. An item that changes no cell is refused with the prescription to delete it.
- **One composition point.** The security catalog (`createSecurityCatalogReader`, `@objectstack/core`) composes the app's set with its pair's item at every read — by-name resolution, a holder's sets and the list — keeping the app's address (`_packageId`). Every door reads it there: query, export, field masking, the effective object map and `/me/apps` (system permissions and tabs), explain, the agent ceiling (applied after composition, so an item cannot lift it), a personal exception, and the `everyone` suggestion acceptance (an item that adds a high-privilege bit makes the set unacceptable). An app's default set handed to the security plugin as its baseline is judged on its composed body too.
- **Fail closed.** An item the schema cannot read, an unknown cell, or a composed set that fails the set's own shape check makes the set grant NOTHING — never the app's value; the closed set keeps the app's row policies — until the item is repaired or deleted. The boot reference report names each such set with the pair, and lists items written by another package (skipped) or naming a set the app no longer ships (orphan).
- **Setup's permission-set list.** `GET /api/v1/meta/permission?include=usage` adds `_adjustment` per set: `status` (`none` / `adjusted` / `unreadable`), the set in force (`composed`) and every cell with its source (`app` / `adjusted` / `added`) and, adjusted, the app's value. The item itself stays the app's original, as Studio reads it.
- **For the floor check.** `isGuestDoorRequestedPermissionSet` (`@objectstack/core`) recognises the set a public form door requests by name.
- **Studio.** The type has a translated label and description in the metadata forms, and Studio's draft changes panel counts pending permission set extensions in every shipped locale.
