---
"@objectstack/formula": minor
"@objectstack/objectql": minor
"@objectstack/plugin-sharing": minor
---

Clause-②: yes
Metadata-protocol: added

The open work of an assignment rule may be a yes/no field alone, and a condition that cannot become a query filter now says what to write.

An assignment rule that picks the least loaded member counts each member's open records by an expression. `!record.is_converted` was refused when the rule was saved, with `unsupported operator "."`, although the form writes it. It is now accepted, and so is `record.is_converted`. `!record.is_converted` counts the records answered "no"; a record nobody has answered yet is not counted. To count that one too, write `record.is_converted != true`. A field that is not a yes/no field still needs a comparison, and the refusal says which.

Sharing rules and row-level rules still refuse a field that stands alone. Their refusal now names the part in the author's own words and gives the comparisons: `record.is_converted != true` ("not yes, or not answered") or `record.is_converted == false` ("answered no"). The other rows the condition builder writes are refused the same way: `size(record.tags) == 0` (write `record.tags == null`), `'a' in record.tags` (write `record.tags != null && record.tags.contains('a')`) and `date('2026-01-01')` (write `'2026-01-01'`).

For code that calls the compiler: `compileCelToFilter`, `isPushdownableCel` and `lowerCelAst` accept a new option, `fields`, the declared columns of the object, as a record or a map of `{ type }` by field name (exported type `CelFilterFieldTypes`). With it, a field declared `boolean` or `toggle` may stand alone: `record.f` becomes `{ f: true }` and `!record.f` becomes `{ f: false }`, also under `&&`, `||` and `!( … )`. Without it a bare field is refused as before. `assignmentExpressionRefusals` takes the rule's object as an optional second argument, for the same purpose.
