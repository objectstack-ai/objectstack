---
'@objectstack/skills': patch
---

Clause-②: no
Metadata-protocol: none

The automation skill teaches three things an assistant could not learn from it.

- **Telling a work queue.** A `notify` step takes `queue:NAME`, the members of that queue, and `queue_of:OBJECT:ID`, the members of the queue a record sits in. The assignment-rule section says how to tell the queue of a record that waits for a claim. A scheduled flow reaches a queue only when it declares its `organization`, or when the notice is about a record.
- **Handing a waiting approval over.** The `approval_reassign` step has a section of its own: when to use it, its keys, and what it answers when there was nothing to move.
- **Who may recall.** The approval step's `recallBy` has a row in the settings table.

No file of the skill grew past its ceiling: each addition is paid by a cut in the same file.
