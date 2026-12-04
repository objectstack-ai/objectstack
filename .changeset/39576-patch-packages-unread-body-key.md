---
'@objectstack/runtime': minor
---

fix(runtime): `PATCH /api/v1/packages/:id` refuses a body key it does not read

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

Who sees it: an administrator or an agent who edits a package through `PATCH /api/v1/packages/<id>` and sends a key the door does not read, such as `picklistExtensions`. Until now the door answered `200`, saved `name` / `description` / `version` / `dependencies` if present, and dropped the rest without a word, so the caller believed the extra key was stored.

**BREAKING** for a caller of `PATCH /api/v1/packages/<id>` that sends a body key the door does not read: it answered 200 and saved the keys it reads; it answers 400 `VALIDATION_ERROR` and saves nothing.

- The door reads the `manifest` wrapper and, flat or inside it, `name`, `description`, `version` and `dependencies`. Any other key is now refused with `400 VALIDATION_ERROR`, naming every unread key (`manifest.<key>` inside the wrapper; beside an object wrapper every other top-level key is unread) and the keys the door reads, in the sentence closed query-parameter doors already answer. Nothing is written: not a valid `name` sent beside it.
- Migration: send only the four keys. A package's metadata (a picklist extension, an object extension, any item) is saved as an item through `/api/v1/meta/<type>/<name>?package=<id>`, never on this door. Studio's package dialog sends only the four keys and is unaffected.

<!-- adr-0087: registered package-patch-unread-body-key-refused -->
