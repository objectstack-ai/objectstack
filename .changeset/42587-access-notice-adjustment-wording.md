---
'@objectstack/plugin-security': patch
'@objectstack/objectql': patch
---

fix(plugin-security): the access notice names adjustments, not an upgrade, when no app was upgraded since they were written, and names each adjusted item by its label

Clause-②: no
Metadata-protocol: none

The access notice an administrator receives at startup said a package upgrade renamed, removed or collided with something, even when its only findings were the administrator's own access adjustments and no app had been upgraded since they were made. When every adjustment row records the app version it was written on (`basedOn`) and that version is the one installed, the notice now uses its own title and opening (`securityAccessAdjustmentNotice*`, in every locale). The findings, their classes, what they ask and the notification's digest are unchanged.

Each adjustment line now names the permission set, position or object by its label in the recipient's language: a set or position by its translation key (`permissions.NAME.label` / `positions.NAME.label`) with the app's authored label as the fallback, and an object by its label param. The upgrade plan (`os package install --dry-run`) keeps API names.

An object extension's `basedOn` now survives registration: `objectExtensionContribution` carries it, so `getObjectExtensionsOf` returns it, and a pair whose object default visibility was set on the installed version gets the adjustment wording too. The served object does not carry `basedOn`.
