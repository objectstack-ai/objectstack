---
"@objectstack/objectql": patch
---

fix(objectql): two updates by condition over the same lines no longer lock each other out

When two people changed the same lines of a document by a condition at the same moment, PostgreSQL sometimes stopped one of the two, and that person was told to send the save again. An update by condition of lines that a roll-up reads first takes the lines it will change, in one order. Where it found none, it still sent the update, which could then meet a line that had just come to match, and take the lines in another order.

- An update or delete by condition that finds no line under the lock now sends nothing more and answers 0. A line that comes to match right then is left as it is, as if it had come after the save.
- An update by condition of more than 500 lines that the database stops for a deadlock is sent again, three tries at most. Hooks run once. This holds where the engine opened the transaction itself. Inside your own transaction the answer is still `409 LOCK_CONFLICT`, as it is after the third try.

Clause-②: no
Metadata-protocol: none
