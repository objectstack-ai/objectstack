---
'@objectstack/skills': patch
---

docs(skills): `objectstack-ui` says how a list shows a button on each row

Clause-②: no
Metadata-protocol: none

Text only. Nothing an author can write changes, and no check is added.

- `rules/actions.md` says that an object's list page draws no row action on its rows: ticking one row offers them. For a button on each row, such as Approve in a work queue, the view sets `selection: { type: 'none' }` and the action sets `variant: 'primary'`; an action without it gets no button. Rows of that list cannot be ticked, so it has no bulk action. A list on a react page, a grid on a page and a related list draw row actions without a tick.
- The same file no longer carries the tip that a `newTab` checkbox param is user input and not tab behaviour. The size limit of the file is unchanged.
