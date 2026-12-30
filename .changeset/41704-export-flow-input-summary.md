---
'@objectstack/runtime': patch
---

feat(runtime): export `summarizeFlowInputParams`, the reader MCP `list_actions` uses for a flow action's inputs

Clause-②: yes (widening)
Metadata-protocol: none

`@objectstack/runtime` now exports `summarizeFlowInputParams(flow)` and its row type `FlowInputParamSummary`. A host that offers a flow action as a tool of its own can read the flow's inputs as MCP `list_actions` does, instead of keeping a copy of the reading that can drift from it. `list_actions` reads the flow only when the action declares no `params` of its own; declared params win. The function sees the flow alone, so a host checks the action's `params` first to list the same inputs.

Each row is one `isInput` variable of the flow: `name`, `type` and `required`, plus `description` when the screen field that collects it has a label or `type` leaves something unsaid of the value (a `location`, a `repeater`, a `vector` and a `json` input, and one that is a record id), and `enum` when that field has string option values.

- `type` is `string`, `number`, `boolean`, `array` or `object`. A `list` variable that no screen field collects reads `array`, and an `object` or `json` one reads `object`. A variable that declares an `objectName` takes a record id, so it reads `string` (`number` for a `number` variable).
- `enum` holds the string option values only. Number and boolean values are left out, so the list can be partial or absent.
- A row is not an action param declaration, so do not resolve it as one.

The export itself changes nothing `list_actions` answers.
