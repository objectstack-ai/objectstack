---
'@object-ui/app-shell': patch
---

fix(console): the validation-rule drawer shows no developer notes as help, offers the rule kind as a list, and holds its save in a read-only package

Clause-②: no
Metadata-protocol: none

Three changes to the drawer that opens a validation rule from an object's Related panel in Studio:

- The rule form no longer shows the platform's developer notes (backticks, ADR references) as help text under each field. A form the drawer reads from the object type's served schema draws no schema text as help; the field editor and the index editor keep the help they had.
- The rule kind (`type`) is a list of the kinds the served schema allows, instead of a free-text box. Picking another kind redraws the form for that kind and keeps only the keys that kind accepts, so a save sends no key the new kind refuses. The same applies to any form whose served schema is a union whose members each fix one key to their own value.
- In a read-only package in Studio's "All metadata" area, the drawer shows the package's read-only notice, the form is read-only and "Save into object" is disabled, as the object's own page already does.

No metadata changed. Nothing to migrate.
