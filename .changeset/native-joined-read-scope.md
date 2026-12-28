---
'@objectstack/service-analytics': patch
---

fix(analytics)!: a report no longer leaves out records whose related record the reader may not read, and a group or a measure through a lookup that holds several records is refused

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, public export or stored row changes, and every dataset still saves; what narrows is the analytics query's answer to three questions through a multiple: true lookup, which has no rewritten form -->

**BREAKING:** on a SQL database, three kinds of dataset query through a lookup that holds several records (`multiple: true`) are refused with `400 INVALID_FIELD` where they answered before. A report or dashboard widget that asks one of them shows an error after the upgrade, where it showed a number. No switch restores the old answer. The query was already refused where the engine runs it.

- Grouping by a field behind such a lookup.
- A measure over a field behind it, such as a sum.
- A filter through it, in a query that also asks for something only the database's own join answers: a measure over a field of a related record, a group by a field two relationships away, a date range on a date of a related record (with or without `compareTo`), or a condition on a related field under `$not`.

**What they answered before.** The join compared the stored list with one id and found nothing, so every record read as if its lookup were empty. A group was one empty group holding all records, and a sum was 0. A filter through the lookup alone found nothing, and one beside another condition under `$or` answered with that other condition alone. Where a read rule applied to the related object, the answer was no rows, or 0. The numbers could look plausible. They were right only where the lookup is empty on every record.

**What to do.** The refusal names the lookup and the reason. To count records by such a lookup, filter through it, one measure for each value. For the third kind, leave the measure, the group, the date range or the condition out of that query. A `$not` on a field of another related record can be written as `$ne` or `$nin`. On the lookup that holds several records it cannot: there `$ne` and `$nin` keep a record when one of its related records differs, not when none matches. A lookup that only ever holds one record can be declared without `multiple: true`.

**What is new.**

- A dataset query that reads a field of a related record left out every record whose related record the reader may not read, or that has none, as soon as a read rule applied to the related object. So a count was too low, and it changed with the measures beside it. Such a record is now counted, as it already was where the engine runs the query. **A number in an existing report or dashboard can rise.** Nothing of a related record that the reader may not read is shown. For a reader whom a read rule restricts, grouping by a field of the related record puts such records together under `(restricted)`, with the records that have no related record.
- A filter through a lookup that holds several records now counts a record when one of its related records satisfies the condition. It counted none.
- Sorting by a yes/no field of a related record puts the `(restricted)` group in a fixed place. The order was undefined beside it.
