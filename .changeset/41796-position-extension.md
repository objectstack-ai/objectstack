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

feat: an admin adjusts the permission sets of an installed app's position — `position_extension` (ADR-0168 D3.2)

Clause-②: yes — new published type `position_extension` and stack collection `positionExtensions`; contract L2 at CONTRACT_REVIEW_TIER via the seat
Metadata-protocol: added

A customer can now keep a difference on a position an installed app declares, without forking the app: a `position_extension` item in the app's paired `.custom` package names the position (`extend`), the permission sets it distributes in addition (`addSets`, each `{ name, package? }`), and the app's own sets it no longer distributes (`removeSets`). Deleting the item returns exactly the app's declaration, and a set the app adds in a later version arrives on the adjusted position with no customer action.

- **Who may write it.** Only the app's pair (`<app id>.custom`). `os validate`, `os build`, `defineStack`, the install and the item doors refuse `positionExtensions` on any other package. The built-in audience anchors (`everyone`, `guest`), the reserved built-in identities and positions the platform ships are not adjustable.
- **What the item doors judge** (save, draft publish, restore): the position is the app's; each added set resolves to exactly one set, is not one the app already declares, is not also removed, and is not an agent ceiling set; each removed set is one the app's position declares; an item that adds and removes nothing is refused with the prescription to delete it.
- **One reading of what a position grants.** `positionGrantedSets` (`@objectstack/core`) answers the app's sets less the removed ones, then the added ones, each read where it belongs: the app's sets from the app's package (a same-named set of another package never stands in), an added set from the package it names, or the environment's reference when it names none. The authorization resolver, the explain engine, the delegated-administration gate, the agent-account and agent-ceiling assignment gates, the access upgrade report and the boot reference report all read it.
- **Fail closed.** A stored item the schema cannot read makes the position distribute no set at all, the app's included, and a delegated administrator's assignment writes on that position are refused (503) until it is repaired or deleted. A delegated administrator whose allowlist does not cover an added set cannot assign the position (403 `DELEGATION_SCOPE_VIOLATION`). An added set whose package was uninstalled grants nothing and is named by the boot reference report.
- **Setup's position list.** `GET /api/v1/meta/position?include=grants` adds `_adjustment` per position: `status`, `adjusted`, `addedSets`, `removedSets` and the app's own list (`appPermissionSets`).
- **Studio.** The type has a translated label and description in the metadata forms, and Studio's draft changes panel counts pending position extensions in every shipped locale.
