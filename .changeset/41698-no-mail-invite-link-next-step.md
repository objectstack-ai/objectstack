---
'@objectstack/platform-objects': patch
'@object-ui/console': patch
'@object-ui/i18n': patch
---

fix(invitations): on a deployment that sends no mail, the copied invite link and the invitee's no-mail page name the one step left, Add to Organization Directly

Clause-②: no
Metadata-protocol: none

Where no mail is configured, an admin hands an invitee the link from **Copy Invite Link**. The invitee can sign up through it, but cannot verify the address, so cannot accept: the copied link carries no mailbox proof. The way in was already there, a platform administrator's **Add to Organization Directly** on the invitation, but nothing on either side said so.

- The **Invite link** result dialog of `sys_invitation.copy_invitation_link` now says: if this server sends no mail, a platform administrator opens the invitation and chooses Add to Organization Directly after the person signs up, and the person signs in again. It no longer says that anyone who opens the link "can accept" it. Translated in every shipped locale.
- The console's verify-email page on a no-mail deployment, when the arrival came through an invitation link, now says the invitation can't be accepted here and names that administrator step, instead of the generic "create or admit your account" line. Two new strings, `auth.verifyEmail.noDeliveryInvitationTitle` and `auth.verifyEmail.noDeliveryInvitationDescription`, in every shipped language. Any other arrival reads as before.

No route, prop or metadata key changed. Nothing to migrate.
