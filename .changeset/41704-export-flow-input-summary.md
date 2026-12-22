---
'@objectstack/runtime': patch
---

feat(runtime): export `summarizeFlowInputParams`, the reader MCP `list_actions` uses for a flow action's inputs

Clause-②: yes (widening)
Metadata-protocol: none

`@objectstack/runtime` now exports `summarizeFlowInputParams(flow)` and its row type `FlowInputParamSummary`. A host that offers a flow action as a tool of its own can list the same inputs MCP `list_actions` publishes, instead of keeping a copy of the reading that can drift from it. Each row is one `isInput` variable of the flow: its `name`, its JSON `type`, and `required`, plus `description` and `enum` when the screen field that collects it has a label or options. The rows are ready for a tool schema. They are not action param declarations, so do not resolve them as such. What `list_actions` answers does not change.
