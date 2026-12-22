---
'@object-ui/react': patch
---

fix(react): the dev-build advisory for an unanswered `data.*` read states what the constant does per key

Clause-②: no
Metadata-protocol: none

In the development build, a visibility predicate that reads `data.*` the bound `data` does not answer prints an advisory. It said that a constant `false` hides the node on every row, for every key. On `hidden` that is the opposite of what happens: `hidden` is not negated, so a constant `false` keeps the node shown on every row. The advisory now states the outcome per key: on `visibleWhen` or `visible` a constant `false` hides the node; on `hidden` a constant `false` shows it and a constant `true` hides it. No verdict changes, and production builds print nothing, as before.
