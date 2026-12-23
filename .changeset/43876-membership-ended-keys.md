---
'@objectstack/plugin-auth': patch
'@objectstack/core': patch
'@objectstack/platform-objects': patch
---

fix(plugin-auth)!: removing a member revokes their API keys of that organization, so adding them back does not revive old keys

Clause-②: no (narrowing) — narrowed: when a membership ends, every API key the person holds for that organization is now revoked (`sys_api_key.revoked: true`, `revoked_reason: organization_membership_ended`), where the row was left unrevoked and the same key worked again as soon as the person was a member again.
Metadata-protocol: none
Skills-docs: none — no skill under `skills/**` teaches what a member removal does to API keys; `content/docs/permissions/authentication.mdx` states the new rule in this change.

<!-- adr-0087: not-required (no-migration-prescription) No schema key, accepted value or metadata type is added, removed, renamed or re-shaped: the reason was already an option of the column. The change is a runtime write on rows of the API key table when a membership ends, so there is nothing stored in metadata for a migration to rewrite and no tombstone. -->

**BREAKING** for a deployment that removes people from an organization and adds them back later, and counts on their old API keys working again. Removing a member, their leaving, and every other way a membership row ends through the data engine (a direct or bulk delete, the deletion of the user or the organization, a membership moved to another organization) now revokes the person's keys of that organization. Nobody can restore such a key. While the person is out, a call with it answers `403 API_KEY_REVOKED`, where it answered the anonymous `401`.

- Keys of the person's other organizations are untouched. A key that names no organization is revoked only when the person's last membership ends.
- A key that was already revoked takes the new reason, so nobody can restore it either.
- Positions, permission sets and shared records are left as they were, and apply again when the person is a member again.
- If a key cannot be revoked, the removal still succeeds, and the server logs one error that says which keys to revoke by hand.

What to do: after adding someone back, have them create new keys (`POST /api/v1/keys`, or the API Keys page) and replace the old ones wherever they are configured. No migration or backfill runs: the keys of a person who was removed before this version stay unrevoked, are refused while the person is out, and work again if the person is added back. Revoke those keys before adding such a person back.

The changes in `@objectstack/core` and `@objectstack/platform-objects` are comments only.
