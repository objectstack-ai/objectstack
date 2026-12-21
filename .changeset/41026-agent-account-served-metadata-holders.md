---
'@objectstack/plugin-security': patch
---

fix(plugin-security)!: where a security catalog read fails, an AI service account is refused a set or position the metadata service serves above the agent ceiling

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes, and no stored row is rewritten; what narrows is the grant door's answer, while a security catalog read fails, to giving an AI service account a set or position above the agent ceiling that only the metadata service keeps, a write with no rewritten form -->

**BREAKING** accept-set narrowing of the `sys_user_permission_set` and `sys_user_position` write doors, for an AI service account holder only and only while a security catalog read fails. No switch restores the old behaviour.

Where a security catalog read fails and the name could not be placed, the refusal that keeps a set above the agent ceiling off an AI service account (ADR-0151 D3) judges every definition of the name either of the catalog's readers gives: the engine registry's, and now every one the kernel's metadata service keeps as well, served or disabled. These writes, admitted before with a `warn` that the catalog could not be read, are now refused with `400 VALIDATION_FAILED`, `invalid_value` at `permission_set` or `position`, naming the set (for a position: the position and each breaching set it binds) and what in it breaches:

- a grant whose set reference cannot be read, where a served set of that name kept only by the metadata service breaches the ceiling;
- a grant naming a set two holders keep, where the catalog's list cannot be read whole and a served holder kept only by the metadata service breaches (at the write door, an update that keeps the name: a fresh grant of such a name with no package named is answered `409` by the catalog-name refusal first);
- an assignment of a position that was read, where a set it binds cannot be placed (its reference cannot be read, or two holders keep it and the list cannot be read whole) and a definition of that set the metadata service keeps breaches the ceiling;
- in each case above, a breach in a definition the metadata service keeps besides the registry's under the same name: a disabled package's item the registry also answered for, or a second body of a name the registry lists;
- an assignment whose position cannot be read by this refusal, where a served position of that name kept only by the metadata service binds a set above the ceiling. At the write door this is reached only when the agent ceiling refusal ahead of this one read the position: where that read fails, the write is answered `503` there, before and after this change.

Where the catalog is read whole nothing moves: the set or position the catalog serves is the one judged. Where nothing read breaches, the write still proceeds, said at `warn`. A person's grants, a system write and a delete are judged as before, and the clamp at evaluation still holds whatever this door answers.
