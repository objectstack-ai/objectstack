---
'@objectstack/skills': patch
---

docs(skills): objectstack-ui says which window `previousPeriod` compares with, and the file does not grow

Clause-②: no
Metadata-protocol: none

`rules/dashboards.md` still told an agent that `compareTo: { kind: 'previousPeriod' }` compares with the equal-length window before. It now states the rule the product follows: a window of whole calendar months (a month, a quarter, a year) is compared with as many months before it, so March is compared with all of February; any other window is compared with as many days before it. A day the earlier window does not have shows no comparison. The metric line says the trend label names the unit: "vs previous month", "vs previous quarter", "vs previous year", else "vs previous period".

The file is the size it was, 25318 bytes. The new words are paid for by shorter wording in the same section, and no rule is removed. Nothing an author can write changes.
