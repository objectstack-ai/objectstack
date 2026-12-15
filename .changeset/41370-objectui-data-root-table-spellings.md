---
'@objectstack/skills': patch
---

fix(skills): the objectui data-root table states a node gate's outcome per spelling

Clause-②: no
Metadata-protocol: none

In `guides/schema-expressions.md` of the `objectui` skill, the table for a gate reading `data.status == 'draft'` had one predicate column, and its caption said the values were measured on the built evaluator and wrote the predicate without its `${…}` wrapper. The `false` in its first two rows (a `data` that is present and holds no `status`) is what the `${…}` template answers. The same source as a bare string is CEL, which faults on that read, so the node is not rendered under `visible` or under `hidden`. The table now has one column per spelling, the caption says the outcomes were measured on a rendered node, and the text under it says what each outcome does: `false` hides a `visible` node and shows a `hidden` one, and a fault leaves the node unrendered under either key, with a console warning that says `visible` WITHHELD it or `hidden` REMOVED it.

An agent that read the old table expected a bare-string `hidden` gate over such a `data` to show its node. The guide is no longer than it was. Nothing an author can write changes, and the renderer is unchanged.
