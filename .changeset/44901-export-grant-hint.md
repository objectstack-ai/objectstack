---
"@object-ui/plugin-list": patch
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

feat(plugin-list, app-shell): a list tells an administrator why Export is off, and where to turn it on

Clause-②: yes (widening)
Metadata-protocol: none

Exporting needs its own permission, and no built-in permission set grants it. An administrator of a new environment therefore found no Export on any list, and nothing said why. Now, where a list would offer Export and only that permission is missing, a user who may edit permission sets sees Export disabled, with one line that says so and a link to Setup's permission sets. It appears in the object list page's Import / Export menu and in the view settings of the object list page and the data page.

Who may export does not change, and neither do the export route's answers. A user who may not edit permission sets, an object with `userActions.exportCsv: false`, a view with no export format, and an object whose API serves no list all look as before.

For a host that draws `ListView` itself, the new optional prop `exportGrantLink` (`{ href, onClick }`, type `ExportGrantLink`) hands the list that link, and `ListExportDoor` carries it back as `grantLink`, with `formats` empty. Without the prop nothing changes. The language packs gain `list.exportGrantNeeded` and `list.openPermissionSets`.
