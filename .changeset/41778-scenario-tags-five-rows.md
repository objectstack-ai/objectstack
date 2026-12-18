---
"@objectstack/scenarios": patch
---

Clause-②: no
Metadata-protocol: none

The scenario scorer's closed tag table (`CAPABILITY_TAG_CHECKS`) now has a row for five tags the open cards declared but the scorer listed as having no check:

- **`automation.scheduled-flow`** passes when the build carries a scheduled flow whose start node declares a cadence the schedule trigger can read, that runs as `system` where it reads or writes records, and one of which writes an object the card names.
- **`automation.time-relative-trigger`** passes when the build carries a time-relative sweep whose descriptor parses, sweeps a date or datetime field of an object the build carries, keeps a readable cadence and its filter inside the descriptor, runs as `system` where it reads or writes records, and one of which sweeps an object the card names.
- **`records-forms.master-detail-atomic-save`** passes when every master-detail the card names saves with its master in one batch: the detail's field is a `master_detail` to that master, a field group of the master places it, and neither object withholds the batch's `bulk` create and update. On a card that names no master-detail it is `unscored`.
- **`records-forms.activity-timeline`** passes when a dated object the card names references another object it names and that object's record page lists it, with its activity stream on.
- **`ai.ask-data`** stays `unscored`, now with the reason that the Run half grades an answer instead of "no check in the closed tag table".

A build that carries none of what a row reads now fails that tag where it was listed before, so a card declaring one of the first four tags can score lower than it did.
