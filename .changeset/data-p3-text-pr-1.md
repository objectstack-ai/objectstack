---
'@objectstack/spec': patch
---

docs(spec): the dashboard filter default, the settings lock flag and the import transform lists say what the platform accepts today

Clause-②: no
Metadata-protocol: none

Text only: no schema shape, accepted value or behaviour changes.

- **`globalFilters[].defaultValue`.** The description (shipped in the JSON schema and the reference page) now names every default a non-date filter takes: a literal, a context token (`{current_user_id}`, `{current_org_id}`), a date macro such as `{today}`, or the week key `{current_iso_week}`. Each placeholder resolves each time the dashboard opens and shows resolved in the filter bar, editable. `{record_id}` and an unknown placeholder are refused by the lint rule `filter-token-unknown` at `os validate` / `os build`; through the Studio or MCP publish door the widgets' query refuses them (400: `FILTER_TOKEN_UNKNOWN`, or `FILTER_TOKEN_UNRESOLVED` for `{record_id}`). It used to name only the week key, so a "my records" default looked disallowed.
- **`globalFilters[].field` TSDoc.** A dataset query answers the dataset's declared members only. The cube door `POST /analytics/query` still serves an own field of an object no cube is configured over as an ad-hoc dimension.
- **`ResolvedSettingValue.locked` TSDoc.** A value is locked by an environment override, by a stored global or tenant row whose lock is set, or by a value recorded in the database (today the recorded home currency). It used to say a locked value always came from the environment.
- **Import transforms.** The `javascript` build refusal's prescription and the removed `FieldMapping.transform` guidance now list `trim`, `uppercase` and `lowercase` among the transforms the import path runs.
