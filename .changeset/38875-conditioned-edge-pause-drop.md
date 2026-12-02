---
'@objectstack/spec': minor
---

fix(spec)!: a flow whose node takes a branch that parks the run before another out-edge is refused at authoring

Clause-②: no (narrowing)
Metadata-protocol: narrowed

**BREAKING** for a flow author: FROM a flow registering and running in which one node takes an out-edge whose branch reaches, along any path, an `approval`, `approval_revise`, `screen` or `wait` node before another out-edge of the same traversal, TO that flow refused by the flow schema, at every door (`objectstack validate`, the metadata save, draft or active, and publish with `422 INVALID_METADATA`, and `registerFlow`), with one message naming the node, the edge whose branch parks the run, and the edges it leaves untaken. The one-line fix: make the branch that parks the last one the node takes (declare its edge after its conditioned siblings, with no unconditional sibling beside it), or chain the steps onto one branch; where only one branch should run, route them through a `decision` (exclusive by default), or delete `mode: 'inclusive'` from the `decision` that carries it; on a `decision` that already takes only the first true edge, mark the unconditional otherwise-branch `isDefault: true` and keep one `isDefault` edge per node.

Why. The engine takes a node's out-edges in a fixed order, each awaited before the next: its conditioned edges in declaration order (every one whose condition holds, except on a `decision` without `mode: 'inclusive'`, which takes only the first), then its `isDefault` edges when no condition held, then its unconditional edges together. A run parks at one place, and on resume it continues from the node that parked, never back at the node it was traversing. So when an earlier branch parks, the later edges are never taken: a node with two conditioned out-edges, both true, to two approval steps ran the first, parked, and after its decision completed the run with the second step never opened and no error anywhere. No approval request is orphaned; a branch whose condition holds is silently dropped.

What is refused, each measured on the real engine before the rule: two conditioned edges, the earlier one reaching a pausing node (the later one pausing or not), on any node but an exclusive `decision`, an inclusive `decision` included; a conditioned or `isDefault` edge reaching a pausing node beside an unconditional sibling, whichever is declared first, on any node, an exclusive `decision` included; an `isDefault` edge reaching a pausing node before a later `isDefault` edge of the same node; and, on a `decision` that declares `config.conditions`, the run matching none of them: with no edge labelled `default` every `isDefault` edge is claimed whatever its label and taken in turn, and with no claimant at all every out-edge is taken in the order above. Conditions are judged as if they may all hold, as the fan-out rule judges them, because the parse cannot tell which conditions can hold together: two conditioned edges whose conditions exclude each other are refused too, and the prescription names the `decision` that makes the choice explicit.

Still accepted: the last conditioned branch reaching a pausing node (the earlier ones have run), an exclusive `decision`'s conditioned branches, an `isDefault` edge beside conditioned ones (it runs only when none held), a `fault` edge, and an approval's `approve` / `reject` edges, judged per label. Not judged: a `subflow` or `map` whose child pauses (whether it pauses is decided by the child flow it names; it drops the later edges at run time all the same) and a pausing node type a plugin registers.

A stored flow carrying the shape no longer registers until it is rewritten. No conversion rewrites it (which shape the author meant is not recorded); the ADR-0087 semantic entry `flow-sequential-branch-durable-pause-refused` carries the rewrite to the upgrade guide.

<!-- adr-0087: registered flow-sequential-branch-durable-pause-refused -->
