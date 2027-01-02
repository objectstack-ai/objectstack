---
"@object-ui/core": patch
"@object-ui/fields": patch
---

fix(fields): a lookup lists its candidates in the order of the referenced object's default list view

Clause-②: yes (widening)
Metadata-protocol: none

- The dropdown of a lookup, its browse-all table and the people picker asked for no order, so the candidates came in the order of their ids. They now come in the `sort` of the referenced object's default list view, as a related list of the same object does. Without a `sort` there, nothing changes.
- A column the person clicks still decides the order of the browse-all table. A field the reader may not read, one with a `maskingRule` and one the server cannot sort by are left out.
- The view comes from the metadata the Console already holds. For an object outside the app in use it is read when the picker opens; the candidates do not wait for it, and rows already shown are not reordered: that order counts from the next opening.
- `@object-ui/core` exports `defaultListOrder(objectDef, listed?)`. `useRecordQuery` takes an optional `defaultSort`.
