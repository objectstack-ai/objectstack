---
'@object-ui/plugin-chatbot': patch
---

fix(chatbot): a saved question's new result reads as a table, not as JSON

Clause-②: no
Metadata-protocol: none

Running a saved question again drew the answer of the data tool as raw JSON, machine names and all. A summary is now a table in the "Saved questions" panel: one row per group, one column per grouping and per aggregation, with the labels the server sends and amounts in the display language's number format. "How this was computed" is under it. A saved list of records keeps the earlier rendering.
