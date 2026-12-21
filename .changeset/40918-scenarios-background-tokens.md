---
'@objectstack/scenarios': patch
---

feat(scenarios): the `background` table reads tokens and credits from the run rows

Clause-②: no
Metadata-protocol: none

A `background` round now fills its Tokens column, and a new Credits column, from the agent run rows' own `promptTokens`, `completionTokens`, `totalTokens` and `creditsUsed`, which the producer stamps when a run ends. Each card sums them over its ended runs (a failed run spent its tokens too) and shows the mean tokens per run. When only some ended runs carry a count, the cell says how many did ("1 of 2 runs"). A card none of whose ended runs carries a count still reads "not measured": an absent count is never read as 0 and never estimated. The record keeps the counts per case run and in the card totals.
