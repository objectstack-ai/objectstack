---
'@objectstack/spec': patch
'@objectstack/core': patch
'@objectstack/plugin-security': patch
'@objectstack/rest': patch
'@objectstack/client': patch
'@objectstack/platform-objects': patch
'@object-ui/app-shell': patch
---

feat(security): Setup's access overview shows, per object, who can use it and who sees its records by default

Clause-②: yes (widening)
Metadata-protocol: none

A new Setup page, 访问总览 / "Access Overview", first under Access & Sharing, lists every object with the positions whose holders can read it (each with its people count), how many other people read it through a personal exception (「另有 N 人（个人例外）」), and its default record visibility, read-only. Objects no position reads are marked 「仅管理员」 / "Admins only" and have their own filter; what every member reads of the platform folds under 「另有 N 个系统对象」. 「按岗位查看」 and each position chip open that position's 能做什么 tab, with a crumb back to the overview, and 「查某个人能否访问」 opens the existing explain panel. The entry needs `studio.access`, as the positions directory does.

The chips and counts come from one new server read, built on the computation behind the position page's tab, so a chip and the tab it opens cannot disagree:

- **`ISecurityService.describeAccessOverview(context?)`** (optional member, `@objectstack/spec/contracts`, with the `AccessOverview` types). Each position's objects are `describePositionObjectAccess`'s `allowRead` rows for it. The holder counts are `describePositionGrants`' counts, served only to a caller who may read `sys_user_position`. The exception count covers people whose personal exceptions read the object while they hold none of its listed positions: the same hand-given grants the permission-set list's `directHolderCount` counts, by the same one rule (`isSystemPermissionSetGrant`), so a grant the platform maintains is in neither count. Members of the organization only, platform administrators and AI service accounts excluded, served only to a caller who may read `sys_user_permission_set`. Any count the caller may not see, or that could not be read whole, is `null`, never `0`.
- **`GET /api/v1/security/access-overview`**, with an empty closed query set. It admits only callers holding `studio.access`, as the per-position read does; anyone else, an organization administrator with `setup.access` alone included, is refused `403 PERMISSION_DENIED`. Each count is further served only to a caller who may read the rows it counts. It answers `501` when the security service lacks the member.
- **`client.security.describeAccessOverview()`** in `@objectstack/client`.
- **`describePermissionSetReach(ql, tenantId, { exceptionPeople: true })`** in `@objectstack/core` also answers, per person its `directHolders` counts who is a member, neither an AI service account nor a platform administrator, the positions they hold and the sets their personal exceptions confer, read for the whole organization in a fixed number of reads. The overview groups people by their exceptions and resolves each combination once.
