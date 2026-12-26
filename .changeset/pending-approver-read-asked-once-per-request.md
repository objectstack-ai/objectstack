---
'@objectstack/plugin-approvals': patch
'@objectstack/core': patch
---

fix(approvals): a save asks once which records wait for the user's approval, not once for every row and hook

Clause-②: no
Metadata-protocol: none

While an approval is pending, its approvers and the administrators who may override it can read the record it is about. The answer to "which records are those" was read again for every hook a save ran as the user and after every row it wrote: a quote saved with 10 lines sent the same read 71 times, on a hosted database a round trip each.

It is now read once per request, person and object, and again as soon as an approval request, its list of approvers or a user account is written. A decision, a reassignment or a rollback counts at the next read, as before. A decision made by another server process while a request runs is seen within one second.

`@objectstack/core` exports `openTransactionOf(engine)`: the transaction open on an engine where the caller runs, `undefined` outside one.
