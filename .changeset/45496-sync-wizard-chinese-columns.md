---
'@object-ui/app-shell': patch
---

fix(studio): the sync wizard recognises Chinese column names for "last changed" and "deleted".

Clause-②: no
Metadata-protocol: none

A source column named `更新时间`, `修改时间`, `最后更新时间` and the like is now proposed as the column that says when a record last changed, and one named `是否删除`, `已删除`, `删除标记`, `删除时间` and the like as the column that says a record was deleted at the source. Before, only English names were known, so records flagged as deleted in such a source stayed live in the synced object. The source's own column name must match exactly, in simplified or traditional characters, and an English name still wins where a source has both. Syncs that exist already are not changed.
