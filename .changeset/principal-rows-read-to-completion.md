---
"@objectstack/core": patch
---

fix(core): a signed-in user's memberships, positions and permission-set grants are read in full, however many they hold

Clause-②: no
Metadata-protocol: none

Every membership, position assignment and permission-set grant a user holds counts. The rows are read to the end, in id order after a first read of 200, 200 and 100. When they cannot be read to the end, the request is refused with the existing 503, because its permissions could not be determined. A user under every one of those numbers, which is the ordinary case, costs no additional read.
