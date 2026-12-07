---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth): the last platform administrator's `admin_full_access` grant can no longer be revoked when nobody could grant it back

Clause-②: no
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) — nothing stored or authorable moves; a refused write is the whole change -->

**BREAKING** for a deployment whose platform administrators all hold their standing through the Default Organization's `admin_full_access` grants (the stock `single` deployment with no `OS_PLATFORM_OWNER_EMAIL`): deleting the last such grant (`DELETE /api/v1/data/sys_user_permission_set/{id}`, or any engine delete of it), or editing it until it no longer counts (re-pointed at another set, scoped to another organization, moved out of its validity window, or moved onto a banned user), is now refused 403 `PERMISSION_DENIED` even while an organization owner or admin is still standing. Before, the last-admin guard counted that owner and the write landed. The owner can sign in but cannot assign `admin_full_access` back or enter Studio, so nobody held `studio.access` until the next sign-up or restart re-promoted the oldest authenticable user. What to do: grant another user `admin_full_access` first, or declare a platform owner in `OS_PLATFORM_OWNER_EMAIL` (a verified address); either way the revoke then lands. Revoking a grant that is not the last one, or one that anchors nothing (another organization's), is unchanged, and under a walled posture nothing changes. The same verdict already held for switching the `admin_full_access` permission set off. (#40107)
