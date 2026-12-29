---
'@objectstack/runtime': patch
'@objectstack/spec': patch
---

fix(runtime): `list_actions` lists an action's list and object params as what they take, and a list sent as JSON text is told what to send

Clause-②: no
Metadata-protocol: none

MCP `list_actions` listed every param type it did not name as `string`, and never read `multiple`. An AI caller that followed it sent the lines of an order as a JSON string.

- **What each param is listed as.** On an action's full row, the `type` of a param now follows the value the run accepts. `repeater`, `vector` and a `multiple` `lookup`, `user`, `select`, `radio`, `file` or `image` are listed as `array`; `address`, `location`, `composite` and `record` as `object`; `progress` and `summary` as `number`. A param bound to a field, or to another object's field through `objectOverride`, takes the field's type and `multiple`. All of these were listed as `string`.
- **`json`.** It takes a list or an object, so it is listed as `object`, and its description ends with `JSON list or object: send the value itself, not its text`.
- **What a list holds.** The description of a list of references ends with `List of record ids`, of files with `List of file ids`, of a `repeater` with `List of objects`, of a `vector` with `List of numbers`, and a `location` with `Object with lat and lng`. The param's own label and help text stay in front. The object a reference points at is not named.
- **Flow inputs** listed by `summarizeFlowInputParams` read the same types, so an input of type `json` is listed as `object` with the same words.
- **The refusal.** A param that takes a list or an object and receives another JSON type is refused as before, with the same code and status, and the message now ends with what to send: `Send a list of objects`. When the value was the JSON text of that list, it adds `the list itself, not its JSON text`.

This refuses no value that was accepted, and converts none. What an AI caller's text on a `json` param is answered with is in the changeset `46717-list-actions-names-first`.
