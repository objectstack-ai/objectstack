---
'@objectstack/plugin-security': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(security): an accepted app default that an upgrade takes away from everyone says so on the page

Clause-②: yes (widening)
Metadata-protocol: none

An administrator accepts an app's permission set for every member. If a later version of the app adds a permission that cannot be given to everyone, drops `isDefault: true` or no longer ships the set, or an administrator switches the app off, the server stops giving it, and members lose what it granted. Until now Studio and the Marketplace still called it granted, Setup's Everyone position no longer listed it, and only the server log said why.

- `GET /api/v1/security/suggested-bindings` answers two more keys on an accepted row: `in_force`, and with `in_force: false` the cause as a code, `not_in_force: { kind }`. The kinds are `forbidden_bit` (with `bit`), `not_default`, `not_served`, `other_package` (with `package_id`) and `name_refused`. The accept answers the row with the same keys.
- Studio, the Marketplace and the Everyone position in Setup show such a set as not in effect, say why in the reader's language, and keep the button that revokes it.

Who has access does not change: the same sets are given and withheld as before.

`readAcceptedEveryoneSets` names the same cause on each withheld set (`cause`, `suggestionId`), and `AcceptanceNotInForce` is exported as its type.
