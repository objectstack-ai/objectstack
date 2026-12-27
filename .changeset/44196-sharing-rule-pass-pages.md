---
"@objectstack/plugin-sharing": patch
---

Clause-②: no
Metadata-protocol: none

Recomputing a whole sharing rule now works in pages of a bounded size, at start and in the background. It used to hold every record and person pair of the rule in memory, so a rule matching 17,000 records shared with 1,000 people ended with "Map maximum size exceeded" and wrote nothing. Grants the rule no longer makes are now withdrawn before missing ones are written, and a read that fails part-way leaves the pages before it settled. The recompute of a rule declared in the application, under one or many organizations, no longer reads the same grants again for every page.
