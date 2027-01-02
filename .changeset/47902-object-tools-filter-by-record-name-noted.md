---
'@objectstack/core': patch
'@objectstack/mcp': patch
'@objectstack/service-analytics': patch
---

`query_records`, `aggregate_records` and the preview of `delete_records` say so when a filter compares a lookup with a value that is no record the caller can read, such as a department's or a person's name

Clause-②: yes (widening)
Metadata-protocol: none

A filter on a reference field (`lookup`, `master_detail`, `user`, `tree`) compares the id the field stores. Filtered by a name, the object tools answered a plain 0 (or, with `$ne`, every record), and nothing said that the name was not understood. The two read tools and the preview an unconfirmed `delete_records` answers now give the note `query_dataset` gives, in the same members and words.

- The answer carries an entry in `notAnOption`: the field, the value, the object the field refers to in `reference`, and in `storedValue` the id of the record when the value is the exact name of one record the caller can read. `ifNotAnOption` says what to do about it. The `filter` of a single aggregation is judged beside `where`.
- The query still runs on the filter as sent: no filter is rewritten, none is refused, and the rows and figures are what they were. Answers about choice fields are unchanged.
- The preview still deletes nothing. A confirmed `delete_records` is unchanged: no note, no refusal, no extra read.
- The records are read as the caller, through the same door and checks as `aggregate_records` itself, over HTTP and over stdio. An id or a name of a record the caller cannot read and a made-up value get the same words.
- Nothing is read for a filter that compares no reference field with a value. Otherwise there are at most three reads per referenced object, for at most 500 values of it.
- `query_dataset`: a select filtered by an option's label under the name of its dimension, where that differs from the field's own name, gets the note the field's own spelling already got.
- `@objectstack/core` exports the shared reading: `referenceValuesNotRecords`, `readReferenceValues` and `REFERENCE_VALUES_MAX`, with their types.
