---
'@objectstack/rest': patch
'@objectstack/runtime': patch
'@objectstack/plugin-auth': patch
'@objectstack/plugin-approvals': patch
---

fix(rest,runtime,plugin-auth,plugin-approvals): published reads, calendar links and approval position labels follow the packages installed on a running server

Clause-②: no
Metadata-protocol: none

Three readers took the metadata service's answer as the served one. That service holds what the server booted with, and installing, disabling, enabling or uninstalling a package does not change it. Each now answers what the plain read `GET /api/v1/meta/TYPE/NAME` answers, without a restart.

- `GET /api/v1/meta/TYPE/NAME/published` (`meta.getPublished` in the client SDK) serves an item an installed package ships. It answered `404`.
- `POST /api/v1/calendar-feeds` makes a link for a calendar view an installed package ships. It answered `400`. A link stops serving while the package that ships its view is disabled, and serves again once the package is enabled; it went on serving. A link also follows a customization of its view saved on the running server, its filter and its `requiredPermissions` included.
- The approval timeline names a position nobody holds by the label an installed package gives it. It showed the machine name.

A calendar link is still read as its owner. `requiredPermissions` is judged both on the view item and on the view it carries, as the plain read judges it.
