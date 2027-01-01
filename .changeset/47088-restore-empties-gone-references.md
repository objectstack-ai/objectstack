---
"@objectstack/objectql": patch
"@objectstack/rest": patch
"@objectstack/client": patch
"@object-ui/core": patch
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

fix(recycle-bin): a restored record no longer names a record that is gone

Clause-②: yes (widening)
Metadata-protocol: none

A record in the recycle bin kept its links while the records they point at were deleted. Restoring it brought back an optional link to a record that no longer exists, and nothing said so.

- An optional `lookup` or `tree` field whose record is gone now comes back empty. A `lookup` with `multiple: true` loses only the records that are gone. A required lookup refuses the restore, as before.
- If the other record is in the recycle bin too, restoring it fills the link again, unless somebody changed the field since.
- The answer of a restore has a new optional key, `emptied`: a list of `{ object, id, field }`. It is present only when a field came back empty, and it leaves out a field the caller may not query. `RecycleBinRestoreReport` in `@objectstack/client` declares it.
- In the Console, the message after a restore names the fields that came back empty.
- `beforeRestore` and `afterRestore` hooks, roll-ups and the `data.record.restored` event read the record with those fields empty.

Columns the platform fills in (who created a record, who owns it, its organization) and `user` fields come back as they were. Records restored by an earlier version are not changed.

The words of Setup's Cloud Connection panel (`cloudConnection.*`) left the language packs of `@object-ui/i18n` for its lazy `settings-pages` namespace, to keep the Console's first load under its size limit. No word changes. The English pack's chunk goes from 80,606 to 80,182 gzipped bytes. A host that reads `cloudConnection.*` itself waits for that namespace first, with `useSettingsPagesNamespace()`.
