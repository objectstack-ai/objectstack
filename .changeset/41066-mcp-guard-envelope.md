---
'@objectstack/mcp': patch
---

fix(mcp): the record and file tools' object-name refusals carry an ADR-0112 code and status

Clause-②: no
Metadata-protocol: none

Who sees it: an MCP client or agent that calls a record tool (`describe_object`, `query_records`, `get_record`, `get_record_context`, `aggregate_records`, `validate_expression`, `create_record`, `update_record`, `delete_record`, `delete_records`) or a file tool (`read_file`, `create_upload_link`) on a `sys_*` object it may not reach, or with an empty `objectName`.

- **Before:** the tool error carried the sentence alone (`Object "sys_user" is a system object and is not exposed via MCP`, `objectName is required`), so a client had to match English prose to tell these refusals from any other failure.
- **Now:** both answer in the envelope every other coded tool error uses, `{ "error": { "code", "message", "status" } }`: a system object the call may not reach is `403 PERMISSION_DENIED`, the code the same refusal already carried where `query_records`' `expand`, `get_record`'s `related` and `get_record_context` reach such an object; a missing `objectName` is `400 MISSING_REQUIRED_FIELD`. The `message` is the same sentence as before. Which objects are refused is unchanged.

A client that read the tool error's text as the bare sentence now reads it as JSON; the sentence is its `error.message`.
