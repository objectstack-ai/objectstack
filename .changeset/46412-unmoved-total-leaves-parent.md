---
'@objectstack/objectql': patch
---

fix(objectql): a save of a line that moves no roll-up total no longer updates the parent record

Clause-②: no
Metadata-protocol: none

A save that names a field of a roll-up `summary` recomputes the total. When the total came out as it was, the parent was updated all the same, and so was every record above it. For example: a line's status is set to the value it has, or from `open` to `shipped` where the `filter` counts both. Now a parent that already stores every recomputed value is left as it is. The totals above it are still checked, and a record there is updated only when its total is wrong.

What an app can notice: on such a save the parent's `updated_at` stays, and its `beforeUpdate` and `afterUpdate` hooks, record-triggered flows, audit entry and change event do not run. A hook or flow that should run on every edit of a line belongs on the line's own object.

- **A stored total that is wrong is still put right** by such a save, on the parent and on every record above it. So a save sent again after `ERR_SUMMARY_RECOMPUTE` repairs whichever total the first one left wrong.
- **A stored computed field that is wrong beside a right total** was also put right by such a save, and no longer is. It is corrected when the total moves, or by `os migrate stored-expressions --changed --apply`.
- **A parent that already breaks one of its own validation rules** made such a save answer `ERR_SUMMARY_RECOMPUTE`. It no longer does. A save that moves the total still does.
- **Two saves at the same time** leave the right total, as before: the parent is read under the same row lock that its update takes.

Still updated on every recompute: a parent on MongoDB, on the in-memory driver, on Turso over the network with `shortTransactions` on, and on an external object. There the parent's row cannot be locked for a moment, so nothing shows that no other save is about to change the total.
