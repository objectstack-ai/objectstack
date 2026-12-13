---
'@objectstack/service-messaging': patch
---

fix(service-messaging): a recipient lookup whose read returns no result set is a failed read, never "no rows"; an unreadable membership read no longer reports a member as outside the organization

Clause-②: no
Metadata-protocol: none

The recipient resolver read any `find` answer that was not a list as an empty list. On the organization filter every in-app recipient passes, that turned a member into an outsider: the message was dropped and the log said the recipient was "not a member of the emitting organization". The user read did the opposite: an id it could not read passed as "no user" and was kept.

Now an answer that is not a list (`undefined`, `null`, an envelope) is a failed read, everywhere the resolver reads a list: the organization filter's membership and user reads, `org:members`, `role:`, and a `team:` audience's team and team-membership reads. A failed read reaches nobody it has not already confirmed, and the log says the read could not be read and names the object, never that the recipient is not a member. `emit()` still does not throw on a failed lookup.
