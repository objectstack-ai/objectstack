---
'@objectstack/objectql': minor
'@objectstack/spec': minor
---

fix(objectql)!: a parent-scoped readonlyWhen locks under the header a row leaves as well as the one it lands on

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — no skill under `skills/` teaches which header a `parent`-scoped `readonlyWhen` is judged under when a record moves to another header; `content/docs/data-modeling/fields.mdx` states the rule in this change

<!-- adr-0087: registered readonly-when-parent-lock-under-the-header-a-row-leaves -->

**BREAKING** for an UPDATE (by id or bulk) that moves a master-detail detail record to another header and writes a field whose `readonlyWhen` reads `parent`. No switch restores the old behaviour.

- **The rule.** A `readonlyWhen` that reads `parent` is judged under the header the record leaves and under the header it lands on, each before and after the write as every `readonlyWhen` is, and holds when it is TRUE under either. A caller's incoming value for a field locked that way is ignored (or, under `strictReadonlyWrites`, refused with `ERR_READONLY_FIELD_REJECTED`), as for any locked field. A bulk update keeps the field for the whole batch when it is locked for at least one matched row.
- **The `master_detail` field.** Its own `parent`-scoped lock is judged the same way, so a field such as `hd` with `readonlyWhen: "parent.status == 'paid'"` keeps the record under its header on a move off a paid header as well as onto one. The rest of that write is then judged under the header the record keeps.
- **A header the caller cannot read.** When the caller is not served the stored master-detail field, or cannot read the header it names, the header the record leaves binds no `parent`, and the lock holds, as an unbound `parent` already does.
- **Unchanged.** A move that changes no locked field lands when the `master_detail` field carries no lock. `requiredWhen` keeps its binding. A system write is judged as before by `readonlyWhen`, which exempts no caller, so this rule applies to it too. A value a `beforeUpdate` hook writes is still not judged.
- **The fix.** Nothing to rewrite in metadata. Change such a field while the record is under an unlocked header, or derive it in a `beforeUpdate` hook. To freeze a whole document, header and lines together, declare `closedStates` on the header object. The rule is in the protocol-19 upgrade guide (`readonly-when-parent-lock-under-the-header-a-row-leaves`).
