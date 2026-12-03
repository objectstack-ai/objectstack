---
'@objectstack/platform-objects': patch
---

Setup's retired group ids, the ids that replaced them, and what a package that still names an old id should change

Clause-②: no
Metadata-protocol: none

Setup's navigation was regrouped into ten groups (#39050). Every group id was replaced. Each retired id now lives only in the `renamedFrom` list of the group that took it over:

| Retired group id | Takes it over now |
|:--|:--|
| `group_people_org` | `group_users_org` (Users & Organization) |
| `group_access_control` | `group_access_sharing` (Access & Sharing) |
| `group_apps` | `group_apps_ai` (Apps & AI) |
| `group_approvals` | `group_routing_approvals` (Routing & Approvals) |
| `group_diagnostics` | `group_audit_data` (Audit & Data) |
| `group_configuration` | `group_company` (Company Settings) |
| `group_integrations` | `group_integrations_dev` (Integrations & Developer) |
| `group_advanced` | `group_integrations_dev` (Integrations & Developer) |
| `group_overview` | none: its one entry, System Overview, is pinned above the groups |

`group_currency_units` (Currency & Units), `group_notifications` (Notifications) and `group_login_security` (Login & Security) are new and replace no old id.

**If your package contributes Setup entries.** A `navigationContributions[]` entry whose `group` names a retired id still works. Its items land in the group that took the id over, and you get a `nav_contribution_group_renamed` warning (the `NAV_CONTRIBUTION_GROUP_RENAMED` code of `@objectstack/objectql`). The server logs it at `warn`, and `os build` and `os validate` report it when your package and the Setup app are built together. The warning names your package, its items, the retired id and the group that received them, and says "The retired id is accepted only as an alias." Its fix tells you to change the contribution's `group` from the retired id to the new one, for example from `group_integrations` to `group_integrations_dev`. Make that change. The warning goes away, and your entries no longer depend on the alias.

A contribution that names `group_overview` gets no alias. Its items go to Setup's top level with the `nav_contribution_group_missing` warning, and they lose the `manage_platform_settings` gate that group carried. Name one of the ten groups, and put the gate on the item if it needs one.

A translation bundle keyed by an old group id (`apps.setup.navigation.ID.label`) labels nothing any more. Key it by the new id.

The product docs now use the current group and entry names in their Setup paths, for example **Setup → Login & Security → Sign-in Methods** (formerly Setup → Authentication) and **Setup → Integrations & Developer → Datasources** (formerly Setup → Integrations → Datasources).
