---
'@objectstack/skills': patch
---

fix(skills): objectstack-formula's date trap shows the refused date-against-number ordering

Clause-②: no
Metadata-protocol: none

Trap 5 of `objectstack-formula` named a date ordered against a number among the expressions the build refuses, with the two arithmetic shapes spelled out beside it and none for the ordering. It now shows that shape too (`date > 5`), next to the rewrites it already gave: `daysBetween(today(), record.due)` for a span in days, `daysFromNow(n)` for a date to order against. The sentence is paid for in the same paragraph, so the skill is no longer than it was.

Nothing an author can write changes.
