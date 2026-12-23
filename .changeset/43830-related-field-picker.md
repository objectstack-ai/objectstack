---
'@object-ui/plugin-list': patch
'@object-ui/plugin-grid': patch
'@object-ui/i18n': patch
---

feat(plugin-list): add a field of the related record from the list's column picker

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: follow-up owed — #44059

In a list's **View settings → Add column**, a lookup's row now opens to the fields of the record it points at, and one click adds one as a column (「Account › Industry」). A search finds these fields too, under 「Fields of related records」. The column is kept as every other added column is: in the list's unsaved changes until the reader saves the view, their own views included. Hiding it takes it off again.

- Offered are the fields the reader may read, through a lookup the reader may read. A field that is a reference itself, a field its object declares hidden, and a lookup that holds several records or points at a user are not offered.
- The related objects' definitions are read when the reader opens the picker, not with the list.
- **Color by field** no longer lists a related column: it never coloured a row.

Two cell saves on one row in quick succession, the first of them a new related record, no longer show "No access" in the related columns until the list has read the row again.

The wide toolbar (`compactToolbar: false`) keeps its short tick list and does not offer related fields.

New for hosts: `@object-ui/plugin-grid` exports `useRelatedFieldChoices`. `ListView`'s `onAddedFieldsChange` can now hand over a dotted name (`account.industry`), which the host appends to `schema.columns` like any other.
