---
'@objectstack/spec': minor
'@objectstack/plugin-hono-server': patch
'@object-ui/core': patch
'@object-ui/data-objectstack': patch
'@object-ui/permissions': patch
'@object-ui/components': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-view': patch
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

feat(console): from the second company on, the record header, lists and reports show the company a record belongs to

Clause-②: yes (widening)
Metadata-protocol: added (`MePermissionsAuthenticatedResponse.hasSeveralCompanies`, an optional key of the permissions answer)
Skills-docs: none — no published skill teaches the Console's own screens; `content/docs/permissions/administrator-guide.mdx` carries it and is updated here

A record names its company in `owning_company_id`, and no screen showed it. An organization with two or more business units of kind `company` (the top one counts) now sees it as **Owning Company**. One with a single company, or none, sees and requests nothing new.

- **Record header.** The company's name stands before the stage tag. A record without a company shows nothing there.
- **Lists.** The column can be added and filtered by. It stands in no list by itself. The filter offers units of kind `company` only.
- **Reports and dashboards.** Studio offers it as a dataset dimension: one row per company, a row for records without one, and the total.
- **`GET /auth/me/permissions`** has a new optional key, `hasSeveralCompanies`. It is `true` when the caller's organization has at least two units of kind `company` and the caller may read `sys_business_unit`. It names no company and allows or refuses nothing. A server that does not send it reads as `false`.
- **No layout moves.** The fields of a default record page, the quick-look panel and a related list without declared columns stay as they are. A field group that lists `owning_company_id` shows it.
- The column stays read-only everywhere, and is not offered on an object of an external datasource, whose table has no such column.
