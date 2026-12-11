---
'@objectstack/service-messaging': patch
'@objectstack/service-automation': patch
'@objectstack/spec': patch
---

fix(messaging): an in-app message reaches members of its own organization only

Clause-②: no
Metadata-protocol: none

Every recipient a notification's audience resolves to, whatever audience entry produced it (a user id, a `user:` id, an email address or a selector), is a member of the organization that owns the notification, the one `role:` and `org:members` already resolve in. A user who is not a member of that organization is not a recipient of it: the emit reaches the rest of its audience and says at `warn` which recipients it left out. An audience entry that names something belonging to another organization reaches no one, exactly as one that names nothing. An email address keeps its address, as an email no user holds does. An address no user holds (a phone number, an outside email) is delivered as before, and an emit that no organization owns resolves its audience as before.

A flow's notify step judges an address by the members of the same organization, and gives every address no member holds one answer: on a step that does not send email the step fails with one message naming the recipient, instead of reporting a delivery that reached no one; on a step that sends email and another channel, the address is mailed and handed to no other channel. The description of a notify node's `recipients` (the node's config, the spec reference and the flows guide) now says a written or computed address reaches the member of the notification's organization who holds it.

What to check after upgrading: a user who should receive an organization's notifications is a member of it (`sys_member`). No metadata or API changed. Nothing to migrate.
