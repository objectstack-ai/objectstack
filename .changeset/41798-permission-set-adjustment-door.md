---
'@objectstack/spec': minor
'@objectstack/core': patch
'@objectstack/runtime': patch
'@objectstack/metadata-protocol': patch
---

feat(security): an administrator adjusts an installed app's permission set by sending it back as edited, and the server stores only the boxes that differ

Clause-②: yes
Metadata-protocol: added
Skills-docs: follow-up #41987 — skills/objectstack-platform/SKILL.md lists `permissionExtensions` among a stack's keys but no skill teaches adjusting an app's permission set; this door is a Setup door, not an authoring key, so nothing an app author writes changes here

`PUT /security/permission-sets/:name/adjustment` (with `?package=` when two apps ship the same name, and `?dryRun=true` to see the answer without saving) takes the set's object, field, feature and app-visibility boxes as the administrator edited them, whole. The server compares them with the set as the app ships it and writes the difference as the `permission_extension` row of the app's paired `.custom` package (stamped with the app and its version), through the item doors that already check the result. A box set back to the app's value is dropped; when nothing differs the row is deleted, so "restore one box" and "restore all" are the same request.

- **Floor.** Refused with the reason, nothing saved: a set bound to everyone or to guests, or a set a public form requests by name, may not gain what that audience may not hold (view or modify all, export, delete, and the rest of ADR-0090's list); unticking read while edit stays ticked ("untick edit as well"); adding a platform (`sys_`) object, or a `'*'` entry (it reaches every object, platform objects included), the app's set does not already have; a cell name the set does not have.
- **Confirmation.** Every other change that gives the set's holders more than they have now is not refused: without `confirmWidening: true` the door answers 400 on `confirmWidening`, lists the widened boxes and writes nothing; with it, it saves. What the edit leaves out counts too: dropping a box the customer added (a hidden field shown again, an app tab no longer hidden, a record scope taken off) is a widening, so restoring one box or all of them over such a change asks for confirmation the same way. That includes a set members outside the organization hold through a position; the answer names those positions.
- **Answer.** The composed set, each box with its source (`app`, `adjusted`, `added`), the widened boxes, and who holds the set: the audiences it is bound to, whether a public form requests it, the external-member positions, and the delegated administrators who may hand it out. The shapes are `PermissionSetAdjustmentRequestSchema` and `PermissionSetAdjustmentAnswerSchema` in `@objectstack/spec/security`; `derivePermissionSetAdjustment` and `describePermissionSetHolders` are the server's halves in `@objectstack/core`.
- **Who may call.** A metadata manager only; a delegated administrator is refused 403. A save never overwrites a row another writer changed after the door read it, nor deletes under a draft it did not write (409); a publish that fails leaves no draft behind. Each save is published with the request's `note` (or a sentence naming the changed boxes) as the history row's change note, and the caller as its actor.
