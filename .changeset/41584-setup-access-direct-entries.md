---
'@objectstack/platform-objects': patch
'@objectstack/plugin-security': patch
'@object-ui/app-shell': patch
---

feat(setup): Access & Sharing opens Positions and Permission Sets directly; the Position Members, Permission Set Grants and directory-hub entries are gone

Clause-②: no
Metadata-protocol: none

Setup's Access & Sharing group now reads Access Overview, Positions, Permission Sets, Sharing Rules, Sharing Details (in Chinese 访问总览 / 岗位 / 权限集 / 共享规则 / 共享明细), as the approved phase-1 design draws it. Positions and Permission Sets open their lists directly, behind the same `studio.access` gate the directory had; the four-tile "Positions and Permissions" hub is no longer an entry, and capabilities are listed in Studio and on a permission set's system-functions tab only.

The Position Members and Permission Set Grants entries are removed for every administrator, including one who holds `setup.access` but not `studio.access`. Who holds a position is that position's Members tab; who carries a permission set is the set's Usage tab, where a personal grant asks for an expiry and a reason. No Setup page grants a permission set without them any more.

Old addresses keep working and replace the history entry, so Back does not loop:

- `…/component/security/position-holders?position=NAME` opens NAME's Members tab; with no position, the positions list.
- `…/component/security/permission-set-assignment?set=NAME&package=PKG` opens NAME's Usage tab with `?package=` carried; with no set, the permission-set list.
- `…/component/security/access-directory` opens the positions list.

Studio's link from a position or a permission set to its people in Setup now opens the Members or Usage tab directly. The removed navigation ids (`nav_access_directory`, `nav_position_holders`, `nav_permission_set_assignment`) are tombstoned in the Setup translation bundles; the new ones are `nav_access_positions` and `nav_access_permission_sets`.
