---
'@objectstack/spec': patch
'@objectstack/metadata-protocol': patch
---

fix(metadata): a duplicated package's positions name the copy's permission sets

Clause-②: no
Metadata-protocol: none

A duplicated package's position kept naming the original package's permission sets, so what you changed in the copy's own set reached nobody who held the copied position. Now:

- **A duplicate** (`POST /packages/:id/duplicate`) rewrites the sets of a position it renames: a position that names `crm_sales` names `crm2_sales` in the copy.
- **An unmanaged install under another namespace** (`targetNamespace`) rewrites the sets of every position.
- **A delegate's allowlist** (`adminScope.assignablePermissionSets`) **and a book's `audience.permissionSet`** follow the copied set the same way, in both.
- A permission set or a book whose name a duplicate keeps goes on naming the sets it named. (A position whose name it cannot change is not copied.)
- A duplicate that could not copy a permission set does not copy a position, set or book it renames that names that set either: it is listed under `failed` with the reason, and the rest is copied. A flow's callers are treated the same way today.
- A platform set, a set of another package and a set the copy does not rename keep their names everywhere.
- **What uses a permission set** (`GET /meta/permission/:name/references`) now lists the positions, the allowlists and the books that name it.

Two names that would become one are refused, as at every other reference: a position (or allowlist) that names both `crm_sales` and a `crm2_sales` from outside the package is not copied into the namespace `crm2`. A duplicate reports that item under `failed` and copies the rest; the install is refused before it writes anything. Remove one of the two names and copy again.

Packages copied before this change are not rewritten: correct the set names of their positions by hand.
