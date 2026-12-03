// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A branch that parks the run, taken before other out-edges of the same node,
// is refused at the flow parse. A structured TODO, not a D2 conversion: whether
// the author meant every branch to run (then the pausing one goes last, or the
// steps are chained) or only one (then a `decision` chooses) is not recorded,
// and the platform does not guess.
export const entry: SemanticMigration = {
  id: 'flow-sequential-branch-durable-pause-refused',
  surface:
    'The TOP-LEVEL graph of every flow: a node with an out-edge whose branch reaches, along any path of the '
    + 'flow\'s edges, a node of a type that parks the run on every execution (`approval`, `approval_revise`, '
    + '`screen`, `wait`), when the engine would take another out-edge of the same node AFTER it in the same '
    + 'traversal. The engine takes a node\'s out-edges in a fixed order, each awaited before the next: its '
    + 'conditioned edges in declaration order — every one whose condition holds, except on a `decision` '
    + 'without `mode: \'inclusive\'`, which takes only the first — then, when no condition held, its '
    + '`isDefault` edges, then its unconditional edges together. So the shape is: two conditioned edges, the '
    + 'earlier one reaching a pausing node, out of any node but an exclusive `decision` (an inclusive '
    + '`decision` included); a conditioned edge reaching a pausing node beside an unconditional sibling, on '
    + 'any node, whichever is declared first; an `isDefault` edge reaching a pausing node beside an '
    + 'unconditional sibling, or before a later `isDefault` edge of the same node. On an `approval` / '
    + '`approval_revise` node, and on a `decision` that declares `config.conditions`, only the out-edges '
    + 'sharing ONE `label` are taken together, and they are judged per label; such a `decision`, on a run '
    + 'matching none of its conditions, picks `default`: with no edge labelled `default` it claims EVERY '
    + '`isDefault` edge whatever its label and takes them in turn, and with no claimant at all it takes every '
    + 'out-edge in the order above, so both sets are judged too (unless a condition is the literal `true`). '
    + '⛔ `subflow` and `map` are not in the population: whether they pause is decided by the '
    + 'child flow they name, a different record.',
  replacement:
    'Where every branch should run, make the branch that parks the LAST one the node takes — declare its '
    + 'edge after its conditioned siblings, with no unconditional sibling beside it — or chain the steps onto '
    + 'one branch (`x1 → sync_step → a_review`), so the work after the pause runs on resume. Where only one '
    + 'branch should run, route them through a `decision` (exclusive by default: only the first edge whose '
    + 'condition holds is taken), or delete `mode: \'inclusive\'` from the `decision` that carries it; on a '
    + '`decision` that already takes only the first, mark the unconditional otherwise-branch `isDefault: true` '
    + 'and keep one `isDefault` edge per node. Two '
    + 'branches that each park the run cannot both be taken from one node in any order: chain them.',
  reason:
    'A run parks at ONE place, and a resumed run continues from the node that parked — it never goes back '
    + 'to the node it was traversing. Measured on the real engine with the real approval service: a node '
    + 'with two conditioned out-edges, both true, to two approval steps registered and ran; the first step '
    + 'opened its request and parked the run, the second never opened, and after the first step\'s decision '
    + 'the run completed with the second branch never run and no error anywhere. The same held with a '
    + 'synchronous second branch, with the pause two hops down the first branch, on an inclusive `decision`, '
    + 'and for an unconditional sibling of a conditioned or `isDefault` branch that parked. No approval '
    + 'request is orphaned; a branch whose condition holds is silently dropped. The sibling of the '
    + '`flow-concurrent-branch-durable-pause-refused` entry (two pauses on concurrent branches), by the same '
    + 'ruling: a durable pause where the run cannot continue as written is refused at authoring; the engine '
    + 'is deliberately not changed to come back for the remaining edges. Judged on ANY path down a branch, '
    + 'and conditions as if they may all hold: the parse cannot tell which conditions can hold together, so '
    + 'two conditioned edges whose conditions exclude each other are refused too. ⛔ NOT losslessly '
    + 'convertible: the rewrite is a graph rewrite whose intended shape no artifact records, so this is a D3 '
    + 'structured TODO naming the node, the pausing branch and the edges it leaves untaken. Not reached by '
    + 'this parse, and met at run time only: a `subflow` / `map` whose child pauses, and a pausing node type '
    + 'contributed by a plugin.',
  acceptanceCriteria:
    'No node of the stack\'s flows takes an out-edge whose branch reaches an `approval`, `approval_revise`, '
    + '`screen` or `wait` node before another out-edge of the same traversal. `FlowSchema.parse` (and '
    + 'therefore `defineFlow`, `registerFlow`, `os validate` and a Studio save or publish) accepts every flow; '
    + 'a flow still carrying the shape is refused with one message per node traversal, anchored at the edge '
    + 'whose branch parks the run (`Node \\`x1\\` takes edge \\`c1\\` (\\`x1\\` → \\`a_review\\`) before '
    + '\\`c2\\` (\\`x1\\` → \\`b_review\\`), and that edge\'s branch reaches \\`a_review\\` (\\`approval\\`), a node '
    + 'that parks the run. …`). A flow already published or stored that carries the shape still LOADS (an '
    + 'installed package, a stored row, a published version a marketplace install reads): it is armed and runs, '
    + 'with a finding naming this entry, the node and the edge on the loading door and on the engine\'s '
    + 'registration status, and the run-time guard fails a run that parks in that branch while a later edge '
    + 'would still be taken; only its next save or publish is refused until it is rewritten. '
    + 'Behaviour to re-check after the rewrite, because it changes on purpose: the branch that used to be '
    + 'dropped now runs (before the pause, or after it on resume), or a `decision` now takes exactly one '
    + 'branch.',
  relevantWhen: { kind: 'stack-declares', keys: ['flows'] },
};
