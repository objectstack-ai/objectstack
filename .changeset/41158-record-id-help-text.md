---
'@objectstack/platform-objects': patch
---

fix(platform-objects): the help text under a task's or a note's Related To field names the record, not a field the form no longer draws

Clause-②: no
Metadata-protocol: none

The record form draws a task's or a note's primary record as one control that shows the record and folds its object half in, so there is no "Related Object" box on the form any more. The help text of `record_id` on `sys_task` and `sys_note` still read "Id of the record this task is about, in the object named by Related Object.", pointing the reader at a field they cannot see. It now reads "The record this task is about. It can be a record of any object." (and the same for a note). The English catalog is regenerated from the source. The `object_name` half keeps its own description, which still says the two halves are set together or not at all. Nothing an author can write changes.
