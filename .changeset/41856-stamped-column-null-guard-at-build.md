---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

fix(lint)!: os build refuses arithmetic and `previous.` reads on `created_at` / `updated_at` at every flow and hook condition, as the publish gate does

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — no skills/** text teaches a null guard on `created_at` / `updated_at`; the two docs pages that do (`automation/hooks.mdx`, `automation/flows.mdx`) are updated here, and the finding names its own repair

<!-- adr-0087: registered flow-hook-condition-stamped-column-null-guard-at-build -->

`os build` / `os validate` / `os lint` now judge `created_at` and `updated_at` at every hook condition (any event) and every record-triggered flow condition (start, edge, decision branch), not only at a hook whose events include `beforeInsert`. Arithmetic on either column (`record.updated_at - record.created_at > duration('1h')`) and an ordering or arithmetic on `previous.created_at` / `previous.updated_at` with no `!= null` guard are now an `expression-invalid` error at the build, with the same null-guard finding the runtime publish gate already gave. The publish gate's verdicts do not change.

Until now an author whose build was clean was refused only at publish for these conditions on an `afterInsert`, `afterUpdate`, `afterDelete`, `beforeUpdate` or `beforeDelete` hook and on a record-triggered flow.

Still accepted at both: an ordering comparison (`<`, `<=`, `>`, `>=`) over the current row's `record.created_at` / `record.updated_at` where every event reads a stamped row, which a stored row never holds `null` in. A hook that also lists a read event keeps the ordering verdict at both, and so does an object the platform provisions no storage for.

Fix: guard each operand in the same branch (`previous != null && previous.created_at != null && …`). Stored metadata is not rewritten or refused at boot.
