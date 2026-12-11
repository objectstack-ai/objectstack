---
'@objectstack/lint': minor
'@objectstack/spec': patch
---

fix(lint)!: refuse a record read in a `beforeFind` / `afterFind` hook condition

Clause-②: no
Metadata-protocol: narrowed
Skills-docs: none — the refusal names the event and the fix, and no shipped skill or doc teaches a condition on a read-event hook

**BREAKING** accept-set narrowing of `os validate`, `os build`, `os lint` and the publish door. A hook whose `events` include `beforeFind` or `afterFind` and whose `condition` reads `record.<field>`, `previous.<field>` or a bare name its object declares as a field is now an error finding (`expression-invalid`, at `hooks[N].condition`); the publish door refuses the `hook` write with 422 `INVALID_METADATA`. The finding names the hook, the read event and each read. No switch restores the old behaviour.

- **Why.** A read event carries no record: the condition gate binds no row as `record` and no `previous` there, so such a condition rejected every read it gated at run time (and a `has(record.<field>)` test was always false, so the hook never ran), while `os validate` and the publish door accepted it.
- **Not judged.** A condition on a write event, a read-event condition that reads no record, and a source that does not parse (the syntax check refuses it).

Fix: drop the condition and decide inside the hook body, which reads the request (`ctx.input`) and the reader (`ctx.user`); for a hook on a read event and a write event, move the read event into a hook of its own and keep the condition on the write event.

<!-- adr-0087: registered hook-read-event-condition-record-read-refused -->
