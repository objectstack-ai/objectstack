---
'@objectstack/cloud-connection': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(cloud-connection): purging sample data no longer deletes records people added under a sample record

Clause-②: yes (widening)
Metadata-protocol: none

**What earlier versions did.** "Purge sample data" on an app installed from the marketplace deleted every sample record, and the database then deleted whatever hung off it: a line item somebody had added to a sample order went with the order. The confirm said such records would not be touched, and the result did not mention them. This happened wherever the added record points at the sample record by a `master_detail` relation or by one with `deleteBehavior: 'cascade'`. This version does not bring back records that were deleted this way. They are in the recycle bin entry of the sample record they went with: restoring that entry brings them back, until the bin's retention (30 days by default) removes it. After that, or on a version without the recycle bin, take them from a backup.

**What it does now.** A purge never deletes a record the package's seed did not create. A sample record stays when deleting it would delete an added record, when an added record requires it, or when another sample record that stays requires it. The rest is deleted as before. An optional link from an added record to a deleted sample record is emptied, and the confirm now says so. Comments and attachments on a sample record do not keep it: they are not deleted, but the record they were shown on is gone.

**What you see.** The confirm says how many records the purge will delete and how many stay, and the result says it again. The count is now the number the purge really deletes; it used to include sample records whose delete was then refused. The question an install asks about sample records an earlier install left behind does the same: its delete button names the number that will be deleted, a line says how many stay, and when all of them would stay no delete is offered.

**For callers of the two addresses.** `POST …/purge-sample-data` and `GET …/sample-data` answer an added member `kept: { count, holdingRecords, needed }` when records stay, and none when nothing does. `withSampleData` in the purge answer and in the install list stays `true` while records stay, so the purge can be run again once the added records are gone. An install sent with `earlierSampleData: 'ask'` answers the same `kept` in `seeded.earlierSampleData`, and `count` there is the number a purge would delete, no longer every sample record found; the two together are the records found.

The same action on a hosted environment, run by the control plane, still deletes records added under a sample record. Its confirm now says that.
