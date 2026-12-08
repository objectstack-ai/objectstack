---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): after a reboot, the environment address's refusal names every package that holds the name, not only one

Clause-②: no
Metadata-protocol: none

Who sees it: administrators of an environment where two enabled packages each hold a stored copy of the same metadata name (no package ships it in code), reading it at the environment's address (`GET /api/v1/meta/TYPE/_env/NAME`).

- **Before:** after a restart the read was refused `409 RESOURCE_CONFLICT` naming only one of the two packages (the one whose copy was stored last), while the read naming no package named both. An administrator reading the refusal took it that one package held the name and addressed the wrong one.
- **Now:** the refusal names both packages, in sorted order, as the read naming no package does, before and after a restart. A disabled package is still never named.
- Nothing else moves: a name one package holds is refused naming that package as before, and no read that was refused is now served.
