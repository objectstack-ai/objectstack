---
'@object-ui/components': minor
---

feat(components): `action:menu` and `action:group` draw a member's inline locale map in the reader's language

Clause-②: yes (widening)
Metadata-protocol: semantic

Each member of an `action:menu` or `action:group` now runs through `useActionTextLocalizer` before it is drawn and before it runs, as an `element:button` inline action does: its `label`, `confirmText`, `successMessage`, `errorMessage`, `description` and `disabledReason`, given as an inline locale map, resolve to the reader's language, so the item, the confirm prompt, the param dialog and the toast read one language. The menu's and the group's own trigger `label` resolve the same way.

A named member is now looked up in the translation bundle too, and the bundle wins over the authored text, a plain string included: `label`, and `confirmText`, `successMessage` and `disabledReason` when the member declares them, are read at `objects.OBJECT._actions.NAME.…`, or at `globalActions.NAME.…` for a member with no `objectName`. On upgrade, a member whose `name` matches a translated action draws the bundle's text; rename the member or remove the bundle entry to keep the authored text. With no bundle entry a plain string draws as before, and a member with no `label` still has none: an icon-only inline button stays an icon, and a menu item falls back to its `name`. The members of an `action:bar`'s overflow menu are not looked up again: they keep the texts the page resolved for them.
