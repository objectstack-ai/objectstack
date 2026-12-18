---
'@object-ui/app-shell': patch
---

fix(console): the Background panel's "Register a new AI service account" link opens the registration dialog

Clause-②: no
Metadata-protocol: none

In an agent's Background tab, the bind dialog's "Register a new AI service account" link now opens Setup's users list with the Register AI Service Account action's own dialog already open, in a new tab. Before, it opened the plain users list, and the action sat in the list's toolbar menu for the administrator to find. The link uses the list's existing action deep link, so the action's visibility rule and the server's checks apply as they did before.

When the administrator comes back to the tab with the bind dialog, the dialog reads the AI service accounts again, so the account just registered can be picked without closing and reopening it. The account already picked stays picked, and a failed read keeps the accounts already shown. No prop or metadata changed. Nothing to migrate.
