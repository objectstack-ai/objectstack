---
'@object-ui/app-shell': patch
---

feat(console): on an object list drawn as a grid, a record with an open comment thread shows a dot after its name

Clause-②: no
Metadata-protocol: none

On an object's list view drawn as a grid, a record with at least one open comment thread (a top-level thread that is not resolved) shows a small dot after its name. The dot is a marker only: clicking it does nothing. Its accessible name and tooltip say how many threads are open, with the same text as a board card's comment count.

- One grouped count read per page of rows (`POST /data/sys_comment/query`), never one per row. It is asked again when the page changes, when the list re-reads, and when a comment is posted, edited, deleted, resolved or reopened.
- An object with `enable.feeds: false` reads nothing and shows no dot. A board reads nothing for the dot, and its cards keep their comment count (`kanban.cardFooter.comments`).
- A member who may not read comments sees no dot and no error.
- On the managed environment's Users list, the dot is drawn beside the "Not authorized" marker, and both show when both apply.

Nothing to migrate.
