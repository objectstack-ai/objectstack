---
'@objectstack/spec': patch
---

docs(spec): an action's `preflight.fields` says how a field without `format` is drawn

Clause-②: no
Metadata-protocol: none

A `preflight` field that omits `format` draws as `json`, so a string shows in JSON quotes. The description of `preflight.fields` and the actions page now say so, and name `format: 'text'` for plain text. No schema and no drawing changed.
