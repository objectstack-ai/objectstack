---
'@objectstack/formula': minor
'@objectstack/spec': patch
---

fix(formula)!: `timestamp(record.x) > record.amount` is refused beside a conjunct that draws a `type-mismatch` or `date-text-ordering` finding, as the field spelling is

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: not-required (already-registered timestamp-call-number-field-ordering-refused) the entry names the timestamp() call ordered against a number field at every site, and this PR widens its surface and reason to the spelling beside a conjunct that draws a type-mismatch or date-text-ordering finding -->

**BREAKING** accept-set narrowing. No switch restores the old behaviour.

A `timestamp()` call over a `datetime` field, ordered against a number field, is refused at every site. Beside another conjunct that draws a `type-mismatch` warning, or a `date-text-ordering` finding (a date ordered against a text field), the type check answered that finding alone and never reached the call's ordering, which faults whenever the run reaches it. The same source written with the field read instead of the call was already refused under `date-number-ordering`.

**FROM** (validated with only a warning):

```
record.title > 5 && timestamp(record.picked_up_at) > record.amount
record.due_date > record.title && timestamp(record.picked_up_at) > record.amount
```

**TO** (refused, as the field spellings `record.title > 5 && record.due_date > record.amount` and `record.due_date > record.title && record.picked_up_at > record.amount` already were):

| Site | Was | Now |
|:---|:---|:---|
| formula field and the other sites where a fault reads null | warning `type-mismatch` / `date-text-ordering` | error `date-number-ordering` |
| sharing rule condition | warning `type-mismatch` / `date-text-ordering` | error `date-number-ordering` |
| flow condition that declares no fault outcome, in any spelling (`title > 5 && timestamp(picked_up_at) > amount` too) | warning `type-mismatch-run-may-fail` / `date-text-ordering` | error `date-number-ordering-run-may-fail` |
| flow condition whose bare names are unproven: `title > 5 && timestamp(picked_up_at) > amount` | warning `type-mismatch-run-may-fail` | error `date-number-ordering-run-may-fail` |
| flow condition whose bare names are unproven: `title > 5 && timestamp(record.picked_up_at) > record.amount` | warning `type-mismatch-run-may-fail` | error `date-number-ordering-run-fails` |

Beside a `date-text-ordering` conjunct, the sites that declare a fault outcome already refused the source under `date-text-ordering`. They now refuse it under `date-number-ordering-fail-closed`, `-fail-open` or `-run-fails`, as the field spelling. Beside a `type-mismatch` conjunct, those sites keep their `type-mismatch-fail-closed`, `-fail-open` or `-run-fails` error. The reversed spelling (`record.amount < timestamp(record.picked_up_at)`) is refused the same way.

**Unchanged:**
- A `type-mismatch` warning beside a sound `timestamp()` ordering (`record.title > 5 && timestamp(record.picked_up_at) > now()`) stays a warning.
- A date ordered against a number ahead of the call (`record.due_date > 5 && timestamp(record.picked_up_at) > record.amount`) answers that first ordering, as before.

Fix: compare the instant with an instant, `timestamp(record.picked_up_at) > timestamp(record.start_at)`, or use `daysBetween(record.picked_up_at, today()) > record.amount` for a span in whole days. Then fix the other conjunct its finding names.
