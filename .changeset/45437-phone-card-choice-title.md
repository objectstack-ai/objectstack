---
'@object-ui/plugin-grid': patch
---

fix(plugin-grid): a phone card titled by a choice field shows the option's label, not the stored code

Clause-②: no
Metadata-protocol: none

On a phone a list draws each record as a card titled by the object's `nameField`. When that field was a choice (`select`, `radio`, `multiselect`, `checkboxes`, `tags`, or a text field with an `options` list), the title read the stored code, `plan`, where the table's cell reads the option's label, *The Plan*. The title is now drawn as the table's cell is, in the reader's language. A title of any other field is unchanged.
