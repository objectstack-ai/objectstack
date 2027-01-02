---
"@objectstack/lint": minor
---

feat(lint): listing a linked field in `searchableFields` warns that search matches only its stored ID

Clause-②: yes (widening)
Metadata-protocol: none

**A new warning, `searchable-field-by-record-id`.** A `lookup`, `master_detail`, `user` or `tree` field stores the ID of the record it points at, and search scans the stored value. An object that lists one in `searchableFields` looked as if it could be searched by the related record's name, and that search found nothing, without a message. `os validate`, `os lint` and `os build` now say so for an object, a list view and a `<ListView>` of a React page, and saving the object or the view returns it as advice in the reader's language. A column the platform adds, such as `owner_id`, is judged too.

To search by the related name, keep a copy of it in a stored text field of the same object and list that field. Nothing is refused that was accepted before, and what a search finds does not change. A run that treats warnings as failures (`--strict`) fails on such an entry until it is replaced or removed.

The fix line of `searchable-field-unsearchable` no longer tells you to add a linked field to the object's `searchableFields`, for the same reason.

`@objectstack/lint` exports `SEARCHABLE_FIELD_BY_RECORD_ID`.
