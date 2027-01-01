---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(studio): "becomes … is false" in a flow's start condition takes an emptied box, and a refused condition says so once

Clause-②: no
Metadata-protocol: none

- In the start condition of a flow that runs on an update, "becomes … is false" on a yes/no field now means "was yes, is no longer yes": `done != true && (previous == null || previous.done == true)`. It compared with the literal `false` before. A box that goes from yes to empty now starts the flow. A box that goes from empty to no no longer does. Where the flow also runs when a record is created, a record created with the box empty now starts it too. A stored condition keeps its text and its answer until somebody edits that row. "Becomes … is true" is unchanged.
- A start condition written as an expression no longer shows its refusal twice. The expression editor says it, beside the spot.
- The advice for a condition on an optional read is reworded in German, where a sentence could be read as "cannot give a value", and in Chinese, where both repairs began with the same words.
