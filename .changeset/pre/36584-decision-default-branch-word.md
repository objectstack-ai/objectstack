---
'@objectstack/spec': patch
'@objectstack/service-automation': patch
---

refactor(automation): the flow engine reads the spec's default-branch word, and `flowDecisionEdgeBranch` documents what a run does with an edge no branch claims

Clause-②: no
Metadata-protocol: none

Who sees it: no one at run time; a developer reading `@objectstack/spec/automation`'s `flowDecisionEdgeBranch` docs.

- The engine's `DEFAULT_BRANCH_LABEL` is now the spec's `FLOW_DECISION_DEFAULT_BRANCH_LABEL`, imported, instead of a second spelling of `'default'`.
- `flowDecisionEdgeBranch` answers `undefined` for an edge a drawing leaves out; its docs now say that a run still evaluates such an edge when no out-edge claims the branch the decision computed (the engine logs a warning and evaluates every out-edge), and that the engine drops `type: 'fault'` out-edges before branch selection. No behaviour changes.
