---
'@objectstack/objectql': patch
'@objectstack/plugin-webhooks': patch
---

fix(objectql): a flow that starts on a change starts once when two updates of one record overlap

Clause-②: no
Metadata-protocol: none

An update by id read the record before it held it, and handed that reading to its `afterUpdate` hooks as `previous`. Of two updates at the same moment the later one then saw the change of the earlier one as its own: a flow with the start condition `record.status == "submitted" && previous.status != "submitted"` started a second time, for an update that changed no status, and created its records twice.

`previous` in `afterUpdate`, and in the start condition of a record-change flow, is now the record as the update replaced it. An update by id of an object that has an `afterUpdate` hook or such a flow reads the record once more for this, under a row lock where the database has them, in a short transaction that ends with the write. An update that nothing listens to reads as often as before. Where the database cannot lock the row, the record is read right before the write, which leaves a short moment.

Validation rules now judge such an update on the record read again too. So a rule on a change of status can refuse the later of two overlapping saves that was stored before. An app need not change for this, but it can meet that refusal.

A hook registered in code that took `ctx.previous` in `afterUpdate` for the row its own `beforeUpdate` handler had seen now gets the row the update replaced: keep what the first handler judged instead. The check of who may save a webhook does this now, and a person's update of several webhooks by a condition is asked about each webhook once more after the write.
