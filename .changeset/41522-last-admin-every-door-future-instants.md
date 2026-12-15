---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth)!: every write that can change administrator standing is judged at the later dates it leaves, not only when it is written

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes, and no stored row is rewritten; what narrows is the last-administrator guard's answer to a standing write whose survivors all lapse at a later date, a write with no rewritten form -->

**BREAKING** accept-set narrowing of the last-administrator guard's write doors (`sys_user`, `sys_member`, `sys_user_permission_set`, `sys_metadata_activation`, `sys_organization`). No switch restores the old behaviour.

The last-administrator guard (ADR-0135 D5.2) judged a grant write that moves a validity window at the later dates that window leaves, and every other standing write only at the moment it was written. A write admitted at that moment could still leave nobody at a later date, when a grant's validity window (ADR-0091) opens or closes with no write and nothing can be refused.

Every standing write is now judged again at every future instant an `admin_full_access` grant, as stored or as the write leaves it, enters or leaves its validity window. At each instant the guard reads the population the write is already judged by (the platform administrators for a grant or activation-ledger write; every administrator who can sign in for the other doors) with and without the write, and refuses with `403 PERMISSION_DENIED` when, from that instant, nobody would be left who would still stand without the write. The refusal names the date from which nobody is left and how to make the write legal: grant `admin_full_access` to another user with no end date first, or declare a verified platform owner in `OS_PLATFORM_OWNER_EMAIL`. A write that does not cause the lapse is not refused for it.

Not judged at a later date: everything other than a grant's validity window, bans and `OS_PLATFORM_OWNER_EMAIL` included, is read as it stands when the write is made, so a ban that expires later still counts as a ban. The guard refuses a write that would leave nobody; it does not promise that nobody can ever be left.
