---
'@object-ui/app-shell': patch
---

fix(console): a skill created before the type list loads saves with an empty tool list

Clause-②: no
Metadata-protocol: none

The metadata admin's skill create form now starts its save body with an empty `tools` list, the same starting point the platform's skill create seed uses.

Before, the console's own create defaults for a skill carried no `tools`, while the create form lists the row and the skill schema requires the array. A save made before the server's type list supplied its seed omitted `tools` and was refused with "tools: expected array, received undefined". Once the seed is served the body already carried `tools: []`, so most saves were unaffected.

The create-form conformance check now registers the console's default resource settings itself, so its skill and tool cases run on every shard instead of only when an earlier test file had registered them.
