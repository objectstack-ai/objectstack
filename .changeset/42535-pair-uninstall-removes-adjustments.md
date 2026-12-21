---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): deleting an app's customization package removes the access adjustments Setup stored in it

Clause-②: yes (widening)
Metadata-protocol: none

Widened behaviour: the package uninstall may now remove its own pair's Setup-only adjustment rows. Deleting an app's paired `.custom` package (`DELETE /api/v1/packages/APP.custom`) now removes, in the same delete, the adjustments Setup stored in that package: an object's default visibility, a position's adjustment and a permission set's adjustment. The delete answers 200, the app's own values apply again, and a later ensure of the pair creates an empty package. Before, the delete removed the package and then left those rows behind with `400 PACKAGE_DELETE_PARTIAL`, and the next ensure served them again.

The pass is bound to the uninstall of a pair (`<base>.custom`) and to that pair's own rows. Every other door still refuses to change or remove these rows: `DELETE /api/v1/meta/TYPE/NAME` on any of the three answers 400 and points to Setup, as before. Each removal is recorded as a Setup restore is: a history row noting the uninstall, and an audit row.
