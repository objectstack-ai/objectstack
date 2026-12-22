---
'@objectstack/core': minor
'@objectstack/metadata-protocol': minor
'@objectstack/plugin-security': minor
'@objectstack/spec': minor
'@object-ui/app-shell': minor
---

feat(plugin-security)!: deleting a position or permission set that is still assigned is refused; Setup offers to remove the assignments and delete

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered delete-of-a-held-position-or-set-refused -->

**BREAKING** accept-set narrowing of the metadata door, for removing the last definition of a `position` or a `permission` item. A delete answers `409 RESOURCE_CONFLICT`, with nothing deleted, and a commit revert lists the item in its result's `failed` and reverts the others, while the name is still in use:

- a position: any `sys_user_position` row that names it, in every organization, and any pending, unexpired invitation that would assign it;
- a permission set: the `sys_user_permission_set` rows that read it, and every position that hands it out.

The refusal names up to five holders the caller may read, gives the number when the caller's own read reaches every row, and names up to three of the positions.

Fix: remove the assignments, cancel the invitations and take the set out of those positions, then delete; or deactivate the item, which stops what it grants and keeps its holders. The upgrade guide entry is `delete-of-a-held-position-or-set-refused`.

Renaming a held position still works, in this order: publish the new position with the old name in `renamedFrom`, then delete the old one. That delete is accepted when the rename takes every holder along, and they have moved when it answers. A person who already holds both positions, a pending invitation, or a new position in another package keeps the refusal, and a commit revert does not complete a rename. Deleting first and publishing the renamed position second no longer works while people hold the old one.

In Setup, a refused delete of a position or a permission set now offers "Remove N and delete". It removes the assignments the administrator can read, each as that administrator's own write, and deletes again. It is not offered while a position hands the set out, or while the administrator can see a pending invitation to the position. When some cannot be removed, or are in another organization, the definition is kept and the dialog says so.

Unchanged: resetting a customized item to the version its app ships, discarding a draft, uninstalling or upgrading an app, and moving an item into a package.

In `@objectstack/core`, the subject `bindCatalogNameHolderReaders` readers are asked about gains an optional `removing`, and their answer an optional `positions` and `renamedTo`.
