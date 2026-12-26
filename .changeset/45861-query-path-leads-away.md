---
'@objectstack/objectql': patch
'@objectstack/spec': patch
---

fix(objectql)!: a path in a query starts at a declared field and leads away from the object

**BREAKING**: a path in a filter or a sort starts at a declared field of the
object the query reads and leads away from that object. Every segment of it is
made of letters, combining marks and digits of any script, `_` and `-`, and a
qualifier (the segment before the last, in a path of up to four segments) must
be a plain ASCII name. Where the object's own table has a name that is not plain
ASCII, a path of three or four segments is not admitted. The engine refuses any
other path before the read, for every caller, and is pinned on SQLite,
PostgreSQL and MySQL: `400 INVALID_FIELD` in a filter, `400 INVALID_SORT` in a
sort. A blank name in a sort or a group is refused the same way, and a sort
given as one node is judged like a sort given as a list.

- A declared field and any path the rule admits, into a structured field or
  through a relation, are answered as before.
- An object registered with no fields is not judged.

**What to do**: name a field of the object by its declared name alone.

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or public export changes and no stored row is rewritten; what narrows is the names an in-process query may use, and the refusal itself names the clause and the field to correct -->
