---
'@objectstack/spec': patch
'@objectstack/cli': patch
'@objectstack/metadata-protocol': patch
---

fix(cli): `os migrate meta --from 18` names each own field row beside Modify All that protocol 19 narrows

Clause-②: no
Metadata-protocol: none

The upgrade text no longer says that the `viewAllFields: true` written beside View All or Modify All keeps every field read. It keeps the field reads the bits cast, except a field the set's own `readable: false` row hides beside Modify All, and it keeps no edit Modify All cast. The protocol-19 behaviour itself is unchanged.

`os migrate meta --from 18` now lists each own field row beside Modify All whose answer changes on protocol 19: the permission set, the `objects` entry, the field row, what the set's holders got on 18 (read and edit), what they get on 19 (hidden, read only, or edit only on the rows the row's `when` matches), and the choice: change the row to keep the protocol-18 answer, or accept the narrowing. Example, for a set with View All and Modify All on `contact` and its own `'contact.salary': { readable: false }` row:

```text
  1 own field row(s) beside Modify All that protocol 19 narrows — the `viewAllFields: true` written beside the bit does not keep them:
    ⚠ permission set 'hr_manager' (permissions[0]), objects entry 'contact', field row 'contact.salary'
        protocol 18: read and edit (Modify All voted over the set's own row)
        protocol 19: hidden, no read and no edit (the set's own `readable: false` row binds)
        choice: to keep the protocol-18 read and edit, change the row to `readable: true, editable: true` (...); otherwise accept the narrowing.
```

`--json` carries the same list under the new key `ownFieldRowNarrowing` (`set`, `at`, `object`, `field`, `protocol18`, `protocol19`, `choice`), present only when the list is not empty; no other key changes.

`os migrate meta --stored` names the same rows of a stored permission set under its entry in the View All Fields review list, and its `--json` entries carry them as `ownFieldRows`, present only when there is one. View All alone is never listed: a set's own row already bound beside its own View All on 18.

`@objectstack/spec` exports the predicate both commands read, `ownFieldRowsBesideModifyAll`, beside the conversion layer.
