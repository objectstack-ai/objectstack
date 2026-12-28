---
'@objectstack/plugin-sharing': patch
'@objectstack/plugin-audit': patch
---

perf(plugin-sharing): the first start after an app is switched on or off no longer runs its sharing rules before it serves

Clause-②: no
Metadata-protocol: none

A sharing rule an app declares that holds no grant yet, as every rule of an app just installed or switched on, now has its pass run in the background once the server listens. Until the pass reaches a record, the people the rule shares it with do not see it; nobody sees more than they should. A rule that already holds grants is still checked before the server listens. Switching an app off removes the bookkeeping rows of its rules in one step, and those rows (`sys_sharing_rule_backfill`) are no longer written to the audit trail or the activity feed.
