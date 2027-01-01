---
'@objectstack/lint': patch
---

fix(lint): a child list that is read-only for everybody no longer needs `bulk`

Clause-②: no
Metadata-protocol: none

`relationship/inline-edit-needs-bulk` warned about a child list placed by a field group (`fieldGroups[].relatedList`) even where nobody can ever save it, so `os lint --strict` failed on an object that leaves `bulk` out on purpose.

- **No longer warned:** the parent's `uiReadonlyWhen` is the literal `true`, New is closed on the parent (`userActions: { create: false }`, or a `managedBy` that closes it), and no field has a `uiReadonlyWhen` of its own that can open it.
- **Still warned:** every other list. `uiReadonlyWhen` does not lock New, so a parent that is locked on Edit but still offers New saves its lines there, and the save is refused without `bulk`. The warning now says so and names both remedies: add `bulk`, or close New.
