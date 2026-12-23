---
'@objectstack/mcp': patch
---

fix(mcp): a record read of an object name that only lacks its package prefix names the object the caller can see, instead of saying the data is not recorded

Clause-②: no
Metadata-protocol: none

An agent that asked `query_records` for `invoice`, where the object is `billing_invoice`, was refused `OBJECT_NOT_FOUND` with an `ifNotRecorded` sentence telling it to say that this data is not recorded. It then told the user that the app holds no such data.

- **`query_records`, `aggregate_records`, `get_record`, `get_record_context`.** When the caller can see an object whose name is the sent one with a package prefix, the refusal's `error.message` now names it and asks for the full name, and `notRecorded` / `ifNotRecorded` are left out. Up to five matches are named, shortest first; past that the message points at `list_objects`. The code and status are unchanged. The added sentence is written in the languages `ifNotRecorded` is (English, Simplified and Traditional Chinese, Japanese), chosen the same way.
- **What it may name.** Only names `list_objects` lists to that caller. When the only match is an object the caller may not see, the answer is the same as when there is no match.
- **What stays.** A name with no such match, and a field the object does not have, are answered with `notRecorded` / `ifNotRecorded` as before. So is a name whose lookup in the caller's listing fails.
