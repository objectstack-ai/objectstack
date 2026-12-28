---
"@objectstack/plugin-sharing": patch
---

fix(plugin-sharing): a sharing rule's recompute that the server did not live to finish is finished after the next start

Clause-②: no
Metadata-protocol: none

A bulk write that changes more than 1,000 records removes every sharing-rule grant on the object and writes them back in the background. If the server stopped in between, the grants of a rule declared in the application did not come back at the next start: people stayed without access until each record was saved again. The next start now gives them back. The same holds for a person who joined a business unit or an ownership queue just before the server stopped. Access was only ever missing, never too wide.

- A whole recompute of a rule now keeps its place in a new object, `sys_sharing_rule_pass`, after each group of records it settles. After a stop or a crash the next start goes on from that record instead of the first one, and takes the rules with an unfinished recompute first. The part that removes access always checks every grant.
- A change that could make the records before that place wrong drops it: another bulk write, a changed or switched-off rule, new recipients. A rule whose condition names a day always starts at the first record.
- A stored rule that went on this way is recomputed once more in full, in the background after the start.
- Since the recompute works page by page, a stored rule whose grants are all in place takes about twice as long to recompute as before. It uses a quarter of the memory or less. Every start recomputes each stored rule, so a deployment with large stored rules starts that much later.
- `sys_sharing_rule_pass` is engine state: one row per rule, no organization column, not exposed through the API. Schema sync creates it, and no migration step is needed.
