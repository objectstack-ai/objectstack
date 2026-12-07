---
'@objectstack/plugin-security': minor
---

fix(security): an authored `update` policy only adds rows: record access, and on a `public_read_write` object the model's own edit grant, still admit beside it

Clause-②: yes (widening)
Metadata-protocol: semantic

Who sees it: an app whose object declares an RLS policy for `update` (or `all`), for users who could edit a record without that policy.

- **Before:** once an `update` policy applied, a row it did not match was refused to everyone outside the platform's creator floor. The record's owner, a manager or an org-wide editor above the owner, a user holding an `edit` share, and a member of the record's queue got `403` on a row they could edit on the same object without the policy, and "can I edit this record" answered no for them. On an object whose sharing model is `public_read_write`, the policy was the whole scope: every member, the record's owner and creator included, was refused a row it did not match.
- **Now:** an authored `update` policy is one more way in, beside what record access already gives. The owner, write depth over the owner, an `edit` share and the record's queue admit the row, and on a `public_read_write` object every internal member is admitted, as the sharing model says. A single-record update, an update by filter and "can I edit this record" give the same answer.
- **Unchanged:** `delete`; the tenant wall; a user the sharing model does not let edit the row (a read-only share, a stranger on a private object, the creator of a row someone else now owns) is still bounded by the policy alone; a Modify All holder gains nothing new here; an external (portal) user on a `public_read_write` object is still bounded by the policy; a `controlled_by_parent` detail is still judged by its master gate; a row the caller cannot read is still refused.
- **A declared `check` still bounds.** Without one, the policy's `using` no longer judges the saved values of a row record access admitted, so the owner may move such a row out of the policy's predicate.
- **Who moves, and the fix:** an app that used an `update` policy to stop owners, sharers or `public_read_write` members from editing rows. Choose a tighter sharing model for the object (`public_read` or `private`), or declare a `check` on the policy to bound what an edit may save.
