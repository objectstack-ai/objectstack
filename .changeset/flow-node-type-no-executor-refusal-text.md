---
"@objectstack/lint": patch
---

Clause-②: no
Metadata-protocol: none

`flow-node-type-no-executor`: the refusal message now says publishing the flow is refused (it used to say "the flow publishes", left over from when the rule was a warning, while the save answered 422 `INVALID_METADATA`). The hint names both repairs: change the node's type to one the deployment runs, or register an executor or descriptor for the type by installing or enabling the plugin that contributes it. The verdict, rule id, severity and path are unchanged.
