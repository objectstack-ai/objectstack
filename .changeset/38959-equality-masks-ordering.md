---
'@objectstack/formula': minor
'@objectstack/spec': minor
---

fix(formula): an equality between two types no longer hides the type verdict of what follows it

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered cel-equality-ahead-of-a-mismatch-refused -->

The type check of a CEL expression reported the first fault it met, and an equality between two different types (`record.due_date == record.title`, `record.title == 5`) was such a fault, one it does not report because the run answers the equality. So the rest of the expression went unjudged:

- `record.due_date == record.title && record.due_date < record.notes` validated clean, while `record.due_date < record.notes` alone is refused (`date-text-ordering`). The macro spelling `[record.title].exists(x, record.due_date == x) && …` and a bare flow condition `due_date == title && due_date < notes` did the same.
- `record.title == 5 && record.title > 5` and `record.due_date == record.title && record.due_date + 1 > 3` validated clean too, while the second part alone is a `type-mismatch*` or `date-arithmetic*` finding.

- **Now:** `os validate`, `os build` and the metadata publish door reach past such an equality, and the expression takes exactly the finding the rest of it takes alone, with the same code, operator, field and sentence, at the grade the site gives it (a flow condition, a validation rule, a formula field, a visibility or action predicate, a sharing rule condition). The equality itself is still never judged.
- **Unchanged:** the equality alone; an equality beside a shape the run answers (`record.due_date == record.title && record.due_date < '2026-01-01'`), which keeps its answer; every flow value envelope (an `assignment` value, a `create_record` / `update_record` `fields.*` value).
- **Stored flows:** a flow stored with the shape in a condition still registers, as conditions are judged as advisories there.

Fix: write the rest of the expression as it would pass alone, for a date against text `record.due_date < date(record.notes)`.
