---
"@object-ui/app-shell": patch
---

Clause-②: no
Metadata-protocol: none

A child table whose relationship declares `inlineColumns` offers its per-row form again under the `'grid'` default. The parent form's inline collection keeps the authored columns exactly as declared and now also carries the child's row-form fields, so a row opens the full form whenever it has fields the columns leave out, and those fields can be entered from the parent form again. Comments that still described a form factor picked by the child's shape now say that an absent `inlineEdit` means `'grid'`.
