---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): deleting a queue removes the row the request addresses, never a disabled package's

Clause-②: no
Metadata-protocol: none

On a kernel with no `environmentId`, `DELETE /api/v1/meta/:type/:name` of a type that is defined in code only (`queue`, `sharing_rule`, `assignment_rule`, `api`, `field`, `picklist`) removed the first stored row of the name, whatever its package and state. It now removes the row the request addresses:

- **Naming no package**: never a disabled package's row or draft, nor one of its paired `.custom` package. The delete answers as it does without them, and the definition is there when the package is enabled again. Where nothing else is stored it answers `200` and says that nothing was deleted.
- **`?state=draft`**: only a draft. It removed a published row where one was found first, also with no package disabled. The answer now says "Draft discarded", or "No pending draft".
- **`?package=`**: only that package's row. It could remove another package's row, or the one stored under no package. Where the package stores no row, nothing is removed and the answer names the rows that remain; to remove a row stored under no package, send the delete without `?package=`. Uninstalling a package reached the same fault, and now leaves other packages' rows of the name.

Unchanged: where two enabled packages store the name, a delete that names no package removes the one found first; a delete of a name that has only a draft removes that draft; and no request is refused that was not refused before.
