---
'@object-ui/app-shell': patch
---

fix(console): the validation-rule drawer shows no developer notes as help, offers the rule kind as a list, and is read-only on a locked object

Clause-②: no
Metadata-protocol: none

Three changes to the drawer that opens a validation rule from an object's Related panel in Studio:

- The rule form no longer shows the platform's developer notes (backticks, ADR references) as help text under each field. A form the drawer reads from the object type's served schema draws no schema text as help; the field editor and the index editor keep the help they had.
- The rule kind (`type`) is a list of the kinds the served schema allows, instead of a free-text box. Picking another kind redraws the form for that kind and keeps only the keys that kind accepts, so a save sends no key the new kind refuses. The same applies to any form whose served schema is a union whose members each fix one key to their own value.
- On an object its edit page will not save (a package-locked object, an account without the Manage Metadata permission, a read-only package area), the drawer now says so: a notice with the page's own reason, read-only fields, and no "Save into object". Before, the drawer offered the save.

No metadata changed. Nothing to migrate.
