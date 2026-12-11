---
'@objectstack/service-messaging': patch
'@objectstack/service-automation': patch
---

fix(messaging): an in-app message reaches members of its own organization only

Clause-②: no
Metadata-protocol: none

Every recipient a notification's audience resolves to, whatever audience entry produced it (a user id, a `user:` id, an email address or a selector), is a member of the organization that owns the notification, the one `role:` and `org:members` already resolve in. A user who is not a member of that organization is not a recipient of it: the emit reaches the rest of its audience and says at `warn` which recipients it left out. An audience entry that names something belonging to another organization reaches no one, exactly as one that names nothing. An email address keeps its address, as an email no user holds does. An address no user holds (a phone number, an outside email) is delivered as before, and an emit that no organization owns resolves its audience as before.

A flow's notify step judges "a user holds this address" in the same organization: an address held only by a user outside the notification's organization is treated as one no user holds. On a step that does not send email the step fails and names the recipient, instead of reporting a delivery that reached no one; on a step that sends email and another channel, the address is mailed and handed to no other channel.

What to check after upgrading: a user who should receive an organization's notifications is a member of it (`sys_member`). No metadata or API changed. Nothing to migrate.
