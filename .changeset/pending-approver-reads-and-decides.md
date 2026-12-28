---
'@objectstack/core': patch
'@objectstack/metadata-protocol': patch
'@objectstack/objectql': patch
'@objectstack/platform-objects': patch
'@objectstack/plugin-audit': patch
'@objectstack/runtime': patch
'@objectstack/service-storage': patch
---

fix(security)!: an approval step waiting on a person opens the read of the record and the decision, and nothing else

Clause-②: yes (narrowing): a person who reads a record only because an approval step waits on them reads it and decides the request; every other door that takes a record its caller can read answers them as if no step waited.
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or stored row changes and no export is removed; what narrows is which read counts at a door that acts on a record, a runtime answer with no rewritten form -->

While an approval step waits on a person, they read the one record the request is about, its `controlled_by_parent` details, its comments and its files, and they decide the request. These answer as if no step waited on them:

- a record action, on the record, on a selection that holds it or with a param that names it, over REST and MCP;
- a flow started on the record, by the trigger route, a published endpoint or an action, and a paused screen answered with it;
- a comment on the record, on a detail of it or on a file of it, a comment moved to it, a thread on it resolved or reopened, a reaction;
- the removal of a comment, a reaction or an attachment of their own on it, and the rename of such an attachment;
- a `lookup`, `master_detail`, `tree` or `user` field of another row pointed at the record;
- a file of the record attached to another record or put in a file field of one;
- a task or a note about the record;
- a copy of the record (`POST /data/:object/:id/clone`);
- `ctx.activity.append` and the `related` record of `ctx.email.send` in an action or hook body the person runs.

The approval's own verbs do not change: approve, reject, send back, ask for information, reassign and reply, with their comments and files. A row that names the record already takes an edit as before.

Two entries of this release say that whoever reads a record may comment: the one on comments on an attachment, and the one on the details of the record under review. For this approver, this change replaces both sentences: they read those comments.

**BREAKING** for an app where approvers comment on the record, run its actions or point other rows at it with no right to it beyond the waiting step. Fix: share the record with the approvers, by hand or by a sharing rule, or grant them read on it. Whoever reads the record by another right (its owner, a share, a sharing rule, View All, a public sharing model) keeps all of these.
