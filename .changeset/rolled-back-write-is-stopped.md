---
'@objectstack/objectql': patch
'@objectstack/spec': patch
---

fix(objectql): when a save fails and is rolled back, a write it still had under way is no longer stored

Clause-②: no
Metadata-protocol: none

A hook that runs past its time limit is cut off, and its save is rolled back and answers an error. The write the hook was waiting for went on, ran outside the transaction and was stored, with its rows in `sys_audit_log` and `sys_activity`. The same happened when one branch of a `Promise.all` threw while another was still writing, in `ctx.api.transaction` of an action, and when a commit failed. Shown on PostgreSQL and MySQL.

- Such a write is now stopped at its next statement, and so is everything it sets off. The server log has one warning for it, which names the object.
- Code that still waits for such a write gets `409 ERR_TRANSACTION_ENDED`.
- A write that is called only after the rollback is stored as before.
- Work nobody waits for in a save that **commits** goes on and is stored, as before.
