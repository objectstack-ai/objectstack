---
'@objectstack/spec': minor
'@objectstack/lint': minor
'@objectstack/objectql': patch
'@objectstack/metadata-protocol': patch
'@object-ui/plugin-detail': patch
---

fix(objectql): a roll-up on Users that names no relationship field counts the records that point at the person, not the ones the person created

Clause-②: yes (widening)
Metadata-protocol: semantic

A `summary` field that names no `relationshipField` takes the child's field that points back to the parent. The platform gives every business object lookups of its own (`created_by`, `updated_by` and `owner_id` to Users, `owning_business_unit_id` to business units, `organization_id` to organizations), and the search met those first. So such a roll-up on Users, on a business unit or on an organization always counted through the platform's column, whatever the author declared: a badge created for Ann by an administrator was counted on the administrator.

- **What an absent `relationshipField` means now.** The child's first authored `lookup` or `master_detail` to the parent that holds one record. With none, a roll-up on Users takes the child's first authored `user` field that holds one person. The platform's column is taken only when the child has neither, and of several the first by name, so `created_by` before `owner_id`. A column the platform stamps (`created_by`, `updated_by`, `organization_id`, `owning_business_unit_id`) stays the platform's when the object gives it a label of its own; an `owner_id` the object declares is the author's. A lookup that holds several records is taken last, as no child row can be matched to one parent by it.
- **`@objectstack/spec`.** `summaryRelationOf(child, parent)` answers that field, from `@objectstack/spec/data`. The engine, the publish check and the check of a landed build all ask it.
- **`@object-ui/plugin-detail`.** The totals row of a related table draws the parent's stored total only for a roll-up that names its `relationshipField`. For one that names none it asks the server for the total of the listed rows, because the child's definition a reader is served may lack the field the roll-up reads through. An amount in its parent's currency keeps the stored total, as its definition names that field; where the stored total is not the list's, that column draws none, because the server refuses such a sum.
- **`@objectstack/lint`.** `os validate`, `os build`, `os lint` and the publish check warn when the platform's column is the one taken (`rollup/platform-column-as-parent-reference`), and `relationshipField` should name the field that is meant. It is a warning, so nothing that passed is refused.
- **Accepted now, refused before.** A roll-up on Users over a child whose only link to Users is a `user` field that holds one person, and which carries no platform columns (`systemFields: false`): it was refused with `rollup/child-without-parent-reference`. And an unnamed roll-up on Users, a business unit or an organization over an amount in a record's own currency, where the amount follows the authored `master_detail` to that parent: it was refused `INVALID_METADATA` because it was read through the platform's column.

A roll-up that names its `relationshipField` answers as before, and so does one on any other object, with two exceptions. A child that declares a lookup holding several records before one holding a single record is read through the single one. And a field named like an audit column (`updated_by`) on a child without audit columns gives way to any other link. To keep counting through a platform column on a child that also has an authored link, name it: `relationshipField: 'created_by'`.

Totals already stored are not recomputed by the upgrade, and no command recomputes them. A parent's total is corrected when a child that points at it is next created, updated in a field the roll-up reads, or deleted. A person whom no child points at keeps the total counted from the records they created, until a child names them.
