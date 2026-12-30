---
'@objectstack/runtime': patch
'@objectstack/mcp': patch
---

fix(runtime): `list_actions` lists a flow's list input as an array and its object input as an object

Clause-②: yes (widening)
Metadata-protocol: none

A flow action that declares no `params` lists its flow's inputs over MCP. An input of type `list` or `object` that no screen field collects was listed as `string`. The run takes the value as it is sent, so an AI caller that followed the list sent text, and a flow that loops over the list or reads a key of the object failed with `FLOW_FAILED`.

- Such a `list` input is now listed as `array` and an `object` input as `object`, unless it declares an `objectName`: then it takes a record id, and the changeset `46717-list-actions-names-first` says how it is listed. What the list or the object holds is not described, because a flow variable does not declare it.
- An input that a screen field with a type collects is listed by that field's type, as before. An action's own declared `params` are listed by the value they take; the changeset `46717-action-param-list-types` says how.
- The `type` of `FlowInputParamSummary` (`@objectstack/runtime`) and `McpActionParamSummary` (`@objectstack/mcp`) can now be `'object'`. Code that switches over every value of it needs a case for that word.
