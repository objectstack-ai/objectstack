---
'@object-ui/app-shell': patch
---

fix(console): the platform administrator's Permission sets tab no longer says its holders only have what everyone has

Clause-②: no
Metadata-protocol: none

Setup → Positions → 平台管理员 (Platform administrator) → 权限集 (Permission sets) said 「还没有权限集。担任这个岗位的人目前只有全体成员的权限。」 ("No permission sets yet. Holders of this position only have what everyone has."). That was false: platform administrators can always access everything.

With no permission set named, the tab now says 「这里没有权限集：平台管理员始终可以访问一切。」 ("No permission sets here: platform administrators can always access everything."). Every other position with no sets keeps the old line. No authorization, people count or metadata changed. Nothing to migrate.
