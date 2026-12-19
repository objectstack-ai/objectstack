---
'@objectstack/lint': minor
---

fix(lint): a `beforeFind` / `afterFind` hook condition on a named object may read `record.options` / `record.ast`

Clause-②: yes
Metadata-protocol: added

Widening of the accept set of `os validate`, `os build`, `os lint` and the `hook` publish door. On a hook whose every event is `beforeFind` or `afterFind`, a condition that reads the read's request (`record.options.limit == 5`, `has(record.options.limit)`, `record.ast.object == 'crm_task'`) is now accepted on a named target (`object: 'crm_task'`, or a list of objects), as it already was on `object: '*'`. The condition gate binds the request as `record` on a read event, so these reads evaluate at run time; before, the field-existence check refused them as `unknown field options on crm_task`, while the read-event finding told the same author that only `record.ast` and `record.options` are readable.

- **Own column of the same name.** On a hook whose every event is a read event, the request wins even when the object declares an `options` or `ast` field: the gate reads the request there, so that column's type and list-valued verdicts no longer apply to `record.options` / `record.ast`.
- **Unchanged.** A hook that also lists a write event keeps the field-existence verdict: on the write event `record.options` reads the row, which faults when the object does not declare that field. Every other record field read, and any `previous` read, is still refused on a read event. A misspelt request member (`record.optoins`) is still an unknown field, now with `did you mean options?`.
