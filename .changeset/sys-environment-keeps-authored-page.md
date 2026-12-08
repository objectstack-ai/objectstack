---
'@object-ui/app-shell': patch
---

fix(app-shell): Cloud's system record keeps its own page on a phone and in the drawer

Clause-②: no
Metadata-protocol: none

`sys_environment` joins `OBJECTS_KEEPING_AUTHORED_PAGE`, beside
`sys_approval_request` and `sys_user`. Its authored record page (Cloud's
Organization settings) declares the Apps and General tabs and their actions
(rename the organization, cancel it, uninstall an app), which have no
object-level place on the standard record page, so on a phone a manager could
not reach them. Maintainer decision of 2026-12-08, recorded on
objectstack#40242. No author-facing switch is added (still none, per
objectstack#36150).
