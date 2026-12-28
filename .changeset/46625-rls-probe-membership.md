---
'@objectstack/verify': patch
---

fix(verify): `os verify --rls` can pass on an isolated project whose membership is invite-only

Clause-②: no
Metadata-protocol: none

Where a sign-up joins no organization, the check could not write the grants of its own test people, and reported every one of them as a failure. It now has the administrator add each of them to the organization through `POST /auth/organization/add-member`, the way the platform offers for that. The membership policy is not changed, and a by-id write that skips the row scope still fails the check. A project whose sign-ups join by themselves runs as before.
