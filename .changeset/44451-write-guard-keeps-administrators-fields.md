---
'@objectstack/plugin-auth': minor
---

feat(plugin-auth): a value written to a field an administrator adds to Users or Organizations is saved

Clause-②: yes (widening)
Metadata-protocol: none

A field added to `sys_user` or `sys_organization` by an `object_extension` in the organization customization package (`com.objectstack.organization-customization`) can be filled in: with `PATCH /api/v1/data/sys_user/:id`, on the user's and the organization's record page, and as a column of the administrators' bulk import of users. Before, the identity write guard refused the value, and the import named the column as ignored.

The standard permissions decide who writes it, as for a field an installed package adds: each person on their own record, platform administrators on everyone's, until a permission set locks the field. `readonly` holds. The platform's own columns stay protected, also when an extension declares one again, and a stored extension's field in any other package stays refused. The guard's refusal, where it lists the editable fields, says "the writable fields an installed package or an administrator adds".
