// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// Two durable pauses on concurrent branches of one fan-out are refused at the
// flow parse. A structured TODO, not a D2 conversion: whether the author meant
// the steps in sequence, one step with several approver groups, or one branch
// of a choice is not recorded, and the platform does not guess.
export const entry: SemanticMigration = {
  id: 'flow-concurrent-branch-durable-pause-refused',
  surface:
    'The TOP-LEVEL graph of every flow: a node whose out-edges with no `condition` (and not `isDefault`, '
    + 'not `type: \'fault\'`) lead two or more branches, along any path of the flow\'s edges, to a node of '
    + 'a type that parks the run on every execution (`approval`, `approval_revise`, `screen`, `wait`). '
    + 'The engine runs those out-edges together. On an `approval` / `approval_revise` node, and on a '
    + '`decision` that declares `config.conditions`, only the out-edges sharing ONE `label` run together, '
    + 'so `approve` / `reject` edges to two steps are not the shape — unless the `decision` declares no fallback '
    + 'edge (none labelled `default`, none `isDefault: true`): a run matching no condition picks `default`, no edge '
    + 'claims it, and every out-edge runs together, so its branches are judged as one group — unless one of its '
    + 'conditions is the literal `true` (`expression: \'true\'`), which always matches and makes the decision '
    + 'exhaustive; any other always-true expression is not read as one. Two branches merging into one pausing '
    + 'node are the shape (the merged node runs once per arriving branch). ⛔ `subflow` and `map` are not '
    + 'in the population: whether they pause is decided by the child flow they name, a different record.',
  replacement:
    'Chain the pausing steps one after another on a single branch (`start → a_review → approve → '
    + 'b_review`); where several people must approve at once, use ONE `approval` step with several approver '
    + 'groups and `behavior: \'unanimous\'`; where only one of the branches should run, put a `decision` in '
    + 'front of them with its fallback edge marked `isDefault: true` (or labelled `default`), so exactly one is '
    + 'taken even when no condition matches; a `decision` refused for having no fallback edge needs only one of '
    + 'its existing branch edges marked `isDefault: true` (or a literal `true` catch-all condition). A `parallel` '
    + 'region is not a replacement: a region body may '
    + 'not hold a pausing node at all.',
  reason:
    'A run parks at ONE place. The engine runs a node\'s unconditional out-edges under `Promise.all`; when '
    + 'two concurrent branches each reach a pausing node, both do their on-entry work and both ask to '
    + 'suspend, and only the first suspension is kept. Measured on the real engine with the real approval '
    + 'service: a start node fanning out to two approval steps registered and ran, ONE run then held two '
    + '`pending` requests, only the first held the run\'s suspension, and deciding the second answered '
    + '`RESUME_TARGET_LOST` — the approver decides and the run never moves. Beside a `wait` or a `screen` '
    + 'the run parked at the other node, and the approval\'s decision resumed it from THERE. The same limit '
    + 'was ruled 禁 for a structured region body (a durable pause where the run cannot park), refused there '
    + 'by type at authoring; this is that limit\'s authoring-time enforcement on the top-level graph. The '
    + 'engine is deliberately not made to serialise the branches, which would make a parallel shape pause. '
    + 'Judged on ANY path down a branch, conditions included: the parse cannot tell which conditions can '
    + 'hold together, and two branches each reaching an approval through a condition broke exactly the same '
    + 'way when both held. ⛔ NOT losslessly convertible: the rewrite is a graph rewrite whose intended shape '
    + 'no artifact records, so this is a D3 structured TODO naming the fan-out node and each branch. Not '
    + 'reached by this parse, and met at run time only: a `subflow` / `map` on a concurrent branch whose '
    + 'child pauses, and a pausing node type contributed by a plugin.',
  acceptanceCriteria:
    'No node of the stack\'s flows fans out over unconditional edges to two or more branches that each reach '
    + 'an `approval`, `approval_revise`, `screen` or `wait` node. `FlowSchema.parse` (and therefore '
    + '`defineFlow`, `registerFlow`, `os validate` and a Studio save or publish) accepts every flow; a flow '
    + 'still carrying the shape is refused with one message naming the fan-out node and each pausing branch '
    + '(`Node \\`start\\` fans out to concurrent branches that each reach a node that parks the run — edge '
    + '\\`f1\\` (\\`start\\` → \\`a_review\\`) reaches \\`a_review\\` (\\`approval\\`); …`), anchored at the '
    + 'edge that opens the second pausing branch. A flow already published or stored that carries the shape '
    + 'still LOADS (an installed package, a stored row, a published version a marketplace install reads): it '
    + 'is armed and runs, with a finding naming this entry, the node and the edge on the loading door and on '
    + 'the engine\'s registration status, and the run-time guard fails a run whose second branch parks after '
    + 'the first; only its next save or publish is refused until it is rewritten. Behaviour to re-check after the rewrite, because it changes on purpose: chained steps '
    + 'now open their requests one after the other, and a single `unanimous` step opens one request for all '
    + 'approver groups.',
  relevantWhen: { kind: 'stack-declares', keys: ['flows'] },
};
