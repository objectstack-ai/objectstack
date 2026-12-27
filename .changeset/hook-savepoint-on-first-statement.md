---
"@objectstack/objectql": patch
"@objectstack/driver-sql": patch
---

A hook that writes nothing no longer slows a write that runs in its hooks' transaction (#46095).

Clause-②: no
Metadata-protocol: none

In a transaction opened for a hook with `requireTransaction`, every hook of the write runs in a savepoint. That savepoint is now opened when the hook sends its first statement, and not at all when it sends none. A list of 200 records with five hooks that write nothing took up to 16 times as long as without the option, and now takes about 1.2 to 1.3 times as long. A hook that does write has the savepoint before its first statement, with the same guarantees as before, and still costs two statements per record.
