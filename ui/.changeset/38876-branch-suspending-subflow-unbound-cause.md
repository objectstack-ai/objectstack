---
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

Clause-②: no
Metadata-protocol: none

The flow run note has a plain-words line for the engine's new unbound cause `suspending_subflow_on_branch`: a subflow that calls a flow that can pause sits on a branch beside another pausing step, or before other branches of the same step, so the flow does not start until those steps are chained onto one branch or that branch is taken last (English and Chinese).
