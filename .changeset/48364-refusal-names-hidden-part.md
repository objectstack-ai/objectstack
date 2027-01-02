---
"@object-ui/components": patch
"@object-ui/i18n": patch
"@object-ui/plugin-form": patch
---

Clause-②: no
Metadata-protocol: none

A save refused over a value in a part of the form that a rule hides (a child table, a group of fields, a tab or a single field) now says which part it is, and which fields to change to bring it back. Before, the message named only the field, which was nowhere on the screen. Nothing typed is dropped, and the hidden part stays hidden.
