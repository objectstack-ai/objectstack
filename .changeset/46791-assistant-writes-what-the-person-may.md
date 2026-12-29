---
"@objectstack/plugin-security": patch
---

fix(plugin-security): an AI assistant changes and deletes the records its person may change and delete

Clause-②: yes (widening)
Metadata-protocol: none

An AI assistant that a person connected with read and write access was refused (`403`) on records that person may change: a colleague's record under the record scope of a company, a unit or everyone, and a record shared with the person for editing. It could change only the records the person had created. It now gets the answer the person's own request gets, for one record and for many (where a bulk write matches a record the person may not change, the person's own can be refused whole, and the assistant's can leave that record out and change the rest): the person's record scope, an edit share, a record's queue, a row rule and the parent of a detail line all count, and so does the default visibility of the object. A flow the assistant starts, one that runs as the user, follows the same rule.

**What an assistant may do now.** Change and delete the records its person may change and delete. Take a record from a queue, or put it back, where the person may.

**What stays refused.**

- A record the person may not change, with the same code and status as before. An edit share still never lets anyone delete.
- Giving a record to another owner, queue or company, managing a record's shares, and writing user accounts and the platform tables behind sign-in, even where the person may.
- An object marked `access: { default: 'private' }`, and a field the person may not edit.
- Every write, for an assistant connected with read access only.
- Four records the person may change by their own hand only: one that nothing but a row rule opens to them, one without an owner that only `modifyAllRecords` opens to them, a detail line under no parent that is not theirs and that only `modifyAllRecords` opens to them, and a detail line they own under a parent they may only read (`ownerMayEdit`).

**Who has to do something.** Nobody, to get this: it applies to every assistant already connected, from the next request. A person who wants their assistant to change nothing connects it with read access only. An administrator who relied on an assistant being held to the records its person created should look at the write scope and the edit rights that person holds, because those now decide.

**What follows from it.** The access explanation of a record (`security/explain`) says of an assistant's change or delete what the server then does. The checks that read it follow: an assistant may attach a file to a record its person may change, and remove another person's file or comment from it, where it was refused (`403`) before. Where the person may not change the record, the assistant is still refused both, as the person is.
