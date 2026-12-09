---
'@objectstack/plugin-auth': patch
---

Clause-②: no
Metadata-protocol: none

An invitation whose email is refused before the mail log records it (the `auth.invitation` template missing, or a required template variable missing) now reads Failed on the invitation, with the refusal's reason in `delivery_error`. Before, `delivery_status` stayed empty forever while the invite toast pointed at it. A send that did write its `sys_email` row keeps being projected from that row, and a newer mail's state is never written over. `delivery_status` and `delivery_error` are now declared on the managed extension-field register, so the better-auth collision check covers them; neither becomes generically editable.
