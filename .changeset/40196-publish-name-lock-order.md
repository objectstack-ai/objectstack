---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): two overlapping package publishes that share names queue instead of one failing with a database deadlock

Clause-②: yes (widening)
Metadata-protocol: none

Who sees it: anyone on PostgreSQL who publishes two packages (or one package twice) at the same moment, when both batches contain drafts of the same two or more names.

- **Before:** each publish locked a name only as it promoted that draft, in the order the store listed the drafts. Two publishes reaching their shared names in opposite orders waited on each other, PostgreSQL aborted one with `40P01` (deadlock detected), and that publish failed with nothing promoted.
- **After:** a package publish locks every name of its batch before its first promotion, in one fixed order shared by every publish. The second publish waits for the first to commit and then lands.
