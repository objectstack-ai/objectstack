---
'@objectstack/formula': minor
---

fix(formula)!: a date equated with text validates beside any other shape, and `date-text-ordering` always names an ordering (#38959)

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: not-required (already-registered cel-equality-ahead-of-a-mismatch-refused) the one shape this change refuses is an equality between a date field and a text field ahead of a text field ordered against a number, the shape and the type-mismatch finding that entry already names; its replacement (compare text with text and numbers with numbers) is the fix -->

**BREAKING** accept-set narrowing, for one flow-condition shape only, beside a wider accept-set widening. No switch restores the old behaviour.

**Widened.** A date or datetime field equated (`==` / `!=`) with a text field or computed text validated clean on its own. It was refused as `date-text-ordering` when the same expression also held another shape the check looks at and the run answers. Examples are a date ordered against a text literal and a concatenation with a date:

- `record.due_date < '2026-01-01' && record.due_date == record.title`, and the `!=` form under `||`
- `record.due_date < '2026-01-01' && [record.title].exists(x, record.due_date == x)`
- `'Due: ' + record.due_date == 'x' && record.due_date == record.title`
- `record.picked_up_at < '2026-01-01' && record.picked_up_at == upper(record.title)`
- `record.due_date < '2026-01-01' && record.due_date == 5`

The refusal's sentence said the equality "orders" the date and "answers which text sorts first", which is untrue of an equality. The run answers an equality: it compares the date's text with the text. This was an error at a validation rule, a record-triggered flow condition, a time-relative sweep and an unproven bare name, and a warning at a formula field and a flow condition with no declared outcome. `os validate`, `os build` and the metadata publish door now pass these expressions wherever they are written.

- An equality of a date with text is never judged. `date-text-ordering` is served only for an ordering (`<`, `<=`, `>`, `>=`) of a date against a text counterpart. That #32595 verdict is unchanged, and it is still served when an equality sits in the same expression: `record.due_date < record.notes && record.due_date == record.title` names `<` and `record.notes`. Where an expression orders a date against text more than once, the first ordering is the one named.

**Narrowed.** One flow-condition shape was masked by the equality and is now judged. It mixes bare names with a `record.FIELD` read, for example `due_date == title && due_date < '2026-01-01' && record.title > 5`. It validated clean and now takes the `type-mismatch*` finding that `record.title > 5` takes alone, at the grade the site gives it. That part fails the run wherever it is reached. The shape needs three parts:

- an equality of a date with text (bare, in a macro, or `!=`)
- a shape the run answers (a date ordered against a text literal, or a concatenation with a date)
- a `record.FIELD` text field ordered against a number

With the equality last, the same expression was served `date-text-ordering` naming `==`. It now takes the same `type-mismatch*` code at the same grade. For a consumer that matches codes, the code moves from `date-text-ordering` to `type-mismatch*` on that shape. A stored flow with the shape in a condition still registers: conditions are judged as advisories there.

- **Unchanged:** every flow value envelope (an `assignment` value, a `create_record` / `update_record` `fields.*` value) keeps the answer it had.

Fix for the narrowed shape: compare text with text and numbers with numbers, for example `size(record.title) > 5`.
