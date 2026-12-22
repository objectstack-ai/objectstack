---
'@object-ui/plugin-chatbot': patch
'@object-ui/app-shell': patch
---

fix(console): an answer's live table is still there when you reload the conversation

Clause-②: no
Metadata-protocol: none

An answer that lists records can carry a live table under its text. After a reload, or when you opened the conversation from the history, the text still pointed at "the table below" and there was no table. It now comes back under the same answer, in this browser or another one. Its rows are read again when you open the conversation, with your own permissions: if you may no longer read the records, the table says so and shows none.

If the assistant read the same records twice for one answer, for example sorted another way, you see one table, the last one.
