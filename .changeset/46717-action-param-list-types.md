---
'@objectstack/runtime': patch
'@objectstack/mcp': patch
'@objectstack/spec': patch
---

fix(runtime): `list_actions` lists an action's list and object params as what they take, and a list sent as JSON text is told what to send

Clause-②: no
Metadata-protocol: none

MCP `list_actions` listed every param type it did not name as `string`, and never read `multiple`. An AI caller that followed it sent the lines of an order as a JSON string.

- **What each param is listed as.** On an action's full row, the `type` of a declared param now follows the value its field type takes when the action runs. `repeater`, `vector` and a `multiple` `lookup`, `user`, `select`, `radio`, `file` or `image` are listed as `array`; `address`, `location`, `composite` and `record` as `object`; `progress` and `summary` as `number`. All of these were listed as `string`. A param bound to a field takes the field's type and `multiple`.
- **`objectOverride`.** When the action's own object has a field of the same name as the other object's, the run checks the value against the own object's field. The row's `type`, `enum` and `required` now come from that field too; they came from the other object's field. The label and the help text still come from the other object's field. Where there is no such own field, or the caller may not read it, the whole row describes the other object's field, as before.
- **`json`.** It takes any JSON value, usually a list or an object, so it is listed as `object`, and its description ends with `JSON list or object: send the value itself, not its text`.
- **What a list holds.** The description of a list of references ends with `List of record ids`, of files with `List of file ids`, of a `repeater` with `List of objects`, of a `vector` with `List of numbers`, and a `location` with `Object with lat and lng`. The param's own label and help text stay in front. The object a reference points at is not named.
- **Flow inputs** listed by `summarizeFlowInputParams` read the same types, so an input of type `json` is listed as `object` with the same words.
- **The refusal.** When the run refuses a declared param because it takes a list or an object and got another JSON type, the code and the status are as before, and the message now ends with what to send, for example `Send a list of objects`. When the value was the JSON text of that list, it adds `the list itself, not its JSON text`.
- **`@objectstack/mcp`.** Only the description of `McpActionParamSummary.type` changes: it said that `'object'` is only ever a flow input.

This refuses no value that was accepted, and converts none. What an AI caller's text on a `json` param is answered with is in the changeset `46717-list-actions-names-first`.
