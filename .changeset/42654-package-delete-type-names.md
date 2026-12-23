---
'@object-ui/app-shell': patch
---

fix(app-shell): the Delete package dialog names every type it lists, instead of showing ids such as `position_extension`

Clause-②: no
Metadata-protocol: none

The dialog counts what a package holds by type. Thirteen types had no name there and showed their internal id; an app's customization package listed `position_extension` and `permission_extension`. They now read "Position Adjustment" / 「岗位调整」 and "Permission Set Adjustment" / 「权限集调整」, the word Setup uses for them, and the others (object and picklist extensions, seed data, forms, datasets, external catalogs, capabilities, queues, assignment rules, AI context packs, knowledge sources) read their names too. The assistant's package-removal card names types the same way.

Lists and menus that already show the label the server sends are unchanged.
