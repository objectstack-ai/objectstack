---
'@objectstack/spec': minor
'@objectstack/core': patch
'@objectstack/service-analytics': patch
'@objectstack/mcp': patch
---

fix(spec,core,service-analytics,mcp): a choice field filtered by a value that is none of its options says so on the answer

Clause-②: yes
Metadata-protocol: added
Skills-docs: follow-up #45538

An AI assistant that filtered a choice field by an option's label (`"Closed Won"`) instead of its stored value (`closed_won`) got a normal-looking answer: a count of 0, or with `$ne` a count of every record. `query_dataset`, `query_records`, `aggregate_records` and the preview of `delete_records` now add two members to such an answer:

- `notAnOption`: one entry per field, with each value that is none of the field's options and, where the value names exactly one option, its `storedValue`. Where a value names none, the entry also lists the field's `options`, at most 20, with `truncated: true` when there are more.
- `ifNotAnOption`: one sentence on what to do, in the caller's language (English, Simplified and Traditional Chinese, Japanese).

It is a note, not a refusal. The filter runs as sent and the figures do not change, because stored records may still hold a value the field no longer offers. Both members are absent when every value is an option, and a field the caller may not read is never named. A condition nested on a related record is not read. The confirmed `delete_records` call carries no note, only its preview does.

`@objectstack/spec` exports `NotAnOptionSchema` and the type `NotAnOption`, and `@objectstack/core` exports the shared reading (`filterValuesNotAnOption`, `notAnOptionMembers`). These are members of an answer: there is no new key to write in an app's metadata, and nothing to change on upgrade.
