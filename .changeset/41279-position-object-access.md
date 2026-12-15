---
'@objectstack/spec': patch
'@objectstack/plugin-security': patch
'@objectstack/rest': patch
'@objectstack/client': patch
'@object-ui/app-shell': patch
---

feat(security): Setup's position page shows what holders of the position can do, per object, computed by the server

Clause-②: yes (widening)
Metadata-protocol: none

A position's 能做什么 / "What they can do" tab in Setup now lists, for each object, whether its holders can read, create, edit, delete, export and transfer records, the record scope for viewing and for editing, and which permission sets each grant comes from. A 「包含全体成员的权限」 / "Include what every member has" checkbox adds the sets bound to everyone and the member baseline, marked as such.

The numbers come from one new server read, so the page and the access overview that follows it cannot disagree:

- **`ISecurityService.describePositionObjectAccess(position, { includeEveryone? }, context?)`** (optional member, `@objectstack/spec/contracts`, with the `PositionObjectAccess` types). It takes the position's sets in force exactly as `describePositionGrants` lists them, runs them through the one effective object-permission merge (`buildEffectiveObjectPermissions`, the map `/auth/me/permissions` serves), and reads the record depth and the per-set attribution from the permission evaluator, as `explain` does. Nothing in it is a second copy of an authorization rule, and nothing about who holds the position is read.
- **`GET /api/v1/security/positions/:name/object-access`**, closed query set `includeEveryone` (`true` / `false`; anything else is `400 VALIDATION_ERROR`). It admits only callers holding `studio.access`, the capability the Setup access pages already ask; anyone else, an organization administrator with `setup.access` alone included, is refused `403 PERMISSION_DENIED`, because the answer lists objects a caller's own registry read may withhold. It answers `501` when the security service lacks the member.
- **`client.security.describePositionObjectAccess(position, { includeEveryone })`** in `@objectstack/client`.

A record scope no permission set declares reads 「按对象默认」 / "Object default": the object's own default record visibility decides. The department levels carry a note that they need the enterprise edition's hierarchy resolver.
