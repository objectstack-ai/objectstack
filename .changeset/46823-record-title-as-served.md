---
'@objectstack/core': patch
'@objectstack/plugin-approvals': patch
---

feat(core): one rule for the title a notice names a record by

Clause-②: yes (widening)
Metadata-protocol: none

- `@objectstack/core` exports `recordTitleAsServed`: the title of one record as a given reader may see it. A field the reader may not read, or is served masked, is never the title.
- The approval notices and the approval inbox read the rule from there. What they show does not change.
