---
'@objectstack/spec': minor
'@objectstack/core': patch
'@objectstack/service-analytics': patch
---

`query_dataset` says so when a filter compares a lookup with a value that is no record the caller can read, such as a department's or a person's name

Clause-②: yes
Metadata-protocol: added
Skills-docs: none — the new key is on a tool's answer, no metadata author writes it, and the ask skill already says to do what `ifNotAnOption` says

A filter on a reference field (`lookup`, `master_detail`, `user`, `tree`) compares the id the field stores. Filtered by a name, `query_dataset` answered a plain 0 (or, with `$ne`, every row), and nothing said that the name was not understood, although the same dataset grouped by that field shows the name.

- The answer now carries an entry in `notAnOption`, as it does for a choice field: the field as the filter spells it, the value, the object the field refers to in the new optional member `reference`, and in `storedValue` the id of the record when the value is the exact name of one record the caller can read, unless that object's `enable` block serves no `list`. `ifNotAnOption` says what to do about it. Fields of the dataset's object, dimension names and relationship paths (`owner_id.primary_business_unit_id`) are judged alike.
- The query still runs on the filter as sent: no filter is rewritten and none is refused.
- The records are read as the caller. An id or a name of a record the caller cannot read and a value that is nothing at all get the same words, and the text says that the answer stands if that id was meant.
- Nothing is read for a filter that names no reference field. Otherwise there is one read per referenced object, and up to two more when a value is no id.
- Answers about choice fields are unchanged.
- `@objectstack/core` exports `referenceValuesCompared`; `DimensionLabelDeps` in `@objectstack/service-analytics` takes an optional `readReferenceValues`.
