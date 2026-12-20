---
'@objectstack/spec': patch
'@objectstack/plugin-security': patch
'@objectstack/rest': patch
---

feat(security): explain several operations of one object (and one record) in one call

The security service gains an optional member, `explainOperations({ object, operations, userId?, recordId? })`, declared on `ISecurityService` with its request type `ExplainOperationsRequest`. It answers what one `explain` per operation answers, as one settled answer per operation (`answers[i]` answers `operations[i]`; an operation the caller may not ask about is its own rejection), and settles who is asking and who is explained once for the whole call, as fresh as the singular `explain` call's (in the self form the grants are the request's own context, as for `explain`). A refusal of the call itself (explaining another user without `manage_users`, an empty operation list) rejects the whole call, as it rejects each singular call. The member is optional: a security service without it is asked once per operation, as before.

The record page payload (`POST /data/:object/:id/page`) asks its `explain` part through it when the service offers it and more than one operation is asked, so a record page that asks for `update`, `delete` and `transfer` resolves the caller's grants once instead of three times. Each operation keeps its own key, its own answer and its own refusal; the verdict form (`explainForm: 'verdict'`) is unchanged.

Clause-②: yes (widening)
Metadata-protocol: none — no metadata key, value or type changes; one optional service member and its request type are added.
