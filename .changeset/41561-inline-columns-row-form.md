---
"@object-ui/app-shell": patch
---

Clause-②: no
Metadata-protocol: none

A child table whose relationship declares `inlineColumns` offers its per-row form again under the `'grid'` default. The parent form's inline collection keeps the authored columns exactly as declared and, in `'grid'` mode, now also carries the child's row-form fields. The row form is offered when the child has more row-form fields than the grid has columns (the renderer compares the two counts), and the fields it adds can then be entered from the parent form again. A relationship that declares `inlineEdit: 'form'` is unchanged: its row editor is still the child's full form. Comments that still described a form factor picked by the child's shape now say that an absent `inlineEdit` means `'grid'`.
