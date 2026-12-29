---
"@objectstack/plugin-security": patch
---

fix(plugin-security): an AI assistant changes and deletes the records its person may change and delete

Clause-②: yes (widening)
Metadata-protocol: none

An AI assistant that a person connected with read and write access was refused (`403`) on records that person may change: a colleague's record under the record scope of a company, a unit or everyone, and a record shared with the person for editing. It could change only the records the person had created. It now gets the answer the person's own request gets, for one record and for many: the person's record scope, an edit share, a record's queue, a row rule and the parent of a detail line all count, and so does the default visibility of the object. A flow the assistant starts, one that runs as the user, follows the same rule.

**What an assistant may do now.** Change and delete the records its person may change and delete. Take a record from a queue, or put it back, where the person may.

**What stays refused.**

- A record the person may not change, with the same code and status as before. An edit share still never lets anyone delete.
- Giving a record to another owner, queue or company, managing a record's shares, and writing user accounts and the platform tables behind sign-in, even where the person may.
- An object marked `access: { default: 'private' }`, and a field the person may not edit.
- Every write, for an assistant connected with read access only.
- Three records the person may change by their own hand only: one that nothing but a row rule opens to them, one without an owner that only `modifyAllRecords` opens to them, and a detail line they own under a parent they may only read (`ownerMayEdit`).

**Who has to do something.** Nobody, to get this: it applies to every assistant already connected, from the next request. A person who wants their assistant to change nothing connects it with read access only. An administrator who relied on an assistant being held to the records its person created should look at the write scope and the edit rights that person holds, because those now decide.

The access explanation of a record (`security/explain`) can still answer "no" for an assistant's change that the server now accepts. The write itself follows the rule above. Attaching a file to a record, and removing another person's comment or file from it, read that explanation, so an assistant can still be refused those where it may now change the record.
