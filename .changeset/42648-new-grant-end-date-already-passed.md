---
'@objectstack/plugin-security': patch
---

fix(plugin-security)!: a new permission-set grant whose end date has already passed is refused

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or public export changes, and no stored row is rewritten; what narrows is the data door's answer to creating a sys_user_permission_set row that could never grant anything -->

**BREAKING** accept-set narrowing of the `sys_user_permission_set` write doors, for a create by a person or an API caller. No switch restores the old behaviour.

Creating a direct grant (`POST /data/sys_user_permission_set`, a `create` in `POST /batch`, an MCP tool, a flow run as its user) with a `valid_until` at or before the current time used to answer 201 and store a grant that gave no access. It now answers `400 VALIDATION_FAILED` with `invalid_value` at `valid_until`, in the caller's language, and nothing is stored.

Unchanged: a grant with no `valid_until` never expires; updating a stored grant's `valid_until` to now or earlier still ends it; system writes (seed data, the platform's own reconcilers) store the window they are given; rows already stored are not touched.

Fix: send a later `valid_until`, or leave it out for a grant with no end date. To end an existing grant, update its row instead of creating a new one.
