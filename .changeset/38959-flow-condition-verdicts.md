---
'@objectstack/formula': minor
'@objectstack/spec': minor
---

fix(formula)!: a date-text fault is no longer hidden behind a type-mismatch warning, a text or boolean field read by index (`record['FIELD']`) takes the type-mismatch verdict, and a macro variable ordered against a text literal is no longer refused

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — `skills/objectstack-formula/SKILL.md` rule 5 already states "The build refuses date arithmetic (`end - start`, `date + n`)" and refuses a `date` / `datetime` field in a timestamp-only call, with no exception for a source that also carries a type mismatch; no skill teaches the index spelling, the type-mismatch warning, or ordering a macro variable over date fields

<!-- adr-0087: registered flow-condition-mismatch-warning-and-index-mismatch-refused -->

**BREAKING** accept-set narrowing. A flow condition that faults fails the run. Two shapes that published and then failed every run are refused:

- **A date-text fault behind a type-mismatch warning.** The authoring check reported one finding per source and asked the text / boolean type mismatch first; the date-text check was asked only when that answered nothing. Where the mismatch is a warning (a flow that is not record-triggered, a bare name a node can rebind, a formula field), `due_date - borrow_date > duration('1h') && record.title > 5` and `record.active > 5 && isoDate(picked_up_at) == 'x'` published with the warning alone. The more severe verdict now wins: the date-text error (`date-text-arithmetic-run-may-fail`, `date-text-call-run-may-fail`, `date-text-arithmetic` on a formula) is reported instead of the warning, also when the mismatch comes first in the source. Where the mismatch is an error already (a record-triggered flow, a sweep of the typed object) it keeps its code.
- **A type mismatch through an index read.** `record['title'] > 5`, `record['active'] + 1 > 3`, `previous['title'] > 5` passed while their member spellings were judged. An index read of `record` / `previous` now takes the text / boolean type-mismatch verdict its member spelling takes (`type-mismatch-run-fails`, `-sweep-run-fails`, or the `-run-may-fail` warning), named by the member spelling. The date-text verdicts an index read took before keep their codes; an ordering of a date read against a text field through an index read alone (`record['due_date'] > record['title']`, which the runtime answers) stays unjudged.

Widened in the same change: a variable a macro binds (`exists`, `all`, `exists_one`, `map`, `filter`) is typed as an element of the list it ranges over, so `[due_date, record.borrow_date].exists(d, d > '2026-01-01')`, which the runtime answers, is no longer refused as a type mismatch; `[title].exists(t, t > 5)` stays refused.

- **Where.** `os validate` / `os build` report an `error`, and the flow publish door refuses the publish with `INVALID_METADATA` (422). `registerFlow` logs it as an advisory and still registers the flow, so a stored flow keeps its run-time behaviour until it is next published. The run-time evaluator is unchanged.

## FROM → TO

| FROM | TO |
|:---|:---|
| `due_date - borrow_date > duration('1h') && record.title > 5` | `daysBetween(borrow_date, due_date) >= 1 && size(record.title) > 5` |
| `record['title'] > 5` | `size(record['title']) > 5` |
| `record['active'] + 1 > 3` | `record['active'] == true` |

One-line fix: compare like with like in a flow condition, whichever way a field is spelled; use `size(…)` / `double(…)` to make text a number, `true` / `false` for a boolean, and `daysBetween(a, b)` / `addDays(d, n)` / `date(…)` for a date.
