---
'@object-ui/app-shell': patch
---

fix(console): the Setup position and permission-set pages carry the sidebar's expand button in their crumb row

Clause-②: no
Metadata-protocol: none

With the sidebar collapsed, a position's page and a permission set's page under Setup now draw the sidebar's expand button as the first item of their crumb row, the way the list pages and the record page already do.

Before, these two pages drew their own header, so the shell placed the button at the content's top corner, where it takes no room of its own. It sat over the start of the crumbs, so the crumb "岗位 /" read "位 /". The crumbs and the title are now fully visible. With the sidebar open, and on a phone, the pages look as before. No prop or metadata changed. Nothing to migrate.
