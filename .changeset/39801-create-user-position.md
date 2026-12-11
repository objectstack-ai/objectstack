---
'@objectstack/platform-objects': patch
'@objectstack/plugin-auth': patch
---

Create User can give the new user a position (#39801). The dialog has an optional Position picker. The create-user route writes the holder row under the administrator's own context, in the same unit of work as the account and the permission set, so a refusal leaves no user behind. The result dialog names the position, and both the position and the permission set are shown by their label in the administrator's language, the same label the picker showed.

Clause-②: yes (widening)
Metadata-protocol: none
