---
'@object-ui/app-shell': patch
---

fix(setup): the organization owner and administrator positions no longer say their holders have only everyone's access

Clause-②: no
Metadata-protocol: none

In Setup → Positions, the Permission sets tab of 组织所有者 / Organization Owner and 组织管理员 / Organization Admin said "No permission sets yet. Holders of this position only have what everyone has." That was false: a member whose role in the organization is owner or admin gets an Organization Administrator permission set from that role. The tab now says so. The organization member keeps the old line, which is true for it; the external member's tab lists its own baseline set as before; a position an administrator created with no sets, and the platform administrator, keep their lines.

The intro of the four organization identity positions (owner, administrator, member, external member) no longer ends "you decide who holds it": the page has no Members tab for them. It now says who holds the position follows each member's role, changed on the Members tab of Users & Organization → Organization. No metadata changed. Nothing to migrate.
