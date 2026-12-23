---
'@objectstack/spec': patch
---

Clause-②: no
Metadata-protocol: none

`OBJECT_QUERY_SOURCE_TOOL_NAMES` no longer lists `get_record`, and the `ObjectQuerySourceSchema` reference no longer promises a `source` block on every successful call.

The block comes with a result that states a figure or a filtered read. A read of one record by its id (`get_record`, or a list read whose whole filter is `id = X`) carries none from the Ask data tools. The roster is now `query_records`, `query_data`, `aggregate_data` and `visualize_data`.

The schema's shape is the same: a `get_record` block from an older producer still parses, and readers already treat `source` as optional.

If your code used the constant as "every Ask data tool that reads records", add the name yourself: `[...OBJECT_QUERY_SOURCE_TOOL_NAMES, 'get_record']`. In TypeScript, `(typeof OBJECT_QUERY_SOURCE_TOOL_NAMES)[number]` no longer includes `'get_record'`; write `| 'get_record'` where you still need it.
