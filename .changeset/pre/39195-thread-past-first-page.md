---
'@object-ui/app-shell': patch
---

fix(console): a comment thread past the first page of its record's discussion opens, and is not reported gone

Clause-②: no
Metadata-protocol: none

On a deployment with a data page size (`OS_DATA_DEFAULT_PAGE_SIZE` / `OS_DATA_MAX_PAGE_SIZE`), a record's discussion is now read past its first page: while the comment read answers `hasMore`, the next page is read, each the size of the first. The record page (when it reads the discussion itself) and both list comment surfaces now show the record's newest comments and every thread, not only the oldest page. A later page that fails fails the read as before; a later page refused with a `400` (the deployment's row budget) ends the paging and the pages read are shown.

On the phone list page's comments page, a thread is reported gone, and the page goes back to the cards, only when its own top-level comment, read by its id, is missing or is not a top-level comment of that record. A thread the record's discussion read could not reach stays open. A deleted thread, or a link that names a reply, still goes back to the cards.
