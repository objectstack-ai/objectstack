---
'@objectstack/plugin-security': minor
'@objectstack/spec': minor
---

fix(security): beside an authored `update` policy, an `edit` share or the record's queue admits a Modify All holder as it admits any member

Clause-②: yes (widening)
Metadata-protocol: semantic

Who sees it: an app whose object (`private` or `public_read`, with an owner) declares an RLS policy for `update` (or `all`), for a user holding Modify All on that object.

- **Before:** beside the policy, a Modify All holder could update the rows they own and the rows the policy admits. A row shared with them for edit, or sitting in a queue they belong to, was refused (`403` on a single-record update, left out of an update by filter, and "can I edit this record" answered no), while a member without Modify All holding the same share or queue membership was admitted.
- **Now:** the holder is admitted on that row exactly as the member is, by id, by filter and in "can I edit this record". The saved row is not held to the policy's `using` (a declared `check` still bounds it), as for the member.
- **Owner and queue:** on a row only the share or the queue gives them, the holder changes the owner or the queue as the member does, with an explicit transfer grant (`allowTransfer`). Without one, a single-record update is refused (`403`) for both, and an update by filter leaves the row as it was for both (the member is refused `403`, the holder's update answers as one that matched no row). On a row the policy admits anyway, an owner or queue change made under the transfer Modify All implies is judged as before, the policy's `using` included.
- **Details:** the `controlled_by_parent` details of a master the holder may edit through an `edit` share or its queue are written as for a member with that share: insert, update and delete, by id and by filter, and "can I edit this record".
- **Unchanged:** Modify All itself still does not lift the policy, so its holder gains no other row: not a row no `edit` share or queue gives them (a row with no owner included), not one reached through write depth. A delegated write made for a holder gains nothing from the share or the queue. A row the holder owns keeps the rule it had, including the check on its saved values. `delete` (a share or a queue never admits a delete on the shared record itself, for anyone); `public_read_write` objects; the tenant wall.
- **`@objectstack/spec`:** the `RowLevelSecurityPolicy` documentation no longer names this case as an exception; no schema changes.
- **Who moves:** an app that relied on the policy to keep Modify All holders off rows shared with them for edit or queued to them. Take the share or the queue membership away, or declare a `check` on the policy.
