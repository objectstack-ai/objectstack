---
'@objectstack/mcp': patch
---

perf(mcp): the JSON of tool answers and resources carries no indentation

Clause-②: no
Metadata-protocol: none

An MCP client reads every character of an answer out of its own context and AI plan, and about 40% of a long one was white space. `list_datasets` on an app with 35 datasets goes from 42,829 to 26,137 characters, `query_records` with 20 rows from 9,725 to 7,064. The same JSON comes back: the values, the keys and their order do not change, on HTTP and on stdio, in answers, refusals, the facts block of `read_file` and the `objectstack://` resources. A client that parses the JSON reads what it read before.
