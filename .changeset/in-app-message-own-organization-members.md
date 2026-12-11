---
'@objectstack/service-messaging': patch
---

fix(messaging): an in-app message reaches members of its own organization only

Clause-②: no
Metadata-protocol: none

A recipient a notification names directly (a user id, a `user:` id or an email address, as a flow's notify step names them) is resolved in the organization that owns the notification, the one `role:` and `org:members` already resolve in. A user who is not a member of that organization is not a recipient of it: the emit reaches the rest of its audience and says at `warn` which named recipients it left out. An email address keeps its address, as an email no user holds does. An address no user holds (a phone number, an outside email) is delivered as before, and an emit that no organization owns resolves its named recipients as before.

What to check after upgrading: a user who should receive an organization's notifications is a member of it (`sys_member`). No metadata or API changed. Nothing to migrate.
