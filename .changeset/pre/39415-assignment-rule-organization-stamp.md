---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing): an assignment rule created from Setup is stamped with the administrator's organization instead of being refused with "Organization is required"

Clause-②: yes (narrowing)
Metadata-protocol: none

Who sees it: an organization administrator creating an assignment rule in Setup → Assignment Rules, or through `POST /api/v1/data/sys_assignment_rule`.

- **Creating a rule no longer needs an organization in the request.** The form has no organization field, so every create was refused with `400 VALIDATION_FAILED` on `organization_id`. The rule now lands in the caller's active organization, the way a queue does.
- **A stored rule still always belongs to one organization.** The column is the platform's tenant column, created NOT NULL, and a create that would land in no organization is still refused naming `organization_id`. A create that names its organization is stored under it, and on a walled deployment the tenant wall still refuses one outside the caller's organizations.
- `organization_id` on `sys_assignment_rule` is now the platform-provided tenant column, the one `sys_queue` carries: hidden in forms, with no label or help text of its own, and read-only.
- **A create that names an `organization_id` is no longer checked as a reference.** The tenant column is read-only, so the engine's reference check skips it. Where the tenant wall does not judge the column (the `single` posture), a value naming no organization is stored as sent, and that rule routes nothing. `sys_queue` behaves the same today; the platform-wide fix is tracked in #39482.
- **BREAKING:** an update through the data API that names a different `organization_id` no longer moves an assignment rule to that organization. On a walled deployment, a value outside the caller's organizations is refused by the tenant wall first. Anywhere else the value is dropped as read-only, with a warning in the server log, the update succeeds without it, and the rule stays in the organization it was created in, as a queue does. Create the rule in the organization it belongs to instead.

<!-- adr-0087: not-required (no-migration-prescription) a runtime data-API narrowing on a platform table: no metadata key, schema or stored declaration changes, so `objectstack migrate meta` has nothing to rewrite; an affected caller creates the rule in the organization it belongs to -->
