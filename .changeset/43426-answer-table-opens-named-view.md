---
'@object-ui/plugin-chatbot': patch
---

fix(console): the count above an answer's live table is the number of records its list opens with

Clause-②: yes (widening)
Metadata-protocol: none

The header of an answer's live table offered "View all 4538 records", but the list it opened could hold fewer: it opened on the object's default view, and that view's own filter hid the rest. The count now appears only when the answer names the view to open, and it is the number of records you may read. Otherwise the link says "View all", without a number.

Two more changes in the same table:

- If you may not see the object at all, the header no longer stays at "Loading records…" and no longer offers a list with a count.
- When you turn a page, the table starts at its first row again. It used to stay scrolled to the bottom.

For hosts and producers: a `data-table` part, the `table` of a stored `query_records` result and the exported `ChatTable` type take one optional key, `view`: the name of the list view the header opens, with the grammar and meaning it has in the chat's list link (`/list/OBJECT?view=NAME`). Name a view that adds no filter of its own. A `view` outside that grammar refuses the whole table. A console older than this one refuses a table that carries `view`, so send it only to a console that has this change.
