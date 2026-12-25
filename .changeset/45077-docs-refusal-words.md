---
"@objectstack/spec": patch
"@objectstack/rest": patch
"@objectstack/runtime": patch
---

fix(rest): a refused manual says why in the reader's language

Clause-②: yes (widening)
Metadata-protocol: none

- A reader refused a manual (`GET /meta/book/:name`, its `/tree`, `GET /meta/doc/:name`, and the MCP `get_metadata_item` read of one) read the reason in English whatever language the request asked for. It is now worded in that language, in English, Simplified Chinese, Japanese and Spanish, for an anonymous reader too. A request that names no language, from a caller with no language of their own, reads the English sentences unchanged. Status and code are unchanged.
- The operation message catalog of `@objectstack/spec/system` has four new keys: `docs_sign_in_required`, `docs_permission_set_required`, `docs_capability_required` and `docs_permission_set_or_capability_required`. A deployment overrides a sentence with a `translation` entry `errors.KEY`, as it does for `permission_denied`.
- The other refusals of the same reads (an app, a dashboard or a view the caller may not open) now follow `?locale=` on both transports, and the language of the request on the MCP read.
