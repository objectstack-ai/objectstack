---
'@object-ui/app-shell': patch
---

fix(app-shell): the field-list add picker is searchable and leaves out the platform's hidden columns; Add user on a permission set leaves out people who already hold it

Clause-②: no
Metadata-protocol: none

Who sees it: an author editing metadata in Studio or Setup, and an administrator assigning a permission set.

- **The add picker of an ordered field list is searchable** (a knowledge source's *Content fields* and *Filter fields*, a view's columns, and every other `field-multi` row of the metadata editor). Opening it puts the caret in its own search box, so typing filters the fields by label or name and no longer lands in the field you edited before. Enter adds the highlighted match; no typed name is added.
- **It no longer offers the columns the platform injects and hides** (`organization_id`, the `__search` companion, `owning_business_unit_id`), the fields the Studio's Data tab already leaves out. System fields the platform does not hide, such as `created_by`, `updated_at` and `owner`, are still offered, and a hidden column already in the list stays there with its label.
- **Permission set → Assigned users → Add user offers only people who do not hold the set yet**, whether they hold it directly or through a position; the picker's title says holders are not listed. When every member already holds the set, the picker stays closed and says so.
