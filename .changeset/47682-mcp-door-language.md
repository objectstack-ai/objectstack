---
'@objectstack/runtime': patch
---

Clause-②: no
Metadata-protocol: none

An AI client that names no language is now answered over HTTP MCP in the language of the person or the company, before the app's default.

Claude Code and most other MCP clients send no `Accept-Language`. Their answers used to come in the language the app was built with, so in a company whose language in Setup is Chinese, `list_datasets` did not find a metric asked for by the Chinese name that the product's own screens show. The order is now: the language of the request (`Accept-Language`, then `?locale=`; `*` names none), the language the person saved for themselves, the company's language when somebody set it in Setup, the app's default.

All tools of the door read that one language: the dataset tools, `list_objects`, `describe_object`, the record tools' labels and source lines, the manual pages, and the sentences a saved draft is judged with. Two answers change for a request that names no language:

- A manual page is served in its translation for the language above. It used to be served as its author wrote it.
- With `?locale=`, the sentences of the record tools are in the same language as the labels.

An app whose company never chose a language keeps its own default. `/meta`, REST and the stdio MCP server answer as before. To have one client answered in another language, send `Accept-Language` or add `?locale=` to the server address.
