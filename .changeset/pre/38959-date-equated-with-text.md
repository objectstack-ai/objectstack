---
'@objectstack/formula': minor
---

fix(formula)!: a date equated with text validates beside any other shape, and `date-text-ordering` always names an ordering (#38959)

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: not-required (already-registered cel-equality-ahead-of-a-mismatch-refused) the shapes this change refuses are bare-name flow conditions where an equality between a date field and a text field comes first, ahead of a shape the run answers and a record.FIELD comparison the check judges; each now takes the finding that comparison takes alone (a type-mismatch code, or date-text-ordering for a date ordered against text), the codes that entry names; a date ordered against a number in that spelling is served date-text-ordering, a pre-existing defect tracked by #40520; the replacement (compare text with text and numbers with numbers) is the fix -->

**BREAKING** accept-set narrowing, for one flow-condition spelling only, beside a wider accept-set widening. No switch restores the old behaviour.

**Widened.** A date or datetime field equated (`==` / `!=`) with a text field or computed text validated clean on its own. It was refused as `date-text-ordering` when the same expression also held another shape the check looks at and the run answers. Examples are a date ordered against a text literal and a concatenation with a date:

- `record.due_date < '2026-01-01' && record.due_date == record.title`, and the `!=` form under `||`
- `record.due_date < '2026-01-01' && [record.title].exists(x, record.due_date == x)`
- `'Due: ' + record.due_date == 'x' && record.due_date == record.title`
- `record.picked_up_at < '2026-01-01' && record.picked_up_at == upper(record.title)`
- `record.due_date < '2026-01-01' && record.due_date == 5`

The refusal's sentence said the equality "orders" the date and "answers which text sorts first", which is untrue of an equality. The run answers an equality: it compares the date's text with the text. This was an error at a validation rule, a record-triggered flow condition, a time-relative sweep and an unproven bare name, and a warning at a formula field and a flow condition with no declared outcome. `os validate`, `os build` and the metadata publish door now pass these expressions wherever they are written.

- An equality of a date with text is never judged. `date-text-ordering` is served only for an ordering (`<`, `<=`, `>`, `>=`) of a date against a text counterpart. That #32595 verdict is unchanged, and it is still served when an equality sits in the same expression: `record.due_date < record.notes && record.due_date == record.title` names `<` and `record.notes`. Where an expression orders a date against text more than once, the first ordering is the one named.

**Narrowed.** One flow-condition spelling was masked by the equality and is now judged. It mixes bare names with `record.FIELD` reads: a bare equality of a date with text comes first, then a shape the run answers (a date ordered against a text literal, or a concatenation with a date), then a `record.FIELD` comparison the check judges. The equality no longer ends the check, so the rest of the expression takes the finding it takes alone, at the grade the site gives it. Each of these validated clean before:

- a date field ordered against a text field, for example `due_date == title && due_date < '2026-01-01' && record.due_date < record.notes`: now `date-text-ordering` naming `<` and `record.notes`, an error at a record-triggered flow condition, a time-relative sweep and an unproven bare name, and a warning at a flow condition with no declared outcome. The run answers this one: it compares the text. The counterpart `upper(record.notes)`, the `record['due_date']` spelling and a datetime field (`record.picked_up_at >= record.title`) take their alone-finding the same way.
- a text field ordered against a number (`record.title > 5`), text arithmetic (`record.title - 5 > 0`), a boolean ordered against a number (`record.done > 5`) and boolean arithmetic (`record.done + 1 > 0`): now the `type-mismatch*` finding the part takes alone. That part fails the run wherever it is reached.

With the equality last, the same expressions were served `date-text-ordering` naming `==` at a record-triggered flow condition, a sweep and a flow condition with no declared outcome. They now take the finding listed above, so for a consumer that matches codes, the code or its operator moves there. One further move, at a flow whose bare names are unproven: `due_date < '2026-01-01' && record.due_date + 1 > 0 && due_date == title` moves from `date-arithmetic-run-fails` to `date-text-arithmetic-run-fails`, an error both times. A stored flow with any of these in a condition still registers: conditions are judged as advisories there.

- **Not its own finding:** a date ordered against a number in that spelling, for example `due_date == title && due_date < '2026-01-01' && record.due_date > 5`. Alone, `record.due_date > 5` is `date-number-ordering-run-fails`, or `date-number-ordering-run-may-fail` at a flow with no declared outcome. In the mixed spelling it validated clean before, and it is now served `date-text-ordering` naming `>`: an error at a record-triggered flow condition and a sweep, and only a warning at a flow condition with no declared outcome, although the run fails. At an unproven bare name it takes its own `date-number-ordering-run-fails`. This is a pre-existing defect, not one this change adds: with no equality at all, `due_date < '2026-01-01' && record.due_date > 5` is already served `date-text-ordering` naming `>` at a record-triggered flow condition, a sweep and a flow condition with no declared outcome before this change. With the equality last it is served `date-text-ordering` naming `>` at those three flow sites too. It is tracked by #40520.
- **Unchanged:** every flow value envelope (an `assignment` value, a `create_record` / `update_record` `fields.*` value) keeps the answer it had.

Fix for the narrowed spelling: compare text with text and numbers with numbers, for example `size(record.title) > 5`.
