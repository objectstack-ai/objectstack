---
'@objectstack/objectql': patch
'@objectstack/lint': minor
---

fix(objectql): a roll-up on Users that names no relationship field counts the records that point at the person, not the ones the person created

Clause-②: yes (widening)
Metadata-protocol: added

A `summary` field that names no `relationshipField` takes the child's field that points back to the parent. The platform gives every business object lookups of its own (`created_by`, `updated_by` and `owner_id` to Users, `owning_business_unit_id` to business units, `organization_id` to organizations), and the search met those first. So such a roll-up on Users, on a business unit or on an organization always counted through the platform's column, whatever the author declared: a badge created for Ann by an administrator was counted on the administrator.

- **`@objectstack/objectql`.** The child's first authored `lookup` or `master_detail` to the parent is taken. With none, a roll-up on Users takes the child's first authored `user` field. The platform's column is taken only when the child has no authored link, as before.
- **`@objectstack/lint`.** `os validate`, `os build`, `os lint` and the publish check warn in that last case (`rollup/platform-column-as-parent-reference`): the summary counts through the platform's column, and `relationshipField` should name the field that is meant. It is a warning, so nothing that passed is refused.
- **Accepted now, refused before.** A roll-up on Users over a child whose only link to Users is a `user` field that holds one person, and which carries no platform columns (`systemFields: false`). It was refused with `rollup/child-without-parent-reference`; it now passes and counts through that field.

A roll-up that names its `relationshipField`, and one on any other object, answers as before. To keep counting through a platform column on a child that also has an authored link, name it: `relationshipField: 'created_by'`.

Totals already stored are not recomputed by the upgrade. A parent's total is corrected when a child that points at it is next created, updated in a field the roll-up reads, or deleted.
