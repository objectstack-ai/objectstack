---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing): a sharing rule changed to a business unit ends with the unit's grants only, and the reverse

Clause-②: no
Metadata-protocol: none

A pass of a sharing rule that reads the rule again and finds it shares with a business unit starts over with the rule as stored. The pass that follows a write of a rule is sent again, three times in all, when the database refuses it for a deadlock, a serialization failure or a row another transaction had just written. After a wait for a lock that timed out it is not sent again.
