---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing): an assignment rule created from Setup is stamped with the administrator's organization instead of being refused with "Organization is required"

Clause-②: no
Metadata-protocol: none

Who sees it: an organization administrator creating an assignment rule in Setup → Assignment Rules, or through `POST /api/v1/data/sys_assignment_rule`.

- **Creating a rule no longer needs an organization in the request.** The form has no organization field, so every create was refused with `400 VALIDATION_FAILED` on `organization_id`. The rule now lands in the caller's active organization, the way a queue does.
- **A stored rule still always belongs to one organization.** The column is the platform's tenant column, created NOT NULL, and a create that would land in no organization is still refused naming `organization_id`. A request that names its organization is stored under that organization, as before.
- `organization_id` on `sys_assignment_rule` is now the platform-provided tenant column, the one `sys_queue` carries: it is hidden and read-only in forms, and the object no longer declares its own label and help text for it.
