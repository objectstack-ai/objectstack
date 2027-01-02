---
"@objectstack/cloud-connection": minor
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

feat(cloud-connection): an administrator can purge an app's sample data on a hosted environment

Clause-②: yes (widening)
Metadata-protocol: none

- **The page.** The page of an installed app in a hosted environment offers *Purge sample data* in its ⋯ menu, when the environment answers how many sample records a purge would delete. The confirm gives the number, and says how many stay and why. A sample record that somebody changed stays. An environment that runs an older version shows no menu, and so does a person who may not purge.
- **The doors.** `GET /api/v1/cloud-connection/installed/:manifestId/sample-data` counts, and `POST …/purge-sample-data` deletes, for one app. They admit who the install door beside them admits, and where the environment separates its organizations they act in the caller's active one.
- **For a host.** The work is done by the service `sample-data-cleanup` of the environment, through two new methods. `SampleDataCleanup` and `SAMPLE_DATA_CLEANUP_SERVICE` are exported for the host that registers it. A host without them answers `404`.
- **A partly failed purge**, on a server of your own too, now says how many sample records are left because they could not be deleted. It read as a complete one before.
