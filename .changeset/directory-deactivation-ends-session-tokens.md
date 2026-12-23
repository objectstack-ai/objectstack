---
'@objectstack/plugin-auth': patch
---

fix(auth): every directory deactivation ends what was issued in the sessions it ends

Clause-②: no
Metadata-protocol: none

- A SCIM write that sets a person inactive, repeated or not, ends each session with the access tokens and refresh tokens issued in it, by the rules already in force, and tells every application holding one that registered a back-channel logout address. A token that could not be revoked, or an application that could not be told, is logged; the answer to the directory does not change.
