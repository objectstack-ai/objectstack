---
'@objectstack/plugin-security': patch
---

fix(plugin-security)!: an organization administrator assigns only a position whose adjustment can be read

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes, and no stored row is rewritten; what narrows is the answer of the assignment door while an adjustment cannot be read, a write with no rewritten form -->

**BREAKING** accept-set narrowing of the `sys_user_position` write door, for an organization administrator only, while a customer's adjustment of the position (`position_extension`) cannot be read. No switch restores the old behaviour.

Which permission sets a position distributes is unknown while its adjustment cannot be read (ADR-0168 D4.7). The delegated-administration gate now gives an organization administrator the answer it already gave a delegated administrator: assigning the position or removing an assignment of it is refused with `503 SERVICE_UNAVAILABLE`, naming the adjustment, and the position is left out of the positions the administrator is offered. Correct the adjustment, or delete it from Setup → Access & Sharing → Upgrade Notices, and the position is assignable again.

Every other position, a position whose adjustment can be read, and a tenant-level administrator are judged as before.
