---
'@object-ui/app-shell': patch
'@object-ui/auth': patch
'@object-ui/i18n': patch
---

fix(console): an invitee who reopens an invitation they already accepted sees they joined, with a way in

Clause-②: yes (widening)
Metadata-protocol: none

The console's accept-invitation page now reads the server's `409 INVITATION_ALREADY_ACCEPTED` answer by its code. It says the invitation was already accepted and that the invitee joined the organization, by the name the answer carries, with an "Open organization" button. The button makes that organization the active one and opens the console root, the same way Continue does after accepting.

Before, the page showed its generic "This invitation has already been used, has expired, or was revoked" sentence. Every other refusal reads as before, including the not-found answer for an unknown, expired or revoked invitation, or one whose recipient has since left the organization.

`@object-ui/auth` now carries `organizationId`, `organizationName` and `organizationSlug` from a refusal's body on the thrown error, as strings only. `@object-ui/i18n` adds the three new strings in every shipped language. No prop or metadata changed. Nothing to migrate.
