---
"@objectstack/driver-sql": patch
---

`explain` with `lockRows`, on a page whose first sort key is a date-time field, now shows the plan of the statement `find` runs: the whole read in the plain order `lockRows` asks for, still without the row lock. It showed the windowed statement of an unlocked read before.
