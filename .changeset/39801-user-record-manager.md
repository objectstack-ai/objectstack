---
'@objectstack/platform-objects': patch
---

fix(setup): the user record shows where the manager is set, and Direct Reports drops the user-list toolbar

Clause-②: no
Metadata-protocol: none

On a user's record page in Setup:

- Set Manager is a header button now, declared ahead of Impersonate User, which moves into the overflow menu. Before, Set Manager sat under the overflow menu, and approvals that route to the manager need it set.
- The Reporting Line section shows even when no manager is set. It is named in the empty-sections line and can be expanded. Before, the whole section was hidden, so nothing told the admin the manager was missing.
- The Direct Reports list no longer carries the user list's toolbar (Invite User, Create User, Platform Admins, Register AI Service Account). None of those acts on this person's reports.

The edit form still has no manager field. The column is read-only (ADR-0092 D4), and the manager is written only through Set Manager. Nothing to migrate.
