---
'@object-ui/auth': patch
'@object-ui/console': patch
---

fix(console): the invite dialogs stop saying no email goes out once mail is set up, without a reload

Clause-②: yes (widening)
Metadata-protocol: none

An administrator who sets up mail in Setup and then opens Invite User (or Resend Invitation) in the same tab now sees the dialog without the "no email will go out" notice. Before, the notice stayed until the page was reloaded: the console read the deployment's auth config (`features`) once per signed-in stretch, so a change the server already served did not reach the action predicates and notices.

- `@object-ui/auth`: `AuthClient` gains an optional `refreshConfig()`, which drops the cached `GET /config` answer and reads it again; the client from `createAuthClient` implements it. `AuthContextValue` gains an optional `refreshAuthConfig()`: it resolves with the new answer and gives `getAuthConfig` a new identity, so every effect keyed on it reads the new answer. A hand-built client or context without them keeps working as before.
- `@object-ui/console`: the settings page calls `refreshAuthConfig()` after every successful save, clear or action, on any namespace (the sign-in doors and other served flags move the same way). A failed re-read keeps the answer the console holds. A load or a refused save reads nothing new.

Nothing to migrate.
