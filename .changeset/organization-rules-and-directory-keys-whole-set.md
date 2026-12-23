---
'@objectstack/plugin-auth': patch
---

fix(auth): organization rules are judged on the whole organization, and a directory deactivation ends every API key the user holds

Clause-②: no
Metadata-protocol: none

- **Organization rules.** The owner rules (an owner may leave or step down while another owner remains; the only owner may not), the pending-invitation limit (`OS_ORG_INVITATION_LIMIT`) and the team rules are judged on all of the organization's members, invitations and teams, whatever its size. The lists of invitations, teams and team members answer every row too.
- **Directory deactivation.** Deactivating or deleting a user through SCIM revokes every API key the user holds, however many.
