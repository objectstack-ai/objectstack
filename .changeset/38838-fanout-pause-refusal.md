---
'@objectstack/spec': minor
---

fix(spec)!: a flow whose node fans out to two or more branches that each reach a step that parks the run is refused at authoring

Clause-②: no (narrowing)
Metadata-protocol: narrowed

**BREAKING** for a flow author: FROM a flow in which one node's out-edges with no `condition` (not `isDefault`, not `fault`) lead two or more branches, along any path, to an `approval`, `approval_revise`, `screen` or `wait` node registering and running, TO that flow refused by the flow schema, at every door (`objectstack validate`, the metadata save, draft or active, and publish with `422 INVALID_METADATA`, and `registerFlow`), with one message naming the fan-out node and each pausing branch. The one-line fix: chain the pausing steps one after another on a single branch; where several people must approve at once, use one `approval` step with several approver groups and `behavior: 'unanimous'`; where only one branch should run, put a `decision` in front of them with its fallback edge marked `isDefault: true`.

Why. The engine runs a node's unconditional out-edges together and a run parks at one place. Two concurrent pauses both did their on-entry work and only the first was kept: a start node fanning out to two approval steps opened two `pending` requests in one run, only the first held the run's suspension, and deciding the second answered `RESUME_TARGET_LOST`, so the approver decided and the run never moved. Beside a `wait` or a `screen`, the approval's decision resumed the run from the other node. This is the limit already refused by type inside a `loop` / `parallel` / `try_catch` body, now refused on the top-level graph; the engine is not made to serialise the branches.

What is refused: two branches that each reach a pausing node, through any path, `condition`s, `decision`s and back-edges included (the parse cannot tell which conditions can hold together), and two branches merging into one pausing node, which the engine runs once per arriving branch. On an `approval` / `approval_revise` node, and on a `decision` that declares `config.conditions`, only out-edges sharing one `label` run together, so two edges labelled `approve` to two steps are refused and `approve` / `reject` edges to two steps are not. A `decision` that declares `config.conditions` but no fallback edge (none labelled `default`, none `isDefault: true`) is refused when two of its branches reach a pausing node: a run matching no condition picks the `default` branch, no edge claims it, and the engine runs every out-edge together. The fix there: mark the fallback edge `isDefault: true` (or label it `default`); marking one existing branch edge `isDefault: true` is enough. A decision one of whose conditions is the literal `true` (`expression: 'true'`) always matches, so it is exhaustive and is not refused; any other always-true expression, or conditions that together cover every record, is refused all the same, because the parse does not check coverage.

Still accepted: one pausing branch beside branches that never pause, an approval after a `parallel` region, an approval's `approve` / `reject` edges each to its own step, and the branches of a `decision` that has a fallback edge, each to its own step. Conditioned out-edges of one node run one after another, so they never pause together; a branch among them that parks before another is refused by its sibling rule, `flow-sequential-branch-durable-pause-refused`. Not judged: a `subflow` or `map` on a concurrent branch (whether it pauses is decided by the child flow it names) and a pausing node type a plugin registers.

A stored flow carrying the shape no longer registers until it is rewritten. No conversion rewrites it (which shape the author meant is not recorded); the ADR-0087 semantic entry `flow-concurrent-branch-durable-pause-refused` carries the rewrite to the upgrade guide.

<!-- adr-0087: registered flow-concurrent-branch-durable-pause-refused -->
