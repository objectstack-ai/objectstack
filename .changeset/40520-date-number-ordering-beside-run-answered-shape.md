---
'@objectstack/formula': minor
---

fix(formula)!: a flow condition that orders a date against a number beside a shape the run answers takes the date-number finding, not `date-text-ordering`

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: not-required (already-registered flow-condition-date-number-ordering-refused) that entry registers a flow condition ordering a date or datetime field against a number as refused under date-number-ordering-run-fails or -run-may-fail in every spelling (bare name, record.FIELD, index, macro variable); this change serves that same finding where a shape the run answers sat ahead of the ordering and hid it, so the entry's surface, replacement and acceptance criteria are this change's -->

**BREAKING** accept-set narrowing, in flow conditions only. No switch restores the old behaviour.

A flow condition that orders a `date` or `datetime` field against a number faults on every run: the run holds the field as its text, and no overload orders that text against a number. Alone, `record.due_date > 5` is refused as `date-number-ordering-run-fails` (or `-run-may-fail` at a flow with no declared outcome). Beside a shape the type check flags and the run answers, such as a date ordered against a text literal or a concatenation with a date, the check took the ordering for a date ordered against text. It served it as `date-text-ordering`, whose sentence says the comparison "does not fault", and only as a warning at a flow condition with no declared outcome:

- `due_date < '2026-01-01' && record.due_date > 5`, `record.due_date < '2026-01-01' && record.due_date > 5`, and the same with a leading equality, `due_date == title && due_date < '2026-01-01' && record.due_date > 5`
- `>=` against `5.5`, a datetime field (`record.picked_up_at > 5`), the number first (`5 < record.due_date`), the bare name (`due_date < '2026-01-01' && due_date > 5`) and a macro variable (`[record.due_date].exists(d, d > 5)`)
- a concatenation ahead of it, `'Due: ' + record.due_date == 'x' && record.due_date > 5`

**Now:** these conditions take the finding the ordering takes alone, with its code, operator and field, at a record-triggered flow, a time-relative sweep, a flow with no declared outcome and a flow whose bare names are unproven:

| Expression shape | Site | Before | Now |
|:---|:---|:---|:---|
| `record.FIELD` date ordered against a number, behind a run-answered shape | record-triggered flow, sweep | error `date-text-ordering` | error `date-number-ordering-run-fails` |
| the same | no declared outcome | **warning** `date-text-ordering` | error `date-number-ordering-run-may-fail` |
| the same | bare names unproven | error `date-number-ordering-run-fails` with a bare prefix; **warning** `date-text-ordering` with an all-`record.FIELD` prefix | error `date-number-ordering-run-fails` |
| bare date name ordered against a number, behind a bare run-answered shape | record-triggered flow, sweep / no declared outcome / bare names unproven | error / **warning** / **warning** `date-text-ordering` | error `date-number-ordering-run-fails` / `-run-may-fail` / `-run-may-fail` |
| `due_date == title && due_date < '2026-01-01' && record['due_date'] > 5` (index read) | all four flow sites | **clean** | error `date-number-ordering-*` |
| `record.due_date < record.notes && record.due_date > 5` (a text ordering ahead of the number ordering) | record-triggered flow, sweep, bare names unproven | error `date-text-ordering` naming `<` | error `date-number-ordering-run-fails` naming `>`, as a flow with no declared outcome already served |
| `record.due_date < '2026-01-01' && record.title > 5 && record.due_date > 5` | no declared outcome | **warning** `type-mismatch-run-may-fail` | error `date-number-ordering-run-may-fail` |

**Unchanged:** a date ordered against a text counterpart keeps `date-text-ordering`, alone or beside any other shape (`record.due_date < '2026-01-01' && record.due_date < record.notes`). A formula field, a validation rule and a sharing or visibility predicate keep the answer they had: those sites do not judge a date ordered against a number. A flow value envelope keeps its answer. A stored flow with such a condition still registers: conditions are judged as advisories there.

Fix: write the date side as a span in days or compare a date with a date: `daysBetween(record.due_date, today()) > 5`, `record.due_date < daysFromNow(5)`.
