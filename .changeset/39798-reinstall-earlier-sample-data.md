---
'@objectstack/metadata-protocol': patch
'@objectstack/cloud-connection': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix: reinstalling a marketplace app over the sample rows an earlier install left no longer fails them, and a restart no longer seeds a restored app

Clause-②: yes (widening)
Metadata-protocol: none

- **Seed loader.** Under `upsert` or `ignore`, a record whose insert is refused as a unique violation on a single column other than the dataset's `externalId` (a product seeded again in another language, its `sku` unique) is now matched to the row that holds that value, when that row was not written by the same dataset: it is counted as `skipped`, the row is left as it is, and this load's references to the record resolve to that row. A refusal that names no single column (a composite key, an index name), two records of one dataset that share a unique value (an authoring error), and an `update` dataset are unchanged.
- **Install (`POST /api/v1/marketplace/install-local`).** A managed install accepts `earlierSampleData: 'ask' | 'keep'`. Absent, or `keep`, loads the package's sample data beside any rows an earlier install left, as before. With `ask`, a first install that finds such rows holds its sample load and answers `seeded: { mode: 'skipped', reason: 'earlier-sample-data', earlierSampleData: { count, locales } }`, so the installer can keep them and load (the reseed door), clear them (the purge door) and load, or have no sample data. Any other value, or the key beside `installMode: 'unmanaged'`, answers `400 INVALID_REQUEST` before anything is written.
- **Restart.** A package the install ledger restores into a database that holds none of its rows (`os dev --fresh`, a deleted database) is restored without its sample data; it is no longer seeded at boot. The listing answers `sampleDataNotLoaded: { reason }` for such an install while the caller's scope holds none of its rows (the same holds for an install that held its load), and the reseed door loads the sample data in the organization's language and clears it.
- **Console (marketplace package page).** A first managed install sends `earlierSampleData: 'ask'`. When rows from an earlier install are found, a dialog names their count and languages and offers: keep them and load the new sample data, delete them and load (the button names the count it deletes), or no sample data. A restored install whose sample data was not loaded shows "Sample data not loaded" with a one-click load in the organization's language. The strings are in the `marketplace` namespace of every locale pack.
