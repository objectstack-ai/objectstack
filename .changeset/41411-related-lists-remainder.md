---
'@objectstack/spec': minor
'@objectstack/objectql': minor
'@objectstack/lint': patch
'@object-ui/app-shell': minor
'@object-ui/plugin-detail': minor
'@object-ui/i18n': minor
---

feat(spec): `relatedLists` accepts the bare entry `'*'`, "the remaining lists here, in default order", so naming one list no longer takes over the record page's tab list

Clause-②: yes (widening)
Metadata-protocol: added

An object's `relatedLists` may now hold `'*'` once. Every related list the page would show with no `relatedLists` that no other entry names is drawn at `'*'`, in registration order, as it is drawn with the key absent: a group-placed table keeps its tab, and a list another package brings and does not place lands there. A built-in tab no entry names keeps its absent-key place (attachments still only where the object enables files). A record pointer list still shows only where an entry names it, and `relatedList: false` on the FK still hides a list.

- `['*']` draws the page an absent `relatedLists` draws, except that a list another package places with its extension's `place` entry is placed (placement applies only to a declared `relatedLists`): right before `'*'` when it has no anchor or a missing one, with the entry's `label` / `columns`.
- `[{ list: 'opportunity', label: 'Deals' }, '*']` titles one list and puts it first without hiding the others, also a list a child adds later.

`'*'` is written only bare, only in an object's own `relatedLists`, at most once. A second `'*'`, `{ list: '*' }`, `'*'` as a field group's `relatedList`, as an extension's `place` anchor, or in the paired `.custom` package's `relatedLists` is refused, naming its location.

Readers: the record page's derivation and tab row, the server folds (an extension's unanchored list placement goes right before `'*'`; the `.custom` arrangement carries the owner's `'*'`), Studio's object settings (a 「Remaining lists」 row) and record-tabs editor (keeps `'*'` unless the draft hides a tab), whose hint strings now name the default order as registration order.
