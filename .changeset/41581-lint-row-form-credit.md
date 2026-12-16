---
'@objectstack/lint': patch
---

fix(lint): a grid with authored `inlineColumns` credits the fields its row form draws

Clause-②: no
Metadata-protocol: none

`field-no-consumers` now reads a placed relationship with authored `inlineColumns` the way the Console renders it. When the relationship's form factor is the grid (`inlineEdit: 'grid'`, or no `inlineEdit`), the Console still offers each row a form. That form draws the child's row-form fields (`deriveInlineRowFormFields`), and the Console offers it when one of those fields is missing from the authored columns, compared by field name (`isInlineRowFormOffered`). The lint now credits those fields as drawn under the same condition. Before, it counted only the authored columns, so a child field shown only in the row form was reported as shown nowhere.

Unchanged: a relationship with no `inlineColumns` (or an empty list) still credits the derived grid and its row form. `inlineEdit: 'form'` with authored `inlineColumns` still credits only the columns, because that row form opens with no field list. When the columns name every row-form field, the form is not offered and nothing beyond the columns is credited.
