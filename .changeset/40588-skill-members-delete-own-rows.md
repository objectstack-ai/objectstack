---
'@objectstack/skills': patch
---

docs(skills): the data skill names the delete grant for every member's own rows

Clause-②: no
Metadata-protocol: none

`objectstack-data`'s `rules/security.md` gains one entry beside `allowDelete`. For every member to delete their own rows, the `isDefault` set carries `allowDeleteOwn` with `allowRestoreOwnDeleted`, not `allowDelete`, which is refused there. The grant deletes one row by its id, with the row's `controlled_by_parent` details, and is never written on the `'*'` entry. The entry also says to explain it with the id of a row the person owns, because without a row the answer is `false`. Before, the skill named no delete grant that the `isDefault` set may carry.

The file keeps its size: phrases that another sentence of the same file already says are cut, and no rule is removed.
