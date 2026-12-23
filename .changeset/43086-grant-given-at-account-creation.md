---
'@objectstack/plugin-security': patch
'@object-ui/app-shell': patch
---

fix(setup): a permission set given with Create User or Add SSO users is no longer shown as missing an end date

Clause-②: yes (widening) — `sys_user_permission_set` serves one more read-only column, `granted_at_account_creation`
Metadata-protocol: none

A permission set's personal exceptions in Setup marked every grant with no end date the same way: a warning color and **Add an end date**. That included the permission sets a new account starts with, which have no end date by design.

- The server now records those grants in `granted_at_account_creation` on `sys_user_permission_set`. Only the platform writes it: a value sent by a caller is not stored, and moving the grant to another user or permission set clears it.
- Setup shows such a grant as "Long-term · given when the account was created", with no warning and no prompt. **End early** is still offered, and the grant still counts as an exception. A grant that is missing its end date keeps the warning and the prompt.

Grants made by Create User or Add SSO users before this release carry no record of where they came from, so they keep the prompt.
