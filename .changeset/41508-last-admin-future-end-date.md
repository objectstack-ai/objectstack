---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth)!: a grant end date that would leave no platform administrator once it arrives is refused when it is written

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes, and no stored row is rewritten; what narrows is the last-administrator guard's answer to a sys_user_permission_set write that moves a validity window, a write with no rewritten form -->

**BREAKING** accept-set narrowing of the `sys_user_permission_set` write door. No switch restores the old behaviour.

The last-administrator guard (ADR-0135 D5.2) used to judge a grant write only against the clock at the moment of the write. A write that set a future `valid_until` on the last platform administrator's `admin_full_access` grant left that administrator standing at that moment, so it was admitted; when the date arrived no write happened, the grant stopped resolving (ADR-0091), and the environment had no platform administrator left and no way back from inside the product.

A grant update that sets or moves `valid_from` / `valid_until` is now judged again at every future instant an `admin_full_access` grant, as stored or as the write leaves it, enters or leaves its validity window, with the same platform-administrator count the guard already uses, read at that instant. It is refused with `403 PERMISSION_DENIED` when, from that instant, no unbanned platform administrator would remain who would still stand without the write. The refusal names the administrator, the date and the rule. These writes, admitted before, are now refused:

- a first end date on the last platform administrator's grant;
- an end date, or a later start date, that leaves no platform administrator once another administrator's own end date passes;
- either of the above beside an organization owner or admin, who can sign in but cannot grant `admin_full_access` back.

To make such a write legal, leave the end date empty, grant `admin_full_access` to another user with no end date (or a later one) first, or declare a verified platform owner in `OS_PLATFORM_OWNER_EMAIL`. Extending or clearing an end date the row already carries is not refused, and neither is any write while another platform administrator with no end date stands. Bans are read as they stand at the write.
