---
'@objectstack/spec': minor
'@objectstack/plugin-security': patch
'@objectstack/rest': patch
'@objectstack/client': patch
'@object-ui/types': patch
'@object-ui/react': patch
'@object-ui/components': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-form': patch
'@object-ui/i18n': patch
'@object-ui/app-shell': patch
---

fix(app-shell): the record page offers a pending approver the decision, and none of the controls the server refuses them

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: none — no published skill teaches the record page read; `content/docs/api/data-api.mdx` carries the new part and is updated here

A person whose only way to a record is an approval step waiting on them can read it and decide, and the server refuses them everything else on it. The page still drew the rest, and each control ended in a refusal.

- **Gone for such a reader:** Edit, editing in place, Duplicate, Delete, Claim, Change Owner, Move Company, the object's own actions and flows (also one that opens a form, whichever object the form creates), the comment box with replies and reactions, uploading, renaming and deleting attachments, and New, Import and Link existing on related lists. The rows of a detail that is written by the right to its master are only opened. The same holds in the side preview and on a phone.
- **Stays:** the record, its related lists, comments and files to read, an action that only opens an address, and every control of the approval.
- One line under the header says why: "This record is open to you only while your approval is pending. You can read it and decide."
- An approver who may read the record anyway (its owner, a share, a sharing rule, a grant on all records) sees the page as before. So does everyone where the server does not answer the question.

**The server says which.** `POST /api/v1/data/:object/:id/page` takes `readBasis: true` and answers `readBasis: 'own' | 'approval_step'`. It is a new optional part: a request without it is answered as before. A host whose security service has no `getRecordReadBasis` answers the part with `NOT_IMPLEMENTED`, as the other optional parts do.

**For a host or a block of your own.** `useRecordWritesWithheld()` and `RecordWritesWithheldContext` (`@object-ui/react`) say that the reader of the record on this page may only read it. `RelatedRecordHandlers` has two new optional flags, `parentWritesWithheld` and `rowWritesWithheld`, and `RelatedList` two new optional props, `addWithheld` and `rowEditWithheld`.
