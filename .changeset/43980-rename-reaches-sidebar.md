---
'@object-ui/auth': patch
'@object-ui/app-shell': patch
---

fix(auth): the console shows an organization's new name after a rename, without a reload

Clause-②: yes (widening)
Metadata-protocol: none

After Rename Organization or Edit Organization, the account row at the foot of the sidebar, the organization switcher and the phone's top bar kept the old name until a reload. They now follow at once. The same holds for a new logo or slug.

A successful better-auth `organization/update`, posted by a metadata action over the data lane or through the action door, now reports that an organization's details may have changed. So does a declared action that ran through the action door on a `sys_organization` record, declares `refreshAfter: true` and calls a route outside `/api/v1/auth/`: a deployment that renames through a route of its own. The auth provider answers the report with one read of the organization list and copies the name, slug and logo onto the organizations it holds. It adds and drops none, does not change which organization is active, and reads neither the session nor the member row again. Any other action sends no extra request.

The provider's member row is now keyed on the active organization's id, so new details of the same organization no longer read it again.

New exports of `@object-ui/auth`: `changesOrganizationDetails(url, method)`, which matches `organization/update`, and `notifyOrganizationDetailsMayHaveChanged()`, which raises the report (emit-only).
