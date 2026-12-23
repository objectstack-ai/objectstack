---
"@objectstack/core": patch
---

fix(core): a signed-in user's memberships, positions and permission-set grants are read in full, however many they hold

Clause-②: no
Metadata-protocol: none

The first read of each is bounded: 200 memberships, 200 position assignments, 100 permission-set grants. A user at or over a bound was answered from that first page alone. The rest is now read as well, in id order. When it cannot be read, the request is refused as "permissions unavailable" rather than answered from part of the list. A user under every bound, which is the ordinary case, costs no additional read.
