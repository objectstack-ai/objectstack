---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

fix(lint)!: refuse an unguarded read of an optional request member in a `beforeFind` / `afterFind` hook condition

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up owed — skills/objectstack-data/references/data-hooks.md, skills/objectstack-data/evals/hooks-security-seeds-datasources.json, content/docs/automation/hooks.mdx

**BREAKING** accept-set narrowing of `os validate`, `os build`, `os lint` and the `hook` publish door. A hook whose `events` include `beforeFind` or `afterFind` and whose `condition` reads an optional member of the read's request with no test that it is set is now an error finding (`expression-invalid`, at `hooks[N].condition`), on a named object and on `object: '*'` alike. The finding names each read and the `has(...)` form. No switch restores the old behaviour.

- **Why.** `record` is the read's request there, and a member the read did not set is absent, not null. The condition faulted with `No such key: limit` and rejected the read, so a hook that validated and published made ordinary reads of its object fail. A `!= null` test faults the same way.
- **Which members are optional.** Every member of `record.ast` that the query schema does not require (all but `object`), `record.options` itself (absent on a read made with no options), and everything nested in one.
- **Still accepted.** A read behind `has(...)`, `'limit' in record.ast` or `!has(...) || …`, in either order; an optional read (`record.ast.?limit.orValue(0)`); a condition on a write event.

FROM → TO:

- `record.ast.limit > 1000` → `has(record.ast.limit) && record.ast.limit > 1000`
- `record.ast.limit != null && record.ast.limit > 1000` → `has(record.ast.limit) && record.ast.limit > 1000`
- `has(record.options.limit) && record.options.limit > 1000` → `has(record.options) && has(record.options.limit) && record.options.limit > 1000`

Fix: put one `has(...)` before the read for each optional step the finding names.

<!-- adr-0087: registered hook-read-event-condition-optional-request-member-unguarded-refused -->
