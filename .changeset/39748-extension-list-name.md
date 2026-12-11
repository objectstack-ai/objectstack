---
'@objectstack/runtime': patch
'@objectstack/metadata-protocol': patch
---

fix: the authoring tools' `list_metadata_items` names each `object_extension` by its target and says what it extends

Clause-②: yes
Metadata-protocol: none

- **Authoring tools (MCP door and the in-process assistant door).** `list_metadata_items` with `type: "object_extension"` answered `name: null` for every extension, because an extension body carries `extend` and no `name`. Each row now carries the name `get_metadata_item` reads the extension by (its target, the object it extends) and an `extend` member naming that object, for a published extension and a pending draft alike. A `picklist_extension` row, which likewise carries `extend` and no `name`, is now named by the list it extends instead of `null` (it gets no `extend` member). Every other type's row is unchanged.
- **`@objectstack/metadata-protocol`.** The package entry now exports `listSlotNameOf` (the name a list read slots an item under) and `OBJECT_EXTENSION_TYPE`, so a list door outside the package names an item the way the protocol's list read slots it.
