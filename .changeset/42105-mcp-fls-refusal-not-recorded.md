---
'@objectstack/mcp': patch
'@objectstack/spec': patch
'@objectstack/plugin-security': patch
'@objectstack/service-analytics': patch
'@objectstack/plugin-approvals': patch
'@objectstack/plugin-audit': patch
---

fix(mcp): a record read refused by field-level security no longer tells the agent the data "is not recorded", and the aggregate field refusal carries a `userMessage`

Clause-②: yes (widening)
Metadata-protocol: none

What widens: (a) `@objectstack/spec` `BUILTIN_OPERATION_MESSAGES` gains `aggregate_field_not_readable` (en / zh-CN / ja-JP / es-ES); (b) an MCP record-read refusal answered 403 may now carry the existing `withheldFields` / `withheldFieldsNote` members. Dropping `notRecorded` / `ifNotRecorded` from 403 refusals is not a narrowing: it corrects a false statement (an FLS-hidden field reported as "not recorded"), and removes no capability a caller could rely on.

Before, a member whose `salary` field is hidden by field-level security asked `aggregate_records` for `sum(salary)`, or `query_records` to filter or sort on it. The call was refused `403 PERMISSION_DENIED`, as it should be. But the refusal also carried `notRecorded` and an `ifNotRecorded` sentence telling the agent to say the data is not recorded. The data is recorded; this person may not read it.

- **`query_records`, `aggregate_records`, `get_record`, `get_record_context` (`@objectstack/mcp`).** A refusal the data door answers `403` never carries `notRecorded` / `ifNotRecorded`: a permission refusal says nothing about what is recorded. When such a refusal names a field the caller's own schema lists but may not read (a caller exempt from schema masking, such as the built-in administrator), the refusal names it in `withheldFields`, the read path's member, with a `withheldFieldsNote` that says to call it not visible, never not recorded. A field removed from the caller's schema is still named nowhere. A refusal that is not a `403` (`INVALID_FIELD`, `OBJECT_NOT_FOUND`) carries `notRecorded` as before.
- **The aggregate refusal (`@objectstack/plugin-security`, and the analytics, approvals and audit gates that answer in its words).** "Field read denied: not permitted to aggregate" now carries a `userMessage` in the caller's language, as the filter and sort refusal already did. The sentence is the new catalog key `aggregate_field_not_readable` (`@objectstack/spec`, en / zh-CN / ja-JP / es-ES), and it names no field. Code, status and `message` are unchanged.

`content/docs/ai/connect-mcp.mdx` now states the one exception to "`describe_object` lists only the fields the caller can read": a caller holding `manage_metadata`, `studio.access` or `setup.access` is served the whole definition on `describe_object` and `GET /api/v1/meta/object/:name` alike (ADR-0106 D4), while their own field permission still decides what they read.
