---
'@objectstack/runtime': patch
---

fix(runtime): in a hook, action or job body, a related record that several rows share is on every one of them

Clause-②: no
Metadata-protocol: none

Rows read with `expand` share one parent object, and what enters a body was written with each object once. So the first row carried its parent and every later row had no such key: `line.item.price` threw, and `line.item?.price` went on with nothing. The same held for an object two action parameters share, for the record and its previous state, and for what a job body reads.

An object is now dropped only when it is its own ancestor, a true cycle. An object that appears twice without a cycle is written in both places. Live host objects a value may carry (a timer handle, a socket) still never break a body, and what they link to is still written once.

A body that reads many rows sharing one large parent now receives that parent on each row, so the text it receives grows to what the rows hold. A body that worked around the missing key by reading the parent again keeps working.
