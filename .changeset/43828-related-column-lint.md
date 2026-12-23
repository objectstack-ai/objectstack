---
'@objectstack/lint': minor
---

feat(lint): a list column may show a field of the related record, written `<lookup>.<field>`

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: follow-up owed — skills/objectstack-ui/rules/list-views.md

`columns: ['name', { field: 'account.industry' }]` on a deal list now passes `os validate` / `build` and the publish gate. Before, `list-view-field-dotted` refused every dotted column. The console asks for the lookup, selected and expanded, and never sends the dotted name; the data API still refuses a dotted `select`.

**Declare the platform version.** An app package that uses this form must require this release, `engines: { protocol: '^19.1.0' }`: on an older 19.x console such a list does not open. The check at install compares major versions only, so a 19.0 platform still installs the package. Upgrade the platform before the package.

The head is a `lookup` or `master_detail` that holds one record, and the tail is a declared field of the object it points at. Still refused under the same id, each naming the column and the way out:

- a head that holds several records, points at a user, or is no such reference (a scalar, a `tree`, a structured JSON value);
- two hops (`account.region.name`), a tail the related object does not declare, and a tail that is itself a reference;
- `sortable: true`, a `summary` or `link: true` on a related column.

A related object that another package declares is not known to the check, so its field names are not judged.

Two new warnings, same id, for a dotted name in a place that cannot use one: `sort`, where the server answers `400 INVALID_SORT` on every load of the list, and `rowColor.field`, where no row is coloured. Name a field of the list's own object. No list that was accepted is refused.

A related column's cell shows a dash until the console draws it, which is the next step of this feature.
