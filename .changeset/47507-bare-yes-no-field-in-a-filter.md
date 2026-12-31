---
"@objectstack/formula": patch
---

Clause-②: yes
Metadata-protocol: none

A condition that is turned into a query filter says what to write when it is refused, and `compileCelToFilter` can take a bare yes/no field.

Before, `!record.is_converted` was refused with `unsupported operator "."`. The refusal now names the part in the author's own words and gives the comparison: write `record.is_converted == false`. The other rows the condition builder writes are refused the same way: `size(record.tags) == 0` (write `record.tags == null`), `'a' in record.tags` (write `record.tags != null && record.tags.contains('a')`) and `date('2026-01-01')` (write `'2026-01-01'`).

`compileCelToFilter`, `isPushdownableCel` and `lowerCelAst` accept a new option, `fields`: the declared columns of the object, as a record or a map of `{ type }` by field name (exported type `CelFilterFieldTypes`). With it, a field declared `boolean` or `toggle` may stand alone: `record.f` becomes `{ f: true }` and `!record.f` becomes `{ f: false }`, also under `&&`, `||` and `!( … )`. An empty value matches neither, as in the expression. A field of any other type is refused. Without the option a bare field is refused as before.
