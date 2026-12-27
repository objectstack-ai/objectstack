---
"@objectstack/metadata-protocol": patch
"@objectstack/rest": patch
---

`GET /api/v1/meta/diagnostics` answers faster, most of all where the database is a network hop away. The full sweep read the stored rows of each metadata type in turn, about 140 statements one after another; it now reads them all at once and lists each type from that. The same read serves a sweep scoped to a package that is not installed, which used to read every type before it refused. Answers, counts and refusals are unchanged. The route's time is now counted in the `meta` member of `Server-Timing`, as the other metadata reads are.

Clause-②: no
Metadata-protocol: none
