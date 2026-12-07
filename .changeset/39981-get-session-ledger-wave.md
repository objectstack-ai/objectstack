---
'@objectstack/core': patch
---

perf(core): a signed-in request resolves its grants one store round sooner

Clause-②: no
Metadata-protocol: none

Who sees it: every authenticated request, and `GET /get-session` most of all, on a deployment whose store is a network hop away.

- **Before:** resolving a user's grants read the activation ledger (which positions and permission sets are switched off) in a round of its own, after the membership, position and grant reads, because it was keyed by the names those reads return. A warm `get-session` paid four serial store rounds.
- **Now:** the ledger's position and permission rows are read in the same round as the membership, position and grant reads, and judged for the same names in process. A warm `get-session` pays three. Measured on the real auth manager over the in-memory engine with 50 ms added to every store call: about 260 ms before, about 210 ms after.
- What a request resolves is unchanged: the same positions, permission sets, platform-administrator standing and switched-off verdicts. A ledger read that fails still fails the same requests it failed before.
