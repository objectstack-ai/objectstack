---
'@objectstack/formula': minor
'@objectstack/spec': minor
---

fix(formula): an equality between two types no longer hides the type verdict of what follows it

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered cel-equality-ahead-of-a-mismatch-refused -->

**BREAKING** accept-set narrowing: an expression that validated clean is now refused (or warned, where the site grades the finding a warning) when the part after an equality between two types is refused on its own. No switch restores the old behaviour.

The type check of a CEL expression reported the first fault it met, and an equality between two different types (`record.due_date == record.title`, `record.title == 5`) was such a fault, one it does not report because the run answers the equality. So the rest of the expression went unjudged:

- `record.due_date == record.title && record.due_date < record.notes` validated clean, while `record.due_date < record.notes` alone is refused (`date-text-ordering`). The macro spelling `[record.title].exists(x, record.due_date == x) && …` and a bare flow condition `due_date == title && due_date < notes` did the same.
- `record.title == 5 && record.title > 5` and `record.due_date == record.title && record.due_date + 1 > 3` validated clean too, while the second part alone is a `type-mismatch*` or `date-arithmetic*` finding; in a flow condition `due_date == 5 && due_date > 5` hid `date-number-ordering*`.
- `record.title != 5 && record.due_date - record.borrow_date > duration('1h')` validated clean and fails on every run, while the subtraction alone is `date-text-arithmetic*`. `record.title == 5 && record.due_date - duration('24h') > now()` validated clean too; its run answers false without reaching the subtraction, and it is refused now because the subtraction is refused alone.
- A formula field `record.title == 5 ? today() - record.due_date : today() - record.borrow_date` validated clean and read `{}` on every row, while either branch alone is `date-duration-value`: a field cannot hold a duration.

- **Now:** `os validate`, `os build` and the metadata publish door reach past such an equality, and the expression takes the finding the rest of it takes alone, with the same code and operator, at the grade the site gives it (a flow condition, a validation rule, a hook condition, a formula field, a visibility or action predicate, a sharing rule condition). The field the finding names is read off the expression as a whole, so it can be the equality's: `record.title == 5 && record.notes > 5` names `record.title`. The equality itself is still never judged.
- **Unchanged:** the equality alone; an equality beside a shape the run answers (`record.due_date == record.title && record.due_date < '2026-01-01'`), which keeps its answer; every flow value envelope (an `assignment` value, a `create_record` / `update_record` `fields.*` value).
- **Stored flows:** a flow stored with the shape in a condition still registers, as conditions are judged as advisories there.

Fix: write the rest of the expression as it would pass alone, for a date against text `record.due_date < date(record.notes)`.
