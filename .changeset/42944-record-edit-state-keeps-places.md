---
'@object-ui/plugin-detail': patch
'@object-ui/fields': patch
---

fix(ui): pressing Edit on a record with many fields keeps the fields in place and gives each input its room

Clause-②: yes (widening)
Metadata-protocol: none

- **Fields keep their place.** In a record page's edit state a section draws the fields the page was showing first, in the same order and the same number of columns, and the empty fields it had left out after them, in authored order. The split is taken when the edit starts and held until it ends, so typing or clearing a value moves nothing. Before, the empty fields came back in between, and most fields jumped to another row or column. The cost: while editing, an empty field no longer sits beside its authored neighbours. With "Show empty fields" on, the authored order stays. A section with no value at all still opens at its own place in the edit state.
- **Each row reads like the record form's.** The label is above the input and rows are spaced. Before, the label took a fixed column beside the input and rows touched, so in three columns a lookup showed one or two characters of its value. The read state looks as before.
- **An empty file field is one button.** It takes one cell with an Upload button instead of a full-width dropzone; a file dropped on the button is still uploaded. Forms keep the dropzone.
- **API.** `FileField` now honours the `compact` prop its published props already declare. `InlineFieldInputProps` gains the optional `compact`, which reaches it. The plain text input of the edit state is as tall as the inputs beside it, and a 44 px target on a phone.

Nothing to migrate.
