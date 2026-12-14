---
'@objectstack/service-analytics': patch
---

fix(analytics): a `where` path whose second relationship hop names no field answers `400 INVALID_FIELD`, not a `403` naming an internal alias

Clause-②: no
Metadata-protocol: none

A relationship path in a query whose hop past the first names no field, such as `{"where": {"account.a.b": "z"}}` on an invoice cube, is now refused `400 INVALID_FIELD`, naming the object the hop leaves and the hop (`a` on the account object), as a one-hop miss (`account.nope`) already was. On a dataset door, a path the dataset does not declare in its `include` keeps that refusal, also `400 INVALID_FIELD`. Before, the read check judged the name the path resolver made up for the object past the unknown hop (`account__a`) and answered `403 PERMISSION_DENIED`, "reading "account__a" is not permitted", which sent the author to an admin for a grant that would not help. Nothing reaches the database in either case. A related object the caller may not read still answers its `403` first.
