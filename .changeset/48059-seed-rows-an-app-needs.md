---
'@objectstack/cloud-connection': minor
'@objectstack/lint': minor
'@objectstack/metadata-protocol': minor
'@objectstack/spec': minor
'@objectstack/runtime': patch
'@objectstack/cli': patch
'@objectstack/verify': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(packages): an app can say which of its seed rows are no sample data

Clause-②: yes (widening)
Metadata-protocol: added

- New optional key `sample: false` on a seed dataset: the app needs these rows on every installation, such as a settings record. A dataset without the key is sample data, as before.
- A package marks as needed only data of its own objects. `os validate`, `os build` and `os lint` refuse the key on a dataset of any other object (`seed-needed-object-not-own`), and the install answers `422 VALIDATION_ERROR`. Leave the key away there.
- The marketplace's install preview names what comes without asking: how many records the app needs, and for which objects, also when the sample data is left out. The dialog for a cloud environment does so for an unmanaged copy only.
- "Purge sample data" leaves the rows of such a dataset, and the sample-data counts leave them out. An upgrade after a purge loads the missing ones, and an install without sample data loads them too: an unmanaged copy, an install that holds its samples because an earlier one left some, and an app restored into an empty database.
- An organization that purged before its app declared the key gets the rows back with the next version, with the values of the seed. A row a person had deleted before that purge comes back once as well.
- A server started with `OS_SKIP_SEED_DATA=1` loads these rows, and leaves out every other dataset. The banner then says `sample data not loaded`.
- `os validate`, `os build` and `os lint` warn when such a row links to a sample row (`seed-needed-row-names-sample`). After a purge, and on a load without the sample data, an optional link stays empty and is no error.
- An earlier server refuses the key: it installs the package and loads none of its seed data, or does not start on the app's artifact. Set `engines.platform` to the first version that has the key. Servers enforce that range from 19.2.0 on, so name the needed release in your release notes for an older one.
- In the install answer, `seeded.objects` marks these rows with `sample: false`, and an unmanaged copy's answer carries `objects` when it has any.
