---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth)!: every write that can change administrator standing is judged at the later dates it leaves, not only when it is written

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes, and no stored row is rewritten; what narrows is the last-administrator guard's answer to a standing write whose survivors all lapse at a later date, a write with no rewritten form -->

**BREAKING** accept-set narrowing of the last-administrator guard's write doors (`sys_user`, `sys_member`, `sys_user_permission_set`, `sys_metadata_activation`, `sys_organization`). No switch restores the old behaviour.

The last-administrator guard (ADR-0135 D5.2) judged a grant write that moves a validity window at the later dates that window leaves, and every other standing write only at the moment it was written. A write admitted because someone else still stood at that moment could leave nobody once that person's own grant reached the end of its validity window (ADR-0091), when no write happens and nothing can be refused.

Every standing write is now judged again at every future instant an `admin_full_access` grant, as stored or as the write leaves it, enters or leaves its validity window. At each instant the guard reads the population the write is already judged by (the platform administrators for a grant or activation-ledger write; every administrator who can sign in for a ban, a user removal, a membership change or an organization change) with and without the write, and refuses with `403 PERMISSION_DENIED` when, from that instant, nobody would be left who would still stand without the write. The refusal names the date from which nobody is left. These writes, admitted before, are now refused:

- removing, re-pointing (to another permission set, organization or holder) or banning an administrator, or removing their account or membership, when every administrator who would survive it has a grant that ends later;
- the same write against standing that only begins later, when that is all that would be left.

To make such a write legal, grant `admin_full_access` to another user with no end date first, give the surviving administrator's grant no end date, or declare a verified platform owner in `OS_PLATFORM_OWNER_EMAIL`. A write that does not cause the lapse is not refused for it, and neither is any write while an administrator with no end date survives it.

Not judged at a later date: bans and `OS_PLATFORM_OWNER_EMAIL` are read as they stand when the write is made (a ban that expires later still counts as a ban), and two writes judged at the same moment are each judged without the other. The guard refuses a write that would leave nobody; it does not promise that nobody can ever be left.
