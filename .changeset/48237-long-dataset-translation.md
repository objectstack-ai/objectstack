---
'@objectstack/spec': patch
'@objectstack/service-analytics': patch
'@objectstack/runtime': patch
'@objectstack/mcp': patch
---

Clause-②: no
Metadata-protocol: none

A dataset keeps answering in every language when one translated member description is too long. A translation of a dimension's or measure's `description` over 500 characters made the whole dataset "not found" for an assistant that asks in that language, and refused the dashboard tiles on it. The next language of the fallback chain is shown now, else the description as written.

When only the translation of a dataset is refused, the server's warning names the language and no longer says that every caller is refused.
