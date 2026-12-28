---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

fix(lint): a span measured from `created_at` / `updated_at` needs no null guard in a flow or hook condition

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: none — no skills/** text teaches a null guard on `created_at` / `updated_at`; the two docs pages that do (`automation/hooks.mdx`, `automation/flows.mdx`) are updated here

`os build` / `os validate` / `os lint` and the runtime publish gate no longer ask for a `!= null` guard on a binary `+` or `-` over the current row's `record.created_at` / `record.updated_at`, in a record-triggered flow condition or a hook condition whose every event reads a stamped row. The platform writes both columns on every stored row, so the operand cannot be null, and an ordering over them (`record.created_at > timestamp('2025-01-01T00:00:00Z')`) was already accepted for that reason.

- `now() - record.created_at > duration('1h')`: FROM refused as nullable TO accepted, at both doors.
- `record.updated_at - record.created_at > duration('1h')`: still refused, now with one finding instead of three. The runtime holds both columns as text and the subtraction faults on every row, so a null guard never repaired it. Write `datetime(record.updated_at) - datetime(record.created_at) > duration('1h')`.

Still refused with the null guard: any `previous.created_at` / `previous.updated_at` operand (`previous` is null on an insert), a unary minus, a `beforeInsert` hook with a `priority` below 10 (it runs before the stamp), a hook that also lists a read event, and an object the platform provisions no storage for. The `flow-hook-condition-stamped-column-null-guard-at-build` and `before-insert-hook-stamped-column-ordering-by-priority` migration entries are reworded to match.

`NullGuardFinding`, exported from `@objectstack/lint`, gains an optional `negated`: a negated operand (`-record.x`) and a subtracted one both report the operator `-`, and a caller that leaves out subtractions still has to judge the negation.
