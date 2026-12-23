---
'@objectstack/skills': patch
---

docs(skills): the seeds reference of objectstack-data says what an `update` patch dataset may set beside another dataset of the same key

Clause-②: no
Metadata-protocol: none

`references/seeds.md` of `objectstack-data` taught the `update` mode as "patching existing config" and said nothing of a patch over a column another dataset also writes, so the first place an agent met the rule was the load's refusal. Under the mode table it now says: an `update` patch may set columns the seeding dataset leaves unset, or run over the rows of an `ignore` dataset; a column an `upsert` or another `update` dataset also sets on that key is set in one of them only, or (unless it is a `secret` or `password` column) to one value in both, else the load refuses the later record where it compares the two values (`seed-record-key-repeated`).

The sentence is paid for in the same file by removing text another place still carries: the second telling inside two mode-table cells, "(each field of a list)", the two key-choice rows the quick start and the relationship example already show, the lead-in to the `new Date()` warning, and the partial function list that `objectstack-formula` holds in full. The file is one line shorter and no larger in tokens.

The seed guide (`content/docs/data-modeling/seed-data.mdx`) gains the same rule at the `update` row of the mode table and in the patch advice. Nothing an author can write changes.
