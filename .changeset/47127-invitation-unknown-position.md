---
'@objectstack/plugin-security': patch
'@objectstack/plugin-auth': patch
---

fix(plugin-security,plugin-auth)!: an invitation that names a position that does not exist is refused

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill teaches the positions of an invitation

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, metadata value or stored row changes; what narrows is the answer to an invite request that names a position nobody declared -->

**BREAKING** `POST /api/v1/auth/organization/invite-member` answers `400 VALIDATION_FAILED` when `positions` holds a name that no position carries. `fields` has one entry for each such name, with `field: 'positions'` and `code: 'reference_not_found'`. The direct assignment in `sys_user_position` already answered so. No invitation is stored and no mail is sent. Before, the request answered 200, and the person joined with an assignment that granted nothing.

Send the machine name of an existing position, not its record id, or declare the position first. The issuer's authority is checked first, as before: a caller who may not place people, and an organization administrator or a delegated admin who names an unknown position, are still refused with `403 INVITE_PLACEMENT_OUTSIDE_ISSUER_SCOPE`. Invitations that are already stored can be sent again and accepted as before.
