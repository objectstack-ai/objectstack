---
"@objectstack/lint": patch
---

perf(lint): publishing the objects of a large package takes less than half the time

Clause-②: no
Metadata-protocol: none

A publish judges every draft against the whole stack of the server. In a package of 100 objects and 100 list views, publishing 20 objects took 14 seconds and now takes 6; the first `os push` of that package took 193 seconds and now takes 102. The findings are the same.

- The publish gate judges the stack with the draft in it first. A rule that finds nothing there is no longer asked about the stack without the draft and about the stored one.
- The rule about an action that names a field a permission set hides hands the mask the hidden field alone, and asks key by key only about an action the mask withholds.
