---
'@objectstack/platform-objects': patch
'@objectstack/plugin-auth': patch
---

fix(plugin-auth): an invitation shows whether its email was sent, and the invite toast no longer claims it was

Clause-②: yes (widening)
Metadata-protocol: none

With a mail transport configured, an invitation whose email then failed to send still toasted "Invitation sent to …" and showed nothing wrong, so the invitee never heard and nobody knew.

- `sys_invitation` gains two read-only fields, `delivery_status` (Sending, Sent, Failed, or Not sent when mail is not configured) and `delivery_error` (the mail server's reason). plugin-auth keeps them in step with the invitation mail's `sys_email` row on every write of that row, inline or by the queue worker, so a send that fails later shows too; only the newest mail of an invitation speaks for it, so a resend that succeeds clears an earlier failure.
- The Pending list shows the delivery state (a column on a wide screen, the card subtitle on a phone, through `highlightFields`), and Resend Invitation is offered on the invitation's record page beside Copy Invite Link.
- The `sent` copy of the four `invite_user` actions and of `resend_invitation` no longer says the email was sent: "Invitation created for … The email is being sent; its delivery status shows on the invitation." (resend: "Invitation renewed for …"), translated in every bundled locale. The `outcome` member invite-member answers is unchanged.
