---
'@object-ui/components': patch
---

fix(components): `action:menu` and `action:group` draw a member's inline locale map in the reader's language

Clause-②: yes (widening)
Metadata-protocol: added

Each member of an `action:menu` or `action:group` now runs through `useActionTextLocalizer` before it is drawn and before it runs, as an `element:button` inline action does: its `label`, `confirmText`, `successMessage`, `errorMessage`, `description` and `disabledReason`, given as an inline locale map, resolve to the reader's language, so the item, the confirm prompt, the param dialog and the toast read one language. The menu's and the group's own trigger `label` resolve the same way. A plain string draws as before. A named member with no `label` is also looked up in the translation bundle at `_actions.NAME.label` now, falling back to its `name` as before. The members of an `action:bar`'s overflow menu are not looked up again: they keep the texts the page resolved for them.
