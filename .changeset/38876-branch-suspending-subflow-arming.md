---
'@objectstack/spec': minor
'@objectstack/service-automation': minor
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(automation)!: a triggered flow whose fan-out or earlier branch reaches a subflow or map whose child can suspend is not armed

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — no page under `skills/**` teaches the fan-out or sequential pause shapes or the region decline this sits beside (git grep `suspending_subflow_in_region`, `fans out`: 0 hits); `content/docs/automation/flows.mdx` names the new cause

**BREAKING** for a flow author: FROM a trigger-declaring flow arming when, on its top-level graph or that of any flow its top-level calls reach (at any depth), a `subflow` or `map` node whose child flow can suspend (the child reaches an `approval`, `approval_revise`, `screen` or `wait` from its start, or calls a flow that does) sits beside another pausing branch of one fan-out, or on a conditioned or `isDefault` branch the engine takes before another out-edge of the same node, TO that flow registered and saved but NOT armed: `GET /api/v1/automation/_status` reads `bound: false` with the new `unboundCause` `suspending_subflow_on_branch` and a reason naming the branching node, the call, the child and where it suspends, and the engine logs one `warn`. The one-line fix: chain the call and the other pausing step onto one branch, or make the call's branch the last one its node takes, or republish the child without a node that suspends; the flow arms the moment the shape is gone.

Why. A run parks at one place and resumes from it, never back at the node that branched, so such a run loses a branch. The engine already fails it at run time by name, but only after the child's request opened, which is then left pending. The engine holds the child flow, so the arming gate now asks the flow parse's own fan-out and sequential readings with a call whose child can suspend counted as a pausing node, and declines the flow before any run opens a request. The flow parse is unchanged: it still cannot see a call's child (another record), so the flow still registers.

`@objectstack/spec`: `FLOW_UNBOUND_CAUSES` gains `suspending_subflow_on_branch` (a closed vocabulary: a consumer that switches over it exhaustively gains a case). `concurrentPauseRefusals` and `sequentialPauseRefusals` are now exported from `@objectstack/spec/automation`, and take a list of node types (what the flow parse hands) or a predicate over a node (`FlowPauseReading`); each refusal also carries `shape`, `nodeId`, `branches` and, for the sequential reading, `untaken`. The parse's verdicts and messages do not move.

`@objectstack/service-automation`: the arming gate's new branch half sits after the region half (a call inside a region body keeps `suspending_subflow_in_region`) and is asked again whenever a flow its calls reach is registered, as the other halves are, so an armed flow is un-armed when a child it calls is registered or republished with a step that suspends. For a `decision` that declares conditions but no fallback edge, the reason names the fix that keeps the routing: mark one branch edge `isDefault: true`. The reading goes down the call chain (maintainer ruling 7360068553): a reusable child flow that holds the shape, with no trigger of its own, declines the triggered flow that calls it, and the reason names the child and the calls that lead to it. Measured before: such a parent armed, and a concurrent shape in the child answered `paused` and then failed the parent even with a `fault` edge on its call node. The region half stays one level deep (its failure is synchronous and routable). Met only by the run-time branch refusal: a run started without a trigger (this is the arming gate); the shape held in a flow reached only through calls inside region bodies (the branch reading follows top-level calls, and a region-body call whose child can suspend is itself declined at arming by the region half); and a pausing node type a plugin registers.

`@object-ui/app-shell`, `@object-ui/i18n`: the flow run note has a plain-words line for the new unbound cause `suspending_subflow_on_branch` (English and Chinese): a subflow that calls a flow that can pause sits on a branch beside another pausing step, or before other branches of the same step, so the flow does not start until those steps are chained onto one branch or that branch is taken last.

No conversion rewrites the shape (which rewrite the author meant is not recorded); the ADR-0087 semantic entry `flow-branch-suspending-subflow-not-armed` carries it to the upgrade guide.

<!-- adr-0087: registered flow-branch-suspending-subflow-not-armed -->
