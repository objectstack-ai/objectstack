---
'@object-ui/app-shell': patch
---

fix(studio): a flow condition that is not CEL is flagged before it is saved

Clause-②: no
Metadata-protocol: none

A flow predicate that is not CEL, such as an edge condition with a dangling operator (`record.name ==`), is now flagged when the author leaves the box: under the condition in the edge inspector, and as an error in the flow's Problems panel. Before, the Studio check for a condition looked only for a wrong dialect, single-brace references and unbalanced brackets, so such a condition passed without a word and was refused only when Save published it, after which no message stayed at the condition.

The condition is now judged by the same CEL parse the publish refuses it with, and the message is that refusal's own sentence. When a held draft's server verdict already quotes that sentence, the edge inspector draws it once. Value slots and text templates keep the checks they had. No prop or metadata changed. Nothing to migrate.
