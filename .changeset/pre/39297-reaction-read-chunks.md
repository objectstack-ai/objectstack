---
'@objectstack/rest': patch
---

fix(rest): the record page reads a thread's reactions in comment-id chunks, so a long thread keeps its reactions on Oracle and SQL Server

Clause-②: no
Metadata-protocol: none

`POST /data/:object/:id/page` with `discussion: true` read the reactions of a thread with one `comment_id $in` naming every comment of the thread. Oracle refuses an IN list of more than 1,000 items and SQL Server a statement of more than 2,100 parameters, so on those databases a record with a long thread answered its comments with the `reactions` part refused.

The reactions are now read in chunks of at most 500 comment ids, one chunk after another, each paged whole as before, and merged into the one oldest-first order (`created_at`, then `id`). The deployment's row budget (`OS_DATA_QUERY_ROW_BUDGET`) counts the reaction rows of every chunk together: reactions past it are still the `QUERY_ROW_BUDGET_EXCEEDED` refusal of the `reactions` part, and the comments are still answered. A thread of up to 500 comments is read exactly as before.
