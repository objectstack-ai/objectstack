---
'@object-ui/plugin-detail': patch
---

fix(plugin-detail): a related tab's bulk-delete outcome stays on the list it was taken on

Clause-②: no
Metadata-protocol: none

The record page reuses one related list across its related tabs. After a bulk delete in one tab, every other tab
showed "Deleted N records" under its own object's label (for example "Deleted 31 Contract records") although nothing
was deleted there. The outcome line and an open bulk-delete confirm now belong to the list they were taken on, by its
child object, relationship and parent record: switching to another tab or record drops them, and a delete that
finishes after the switch is not shown on the new list. On the list the delete ran on, the outcome, including a
partial failure and its reasons, stays as before. The bulk-delete flow and its wording are unchanged.
