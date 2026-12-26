---
'@object-ui/app-shell': patch
---

fix(record page): a record that was rejected and then cancelled no longer reads "Rejected" beside its name

Clause-②: no
Metadata-protocol: none

The record header's approval tag ("Rejected" or "Returned for revision") names how the latest approval request ended. It stayed after the record had ended another way, so a cancelled invoice read as both cancelled and rejected.

The tag now goes once the record is closed, by its object's `closedStates`, on a value other than that outcome. A record that is closed because it was rejected keeps the tag, and so does one whose object declares no closed state. The Approvals tab still lists every request.
