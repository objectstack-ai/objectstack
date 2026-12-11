---
'@object-ui/app-shell': patch
---

refactor(studio): the flow simulator reads the spec's default-branch word

Clause-②: no
Metadata-protocol: none

The Studio flow simulator spelled the branch a decision reports when no condition matched as its own `'default'`. It now reads the spec's `FLOW_DECISION_DEFAULT_BRANCH_LABEL`, the same constant the automation engine reads, so the simulator and a real run cannot spell that branch differently. The value is unchanged, and so is every simulated run.
