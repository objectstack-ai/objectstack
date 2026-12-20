---
'@objectstack/plugin-security': patch
---

fix(plugin-security)!: while the security catalog cannot be read whole, an AI service account is refused a set or position the metadata service serves above the agent ceiling

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes, and no stored row is rewritten; what narrows is the grant door's answer, while a security catalog read fails, to giving an AI service account a set or position above the agent ceiling that only the metadata service keeps, a write with no rewritten form -->

**BREAKING** accept-set narrowing of the `sys_user_permission_set` and `sys_user_position` write doors, for an AI service account holder only and only while a security catalog read fails. No switch restores the old behaviour.

While the security catalog cannot be read whole, the refusal that keeps a set above the agent ceiling off an AI service account (ADR-0151 D3) judges every definition of the name either of the catalog's readers gives: the engine registry's, and now also a served holder that only the kernel's metadata service keeps. These writes, admitted before with a `warn` that the catalog could not be read, are now refused with `400 VALIDATION_FAILED`, `invalid_value` at `permission_set` or `position`, naming the set and what in it breaches:

- a grant whose set reference cannot be read, where a served set of that name kept only by the metadata service breaches the ceiling;
- a grant naming a set two holders keep, where the catalog's list cannot be read whole and a served holder kept only by the metadata service breaches;
- an assignment whose position cannot be read, where a served position of that name kept only by the metadata service binds a set above the ceiling.

Where the catalog is read whole nothing moves: the set or position the catalog serves is the one judged. Where nothing read breaches, the write still proceeds, said at `warn`. A person's grants, a system write and a delete are judged as before, and the clamp at evaluation still holds whatever this door answers.
