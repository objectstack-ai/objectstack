---
'@object-ui/app-shell': patch
---

fix(app-shell): the organization Invitations page shows a plain not-allowed state to a role that may not list invitations

Clause-②: no
Metadata-protocol: none

The invitation list now answers `403 YOU_ARE_NOT_ALLOWED_TO_LIST_INVITATIONS` to every role that may not create invitations (better-auth 1.7.29 gates the list on `invitation:["create"]`). The Invitations page used to show that refusal as a load error with a Retry button.

- A `member` or `external` member no longer asks for the list. The page shows the Invitations title and the sentence the Members tab already shows ("Only organization admins can invite members."), with no error and no Retry.
- If the server still refuses the list (the member row has not loaded yet, or the role was misjudged), the refusal is shown as the same not-allowed state, never as an error. Any other failure is still an error with a Retry.
- `owner`, `admin` and `delegated_admin` see the list as before. A member's own received invitations stay on the organizations page, which reads a different route.
