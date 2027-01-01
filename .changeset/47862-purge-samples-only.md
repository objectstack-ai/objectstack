---
'@objectstack/cloud-connection': patch
'@objectstack/metadata-protocol': patch
'@objectstack/platform-objects': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(packages): purging an app's sample data leaves the records people entered

Clause-②: yes (widening)
Metadata-protocol: none

- "Purge sample data" no longer deletes a record somebody entered under the name of a sample record, after the sample was deleted or before an upgrade shipped a sample of that name. The count before the purge leaves such records out, and the app no longer reads as having sample data because of them. A sample record somebody only edited is still deleted.
- Sample data loaded by an earlier version is judged by the audit log. A record nothing shows to be a sample stays, and the count, the purge's answer and the Console say how many there are. Delete those by hand if they are samples.
- The answers of `GET …/install-local/:manifestId/sample-data` and `POST …/purge-sample-data` carry `kept.unclear`, the number of those records, when there are any. `kept.count` includes it.
- `sys_seed_landed_key` has a new field, `record_id`: the record a load of seed data created. The column is added when the server starts, or with `os migrate`.
- `@objectstack/metadata-protocol` exports `SEED_LANDED_KEY_OBJECT`, `seedLandedKey` and `isSeedRecordAsCreated`.
- `@object-ui/i18n`: the `marketplace` language pack has a new key, `marketplace.detail.purgeUnclear`.
