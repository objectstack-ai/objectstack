---
'@objectstack/cloud-connection': patch
'@objectstack/metadata-protocol': patch
'@objectstack/platform-objects': patch
'@objectstack/spec': patch
---

fix(packages): an upgrade no longer brings purged sample data back

Clause-②: yes (widening)
Metadata-protocol: none

- After "Purge sample data", installing a higher version of the app, or the same one again, loads none of its seed rows: no new ones, and none for another language. This holds for the organization that purged, and for that app only. "Load again" loads the samples of the organization's language, as before, and from then on upgrades add new ones again.
- This covers every seed row of the app that is sample data, as the purge itself does. A dataset is sample data unless it declares `sample: false`, the key for rows that every installation needs, such as a settings record.
- A purge from before this version is known only without an organization wall, and only if the app was not upgraded, reinstalled or uninstalled since. Otherwise the next upgrade loads what it adds once. Purge again to remove it for good.
- A sample that is loaded again from this version on is still known as a sample after the audit log no longer has its entry.
- If the purge cannot be recorded, it deletes nothing and answers `500 MARKETPLACE_STORAGE_FAILED`.
- The answers of `GET …/install-local/:manifestId/sample-data` and `POST …/purge-sample-data` carry `kept.auditLogUnread: true` when records are unclear and the audit log could not be read, or there is none.
