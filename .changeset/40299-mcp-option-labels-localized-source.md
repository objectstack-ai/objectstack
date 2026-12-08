---
'@objectstack/mcp': patch
'@objectstack/runtime': patch
---

fix(mcp): `query_records` and `aggregate_records` name option values, fields and the object in the caller's language

Clause-②: yes (widening)
Metadata-protocol: none

Before this change, an MCP caller whose language is not English got stored option values (`customer`, `prospect`) with no label, and a `source.line` that mixed languages, for example `来源：Companies（smoke_company）；按Type分组`. That line uses the object's and field's authored English labels inside a Chinese sentence.

- **Option labels beside the value.** Each `aggregate_records` group keyed by an option field (`select`, `radio`, `multiselect`) carries a new member `<key>__label`. It holds the option's label in the caller's language, and `<key>` is the group column (the key's alias when the call gives one). Each `query_records` record carries `<field>__label` beside every option field's value. A multi-option value gets the list of its labels. The stored value stays where it was, so filters still match on it. A value that no option declares carries no label. A member the row already has is never overwritten. A key whose `<key>__label` is itself a field of the object gets no label. Date-bucketed keys get no label. This is the spelling `aggregate_records` already uses for a lookup group's record name. A `query_records` record therefore has these `__label` members beyond the keys the same record has at the HTTP data door (`GET /data/OBJECT`), so code that compares the two key sets should leave out keys ending in `__label`.
- **The source line in the caller's language.** `source.line` names the object (plural label, with its API name in parentheses as before) and each field by the labels the caller reads in the console. An English caller's line is unchanged.
- **One translation path.** Both labels come from the object as the caller is served it, translated by the `/meta` object door's own translation. That is the same translation `describe_object` and the console read. `McpDataBridge` gains an optional member `localizedObjectDefinitionOf(name)`, served by the HTTP bridge (`@objectstack/runtime`) and the stdio bridge. A bridge without it, or a read that fails, labels from `servedObjectDefinitionOf` as before. A failed label read never fails the answer. Option order, fixed currencies and every other fact the tools read are still read off the untranslated served definition.

The `aggregate_records` and `query_records` descriptions now tell a model to name an option value by its `__label`.
