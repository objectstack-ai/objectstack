---
'@object-ui/app-shell': patch
---

fix(setup): a permission set's usage tab prints a count only where one is known, and a refused re-add says the ended exception is gone

Clause-②: no
Metadata-protocol: none

- The 使用情况 tab printed （0） for a reader the server gives no count (the served exception count is `null`). It now reads 使用情况 with no number there.
- Giving a person a set again over their ended personal exception deletes the ended record first, then writes the new one. When the server admits the delete and refuses the write, the dialog now says the earlier record (its end date, reason and who added it) is no longer stored, instead of a bare 没有保存.
