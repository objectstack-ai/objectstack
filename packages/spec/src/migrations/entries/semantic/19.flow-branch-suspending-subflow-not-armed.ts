// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A trigger-declaring flow whose fan-out or earlier branch reaches a `subflow`
// / `map` whose child flow can suspend is registered but no longer armed. A
// structured TODO, not a D2 conversion: whether the author meant every branch
// to run (then the call goes last, or the steps are chained) or only one (then
// a `decision` chooses) is not recorded, and the platform does not guess.
export const entry: SemanticMigration = {
  id: 'flow-branch-suspending-subflow-not-armed',
  surface:
    'Every flow that declares a trigger (a record-change, schedule or other triggered start), judged by the '
    + 'automation engine when the trigger activates it and again whenever a flow its calls reach is '
    + 'registered, over its own top-level graph AND the top-level graph of every flow its top-level `subflow` '
    + '/ `map` calls reach, at any depth: a `subflow` or `map` node whose child flow (the flow its '
    + '`config.flowName` names, as registered) can suspend the run — the child reaches an `approval`, '
    + '`approval_revise`, `screen` or `wait` node from its start, or a top-level call of its own whose child '
    + 'can, transitively — sitting on a branch of the two shapes the flow parse already refuses for those '
    + 'four node types: (1) two or more of a node\'s unconditional out-edges (run together) each reach a node '
    + 'that parks the run, that call among them; (2) a conditioned or `isDefault` out-edge reaches that call '
    + 'while the engine would take another out-edge of the same node after it in the same traversal. The '
    + 'same traversal as `flow-concurrent-branch-durable-pause-refused` and '
    + '`flow-sequential-branch-durable-pause-refused`, with the call counted as a node that parks the run. A '
    + 'called flow need not declare a trigger of its own: the shape in it declines the trigger-declaring flow '
    + 'that calls it. A call inside a region body is the region decline\'s (`suspending_subflow_in_region`, '
    + 'one level deep), not this one.',
  replacement:
    'Where every branch should run, chain the call and the other pausing step one after another on a single '
    + 'branch, or make the call\'s branch the LAST one its node takes (declare its edge after its conditioned '
    + 'siblings, with no unconditional sibling beside it), so the work after the pause runs on resume. Where '
    + 'only one branch should run, route them through a `decision` (exclusive by default) whose fallback edge '
    + 'is marked `isDefault: true`. Or republish the child without a node that suspends. The flow arms the '
    + 'moment the shape is gone; nothing else is needed. For a `decision` that declares `config.conditions` but '
    + 'no fallback edge, the fix that keeps the routing is to mark one of its branch edges `isDefault: true` (or '
    + 'label it `default`), so a run that matches no condition takes exactly one branch.',
  reason:
    'A run parks at ONE place, and a resumed run continues from the node that parked, never back at the node '
    + 'whose out-edges led there. The engine already fails such a run at run time, by name (the branch '
    + 'refusal), but only after it has opened the child\'s request, which is then left pending. Since the '
    + 'engine holds the child flow, the arming gate now asks the parse\'s own two readings (fan-out and '
    + 'sequential) with a call whose child can suspend counted as a pausing node, and declines to arm the '
    + 'flow, by the maintainer\'s ruling: one traversal model, no engine copy. The flow parse still '
    + 'accepts the flow, because whether the call suspends is a fact of another record (ruling D), so it '
    + 'still registers and saves; only its trigger is not armed. A flow that armed before and has this shape '
    + 'stops arming: this is a narrowing. ⛔ NOT losslessly convertible: the rewrite is a graph rewrite whose '
    + 'intended shape no artifact records, so this is a D3 structured TODO. Reached by this gate: a flow is '
    + 're-judged whenever a flow its calls reach is registered, so an armed flow is un-armed when a child it '
    + 'calls is registered, or republished, with a node that suspends. Not reached by it, and met at run time '
    + 'only, where the engine fails the run by name: a run started without a trigger (this is the arming '
    + 'gate); the shape held in a flow reached only through calls inside region bodies (this reading follows '
    + 'top-level calls; a region-body call whose child can suspend is itself declined at arming, by the region '
    + 'decline, one level deep); and a pausing node type contributed by a plugin, invisible to both. The gate reads the whole call chain because, measured, '
    + 'a calling flow whose child holds the concurrent shape answers `paused` and is failed afterwards even '
    + 'with a `fault` edge on its call node (not routable, and lost unsaid if the engine restarts in that '
    + 'window), while the sequential shape fails it at once or routes through that `fault` edge as a success.',
  acceptanceCriteria:
    'No trigger-declaring flow of the stack, and no flow its top-level calls reach at any depth, has a '
    + 'top-level `subflow` / `map` node whose child can suspend on a fan-out beside another branch that reaches a pausing node, or on a conditioned / `isDefault` branch '
    + 'that the engine takes before another out-edge of the same node. `GET /api/v1/automation/_status` (and '
    + 'the engine\'s trigger binding audit) shows every such flow `bound: true`; a flow still carrying the '
    + 'shape reads `enabled: true, bound: false, unboundCause: \'suspending_subflow_on_branch\'`, with a '
    + '`reason` naming the branching node, the call node, the child and where it suspends (and, when the '
    + 'shape is in a called flow, that flow and the calls that lead to it), and the engine '
    + 'logs one `warn` (`Flow \'…\' is registered but NOT armed on trigger \'…\' — …`). Behaviour to re-check '
    + 'after the rewrite, because it changes on purpose: the branch that used to be dropped now runs (before '
    + 'the pause, or after it on resume), or a `decision` now takes exactly one branch.',
};
