---
'@objectstack/lint': minor
'@objectstack/spec': patch
---

fix(lint)!: refuse a record read in a `beforeFind` / `afterFind` hook condition

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up #41006 — skills/objectstack-data/references/data-hooks.md, content/docs/automation/hooks.mdx (their examples do not hit the refusal, but their prose teaches `condition` over `record` and `previous` with no event limit, and no doc says a read-event condition reads only the request, `record.ast` / `record.options`)

**BREAKING** accept-set narrowing of `os validate`, `os build`, `os lint` and the publish door. A hook whose `events` include `beforeFind` or `afterFind` and whose `condition` reads `record.<field>` or `previous` is now an error finding (`expression-invalid`, at `hooks[N].condition`), on any target, `object: '*'` included; the publish door refuses the `hook` write with 422 `INVALID_METADATA`. The finding names the hook, the read event and each read. No switch restores the old behaviour.

- **Why.** A read event carries no row: the condition gate binds the read's request (`{ ast, options }`) as `record` and leaves `previous` unbound, so a `record.<field>` or `previous` read faulted and rejected every read it gated at run time (and a `has(record.<field>)` test was always false, so the hook never ran), while `os validate` and the publish door accepted it.
- **Still accepted.** `record.ast` and `record.options`: the read's request, which evaluates on both read events; this rule leaves them to the existing field-existence check, unchanged (it accepts them on `object: '*'` and reads them as unknown fields on a named target). A condition on a write event, a read-event condition that reads neither a record field nor `previous`, and a source that does not parse (the syntax check refuses it).
- **Reworded.** A bare name was already refused; on a read-event hook its finding no longer prescribes the `record.<field>` spelling, except for a bare `ast` or `options`, where it prescribes `record.ast` / `record.options`, the request read that evaluates there. On a hook whose every event is a read event the null-guard finding (`Guard it with '!= null'`) no longer joins this refusal, since the read it would guard is refused; a hook on a read and a write event keeps it.

Fix: drop the condition and decide inside the hook body, which reads the request (`ctx.input`) and the reader (`ctx.user`); for a hook on a read event and a write event, move the read event into a hook of its own and keep the condition on the write event.

<!-- adr-0087: registered hook-read-event-condition-record-read-refused -->
