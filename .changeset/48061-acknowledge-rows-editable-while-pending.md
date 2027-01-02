---
'@objectstack/spec': minor
'@objectstack/lint': patch
'@objectstack/platform-objects': patch
---

feat(spec): a table whose rows stay editable during an approval can say why

Clause-②: yes (widening)
Metadata-protocol: added

An approval locks the record and its `master_detail` rows, not the rows of a `lookup` child that a field group draws in the record's body. The checks warn about such a table (`approval-detail-editable-while-pending`), and where the gap was meant there was no way to say so, so `os lint --strict` stayed red.

- **New key:** `detailEditableWhilePendingReason` on the field group, beside `relatedList`:

  ```ts
  { key: 'lines', label: 'Lines', relatedList: 'hr_expense',
    detailEditableWhilePendingReason: 'A hook on the expense refuses changes while its report waits' }
  ```

- **Effect:** the warning for that table becomes an `info` note that quotes the reason. Every other finding is unchanged, and the warning itself now names the key. The key locks nothing, and the runtime does not read it. It is served with the object's definition, so write nothing confidential in it.
- **Refused:** a blank reason, and a reason on a group without `relatedList`.
- **Where two groups name the same list,** the first draws the table, so only its reason counts.
- The key is written in source. Studio's field layout has no box for it yet.
