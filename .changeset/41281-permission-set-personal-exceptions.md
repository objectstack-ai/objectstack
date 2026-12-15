---
'@objectstack/spec': patch
'@objectstack/core': patch
'@objectstack/plugin-security': patch
'@objectstack/rest': patch
'@object-ui/app-shell': patch
---

feat(setup): personal exceptions on a permission set's usage tab

Clause-②: yes (widening)
Metadata-protocol: none

A permission set's 使用情况 tab in Setup now lists 个人例外: the people the set is given to directly, not through a position, with the end date, the reason and who added it.

- **给某个人单独开** gives the set to one person. An end date and a reason are both required, and a missing one is said in the dialog. A high-privilege set asks the admin to make sure it is needed.
- **补填到期** appears on an exception added earlier with no end date, which is marked. Nothing is cut off automatically.
- **提前结束** asks first, then ends the exception now. The record is kept with its end date, not deleted. Giving the same person the set again later replaces that ended record: it is deleted, because one grant per person and organization is a unique key, and the new record takes its place. An ended record the platform maintains is never replaced this way; that add is refused with a sentence.
- **Grants the platform maintains** (the first administrator's, the organization-administrator grants, seed data) are listed as 长期（系统授予）, offer no change and are not counted as exceptions. `@objectstack/spec/security` gains `isSystemPermissionSetGrant` and the `AUTO_ORG_ADMIN_GRANT_REASON_PREFIX` marker it reads; `@objectstack/plugin-security` still exports the marker.
- **Counts.** The personal-exception count Setup shows (`directHolderCount` of `describePermissionSetUsage`) now leaves those platform grants out. They still count in the people a set reaches.
- An admin who may add but not edit these rows (the organization administrator) keeps 给某个人单独开 and is told on the page that ending one or setting its end date needs the edit permission.
- An admin who may read but not write these rows sees the same list with every button gone and one line saying so. An admin who may not read them sees only the refusal.
