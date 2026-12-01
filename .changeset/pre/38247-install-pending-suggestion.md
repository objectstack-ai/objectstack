---
'@objectstack/cloud-connection': patch
'@objectstack/cli': patch
---

fix(cloud-connection): the install-local answer names the pending Everyone suggestion an `isDefault` permission set leaves

Clause-②: no
Metadata-protocol: none

A managed `POST /api/v1/marketplace/install-local` of a package declaring a permission set with `isDefault: true` answered "App is now available in this runtime" and said nothing about the set being only suggested for every signed-in member. Installing never accepts the suggestion (ADR-0090 D5), so until a `manage_metadata` holder does, a member without a grant of the set is refused on what it grants.

The answer now carries `pendingSuggestions`: one element per suggestion of the installed package (or of a member of the composed artifact it installed) that the deployment's record holds `pending` for the Everyone position. Each element has the advisory shape of `advisories` (`rule: 'audience-binding-suggestion-pending'`, `severity: 'warning'`, `where`, `path`, `message`, `hint`) plus `suggestionId`, `packageId`, `permissionSet` and `anchor`. The `hint` says where to accept it: Grant on the package's page in the console's Marketplace, or `POST /api/v1/security/suggested-bindings/:id/confirm`. The list is read through the security service's own suggestion listing, which reconciles the record before it reads, so an accepted, dismissed or baseline suggestion is never named. The install accepts nothing. The key is omitted when nothing is pending, when the body declares no `isDefault` set, and when the composition has no security service. A listing that throws is logged once at `warn` with its cause, and the install still succeeds. While a suggestion is pending, the answer's `note` says the app is available only to members holding one of its permission sets.

`os package install` (and so `os deploy`) prints each pending set with its package and the `hint`, after the install summary. An answer without the list prints nothing new.
