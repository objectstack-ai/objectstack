---
'@objectstack/plugin-auth': patch
'@objectstack/spec': patch
---

fix(auth): an invitee who reopens an invitation they already accepted is told they joined

Clause-②: yes
Metadata-protocol: none

`GET /organization/get-invitation` now answers `409 INVITATION_ALREADY_ACCEPTED` when the signed-in caller is the invitation's own recipient, the invitation is accepted, and the caller is still a member of its organization. The body carries `code`, `message`, `organizationId`, `organizationName` and `organizationSlug`, so a client can say "you have joined" and offer the way in.

Before, better-auth answered `400 INVITATION_NOT_FOUND` for an accepted invitation, the same answer it gives an unknown id, so reopening or refreshing the accept link after accepting could only show a generic used / expired / revoked sentence.

Every other caller and state answers exactly as before: someone else, a signed-out caller, a rejected, canceled, expired or unknown invitation, and a recipient who has since left the organization. A client that does not know the new code treats it as one more refusal.

`INVITATION_ALREADY_ACCEPTED` is registered in the spec error-code ledger under `@objectstack/plugin-auth`.
