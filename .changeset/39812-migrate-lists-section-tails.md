---
'@objectstack/spec': patch
---

fix(spec): `os migrate meta --from 18 --write` lists the `_sections` translation tails of a record form it deletes

Clause-②: no
Metadata-protocol: none

When the protocol-19 form move deletes an internal record form, the migration now lists each `objects.OBJECT._sections.NAME` translation tail that only that form named, beside the form's `_views` tails, with what to do: delete the tail unless a form, field group or page of another package still names the section. Before, only the `_views` tails were listed, and `os validate` reported the `_sections` tails as unknown translation targets one step later. A section the object's field groups (its own or those of an `objectExtensions` entry of this stack that extends it), a moved form, a view form or a page still names is not listed, because its translation is still read; a form's sections are read as the parse reads them, `sections` when present, else the legacy `groups`. The tails are left in place, as before.
