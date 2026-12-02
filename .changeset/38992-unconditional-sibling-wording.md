---
'@objectstack/lint': patch
'@objectstack/skills': patch
---

fix(lint): the `flow-decision-unconditional-branch` advice and the automation skill say when an unconditional out-edge beside guarded ones runs

Clause-②: no
Metadata-protocol: none

Words only: the rule's id, verdict (a warning) and trigger are unchanged.

Both texts said an out-edge with no `condition` runs "in parallel" with the guarded branch beside it. The engine takes a node's out-edges in a fixed order, each one finished before the next: its conditioned edges in the order they are declared (a `decision` takes only the first whose condition holds, unless it declares `mode: 'inclusive'`), then its `isDefault` edge when no condition held, then its unconditional edges, and only those run together. So an unconditional sibling runs after the guarded branch, on every pass; and when the guarded branch parks the run (an `approval`, a `screen`, a `wait`), the run resumes from the step it parked at and the unconditional edge is never taken, a shape the flow schema refuses at save (`flow-sequential-branch-durable-pause-refused`).

- `flow-decision-unconditional-branch`, the message for a decision with guarded and unconditional out-edges: "traversed on EVERY pass, in parallel with whichever guarded branch matched" becomes "traversed on EVERY pass, after whichever guarded branch matched has run", followed by one sentence on the branch that parks the run. The hint is unchanged, and so is the message for a decision that gates no out-edge at all (there every out-edge is unconditional, and they do run together).
- `skills/objectstack-automation/references/state-machines-and-approvals.md`, the approvals example: "the engine evaluates each out-edge's `condition` and follows every match — and an out-edge with NO condition ALWAYS runs (all such edges execute in PARALLEL)" becomes "a `decision` takes the FIRST out-edge whose `condition` holds. One with none runs AFTER it, every pass, or never if that branch parks the run (refused at save)". The old sentence was also wrong about "every match": a `decision` is exclusive unless it declares `mode: 'inclusive'`. The file's size is unchanged (23708 bytes before and after).
- The plain-language text of `flow-decision-unconditional-branch` for that same shape, in all eleven locales it is written in (en, zh-Hans, zh-Hant, es, ar, fr, pt-BR, ru, de, ja, ko): "runs every time, alongside whichever path matched" becomes "runs every time, after whichever path matched", and each locale's "together with" or "at the same time as" wording becomes its "after".
- `flow-multiple-default-edges`, message and docblock: several `isDefault` edges were said to be "traversed together … a parallel fan-out". The engine takes them one after another in declaration order, and the message now says so. The rule's id, verdict (a warning), trigger and hint are unchanged.
- `skills/objectstack-automation/evals/flows-triggers-approvals.json`, the expected answer of the onboarding-wizard case: "an unguarded out-edge always runs, in parallel" becomes "an unguarded out-edge is no otherwise-branch: it runs after the guarded one, or never once that one parks at its `screen`, a shape the flow schema refuses".
