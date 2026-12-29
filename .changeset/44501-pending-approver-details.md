---
'@objectstack/plugin-security': patch
'@objectstack/spec': patch
'@objectstack/types': patch
'@objectstack/plugin-audit': patch
---

fix(security)!: the pending approver reads the details of the record under review

Clause-②: yes (narrowing) — widened: a pending approver reads the details of the record under review, and `ISecurityService.canReadObject` takes an optional third argument. Narrowed: a surface that applies no row scope asks for a read by a grant, so a read admitted for particular records only does not count there.
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or stored row changes and no export is removed; what narrows is which read counts on a surface that applies no row scope, a runtime answer with no rewritten form -->

While an approval step waits on a person, they may read the one record the request is about. The record's `controlled_by_parent` details, such as the lines of an invoice request, answered 403 to an approver whose permission sets grant no read on the detail object. They now read those details by id, in lists and in counts, and `explain` names the approval request.

- Read only. The step lets nobody create, edit, delete, transfer or lock a detail, and it grants no export. They read the comments on a detail and add none of their own; whoever reads the detail by another right comments on it as before.
- The details directly under that record alone. The details of any other record, and the records under a detail, are answered as if no step waited.
- For the life of the step. The read ends when the step is decided, recalled or handed to someone else.
- It holds whatever the record's own sharing model is. A detail object with a sharing model of its own still needs its own grant.

`ISecurityService.canReadObject` takes an optional third argument, `{ byGrant: true }`: may this principal read the object by a grant? A read the platform admits for particular records only, such as a pending approver's, answers `false` to it. A caller that serves something of an object without applying `getReadFilter`, such as a count over every row, asks it; one that serves only the object's definition need not. Nothing changes for a caller that does not pass it, and a security service that predates it ignores it.

**BREAKING** for a delegated administrator whose permission sets grant no read on `sys_business_unit`: the read their scope admits, of the units it covers, is not a read by a grant, so it does not count on a surface that applies no row scope. Their own reads of those units answer as before. Fix, where the delegate should have the whole object: grant read on `sys_business_unit`. The shipped baseline set already grants it to every internal member.
