---
"@objectstack/spec": minor
"@objectstack/metadata-protocol": minor
"@objectstack/runtime": minor
"@objectstack/client": minor
"@objectstack/cli": patch
---

feat: a package publish can name the drafts it publishes, and `os push` stops only on a draft of what it changes

Clause-②: yes (widening)
Metadata-protocol: added

- `POST /api/v1/packages/:id/publish-drafts` reads an optional `items` list: the type and name of each draft to publish, with the two version pins of the per-item publish (`draftVersion`, `parentVersion`). The named drafts are published together or not at all, as one commit, and the package's other drafts stay pending. A named item with no draft, or a pin that does not hold, refuses the whole batch, named in `failed[]`; a list that is empty, malformed or names an item twice is a `400`. Without `items` the door publishes every pending draft, as before. A server older than this one does not read the member and publishes every draft.
- `packages.publishDrafts(id, { items })` in the client sends the list.
- `os push` sends it. A draft that somebody left in Studio stops the push only when it is of an item the push changes or deletes; any other stays a draft, and the command names it. The server now checks the versions the push read in the same step as the write, so a change saved in Studio at that moment is never overwritten: the push stops and asks for a pull.

Nothing to migrate.
