---
'@object-ui/app-shell': patch
'@object-ui/plugin-list': patch
---

feat(studio): a list view's column editor offers the fields of the related record

Clause-②: yes (widening)
Metadata-protocol: none

In Studio, **Add field** on a list view now works as **Add column** in the list does: a lookup's row opens to the fields of the record it points at, a search finds them under "Fields of related records", and one click adds one as a column (「Account › Industry」). It is saved as `{ field: 'account.industry' }`, the text the list itself saves.

- The column editor and the column's panel name such a column as the list heads it. The panel offers label, width, alignment, wrap and pin. A stored sort, summary or link setting, which `os validate` refuses on such a column, stays visible until the author takes it off.
- Only a grid offers these fields. The pickers of a board, the other list types and a report are unchanged.
- A setting added to one column of a list that stores plain names now turns the other names into column objects too. The mixed list was refused on save.

New for hosts: `@object-ui/plugin-list` exports `useRelatedFieldGroups`, with the types `RelatedFieldGroup` and `FieldListItem`, for a host that draws the fields of related records in a picker of its own.
