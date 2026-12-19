---
'@objectstack/formula': minor
'@objectstack/spec': patch
---

fix(formula)!: `timestamp(record.x) > record.amount` is refused beside a conjunct that draws a type-mismatch warning, as the field spelling is

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: not-required (already-registered timestamp-call-number-field-ordering-refused) the entry names the timestamp() call ordered against a number field at every site, and this PR widens its surface and reason to the spelling beside a conjunct that draws a type-mismatch warning -->

**BREAKING** accept-set narrowing. No switch restores the old behaviour.

A `timestamp()` call over a `datetime` field, ordered against a number field, is refused at every site. Beside another conjunct that draws a `type-mismatch` warning, the type check answered that warning alone and passed the source, which faults on every row. The same source written with the field read instead of the call was already refused.

**FROM** (validated with only a `type-mismatch` warning, faulted on every row):

```
record.title > 5 && timestamp(record.picked_up_at) > record.amount
```

**TO** (refused, as the field spelling `record.title > 5 && record.due_date > record.amount` already was):

| Site | Was | Now |
|:---|:---|:---|
| formula field and the other sites where a fault reads null | warning `type-mismatch` | error `date-number-ordering` |
| sharing rule condition | warning `type-mismatch` | error `date-number-ordering` |
| flow condition that declares no fault outcome, in either spelling (`title > 5 && timestamp(picked_up_at) > amount` too), and a flow condition whose bare names are unproven, in the bare spelling | warning `type-mismatch-run-may-fail` | error `date-number-ordering-run-may-fail` |

Sites where the `type-mismatch` is already an error (`-fail-closed`, `-fail-open`, `-run-fails`) keep that error. The reversed spelling (`record.amount < timestamp(record.picked_up_at)`) is refused the same way.

**Unchanged:** a `type-mismatch` warning beside a sound `timestamp()` ordering (`record.title > 5 && timestamp(record.picked_up_at) > now()`) stays a warning.

Fix: compare the instant with an instant, `timestamp(record.picked_up_at) > timestamp(record.start_at)`, or use `daysBetween(record.picked_up_at, today()) > record.amount` for a span in whole days, and fix the other conjunct the warning names.
