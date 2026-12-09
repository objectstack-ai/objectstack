---
"@object-ui/i18n": patch
"@object-ui/app-shell": patch
---

Clause-②: yes (widening)
Metadata-protocol: none

`useObjectLabel()` gains two readers for shared picklists: `picklistLabel(picklistName, fallback)` reads `picklists.NAME.label`, and `picklistOptionLabel(picklistName, optionValue, fallback)` reads `picklists.NAME.options.VALUE`. Both index the bundle directly, so an option value that contains dots resolves, and both read the same keys the server's picklist translation reads. A bundle that translates only picklists is now discovered as an app namespace. Nothing existing changes.

Studio's picklist page shows the reader's translation beside the list's source label and beside each option's source label, the options other packages add and the customer's own added values included. Where the bundle has no translation, or the translation equals the source, nothing is added.

On a read-only package that Studio customizes, the permission-set matrix's locked controls now say that the set stays as installed and that "Save as new" makes an editable copy in this environment's customization. Before, they said to switch to or create a writable package. Elsewhere the reason is unchanged.

The toast after granting a package's suggested permission set to the Everyone position now names the position in words ("all signed-in users (the Everyone position)"), as the prompt does, instead of the machine name `everyone`.
