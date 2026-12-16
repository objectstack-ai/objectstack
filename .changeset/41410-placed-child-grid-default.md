---
'@object-ui/plugin-form': minor
'@objectstack/spec': minor
'@objectstack/lint': minor
'@objectstack/platform-objects': patch
---

feat(plugin-form): a placed child's rows are edited in a grid unless its relationship writes `inlineEdit: 'form'`

Clause-②: yes (an absent key's meaning changes: auto-pick → grid)
Metadata-protocol: semantic

A child that a field group of its parent places in the parent's form (`fieldGroups[].relatedList`) is edited in that form as an editable line-item grid or as a list whose rows open the child's full form. The relationship's `inlineEdit` chooses: `'grid'` or `'form'`.

Until now, with `inlineEdit` left out, the console picked the form factor from the child's fields: one long-text, JSON or address field, two file or image fields, or more than eight editable fields switched the parent's entry grid to the per-row form. Adding a ninth field or a notes field to a child changed the parent's form with nothing in the metadata saying so. Now a placed child with no `inlineEdit` is always the grid, and the per-row form is drawn only where `inlineEdit: 'form'` is written. A `textarea` is a grid cell, and a grid row still opens the child's full form when that form has fields the cells leave out (rich text, JSON), so no field becomes uneditable.

To keep the per-row form for a child that used to get it without a declaration, write `inlineEdit: 'form'` on its relationship field. `os lint` now suggests a declaration (`relationship/placed-child-form-factor`, a suggestion that never fails a run) on a placed child with long-text or JSON fields and no `inlineEdit`. The same holds where a page's `object-master-detail-form` block names the child in `details[]` without an `inlineMode`: it reads the relationship's `inlineEdit`, and absent is the grid. Every child the shipped examples place declares its form factor and is unchanged: the line-item children (invoice, expense and opportunity lines) declare `inlineEdit: 'grid'`, and the showcase's task, which the "New Project + Tasks" page drew as the per-row form without a declaration, now declares `inlineEdit: 'form'`.

The Studio field form's help text for `inlineEdit`, the refusal a boolean `inlineEdit` meets, the `os migrate meta --from 18` guidance and the field reference docs now all say the same thing: left out, `inlineEdit` is `'grid'`, whatever the child's fields. `@objectstack/platform-objects` ships the Studio's translated `inlineEdit` help text, which changes the same way in every locale.
