---
'@objectstack/plugin-auth': patch
'@objectstack/plugin-security': patch
---

fix(plugin-auth, plugin-security): the boot passes that read a whole table read every row, not the first 5,000

Clause-②: no
Metadata-protocol: none

Two boot passes in `plugin-auth` read one window of 5,000 rows and acted only on it. The member-role pass, which rewrites non-canonical `sys_member.role` spellings such as `Owner`, left every row past the window unconverged on every boot, and its census described only the window. The move of the legacy organization "Require Multi-Factor Auth" column into the access policy left every flagged organization past the window unmoved. Without the move, those organizations' members were held only by the deployment's multi-factor level. Both passes now read every row in keyset pages ordered by `id`, through the shared `keysetWalk` from `@objectstack/types`.

If a page does not advance (a driver that ignores the bound), the walk stops with a warning instead of looping. Each row read is acted on once, and the rest waits for the next boot. `canonicalizeStoredMemberRoles`'s `limit` option is now the size of each page (default 1,000).

The org-admin grant boot backfill in `plugin-security` already walked every row. Its private copy of that walk is now `keysetWalk` too, so there is one seek loop to maintain. It still refuses a walk that cannot advance.

The delegated-admin gate's two per-request reads of an organization's business units keep their 5,000-row bound on purpose. Each covers one organization's units (or one level of a subtree), and a short read narrows what the delegate may reach, so it fails closed. They now ask for an `id` order, so the bound always keeps the same rows.
