---
'@objectstack/verify': patch
---

fix(verify): `os verify --parent-write-reach` can pass on an isolated project whose membership is invite-only

Clause-②: no
Metadata-protocol: none

Where a sign-up joins no organization, the check could not write the grants of its own test people or its fixture records, and proved nothing. The administrator now adds those people to the organization through `POST /auth/organization/add-member`, as `os verify --rls` does, and the fixture records name that organization. The membership policy is not changed, and a detail whose write answer disagrees with its master still fails the check. A project whose sign-ups join by themselves runs as before.
