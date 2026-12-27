---
'@objectstack/core': minor
'@objectstack/metadata-protocol': minor
'@objectstack/plugin-security': minor
'@objectstack/spec': minor
---

feat(plugin-security)!: a new position or permission set starts with no holders; creating one under a name assignments still carry is refused

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered new-position-or-set-under-a-held-name-refused -->

**BREAKING** accept-set narrowing of the metadata door, for creating a `position` or a `permission` item. A live save, a publish, and a version rollback that brings a deleted item back answer `409 RESOURCE_CONFLICT`, with nothing written, and a commit revert lists the item in its result's `failed` and reverts the others, while stored rows still carry the new item's name:

- a position: any `sys_user_position` row that names it, in every organization, and any pending, unexpired invitation that would assign it on acceptance;
- a permission set: the `sys_user_permission_set` rows that would read the new set. A grant another package's set answers does not count, and neither does a position that names the set, so a position can still be declared before its sets.

Installing the organization customization package's export asks the same live save about every item before it writes one. Such an item is listed, with this refusal's own code and sentence, in `details.refused` of the one `422 INVALID_METADATA` the install then answers, beside every other item it refuses, and none of the file's items is written.

The refusal names up to five holders the caller may read, and gives the number when the caller's own read reaches every row. A draft is stored as before, and its publish verdict (the draft read's `_diagnostics`, the MCP draft tools) states the refusal, without a number, before anyone publishes.

Fix: remove the assignments (each person's Positions or Permission Sets tab in Setup) and cancel the invitations, or choose another name. The upgrade guide entry is `new-position-or-set-under-a-held-name-refused`.

Unchanged: editing an existing position or permission set, whoever holds it; installing (managed or as an editable copy), upgrading and uninstalling an app; moving an item into a package; and `os migrate organization-ownership`.

The boot report of assignments and grants that resolve nowhere now advises removing them, or installing the package again.

New in `@objectstack/core`: `bindCatalogNameHolderReaders(engine, readers)` and `catalogNameHolderReaderOf(engine, type)`, through which the plugin that owns the assignment tables supplies the count. The security plugin warns at boot when the metadata door reads another engine than the one it bound.
