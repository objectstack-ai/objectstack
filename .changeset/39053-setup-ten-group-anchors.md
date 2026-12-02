---
'@objectstack/spec': minor
'@objectstack/objectql': minor
'@objectstack/platform-objects': minor
'@objectstack/cli': patch
'@objectstack/runtime': patch
'@object-ui/types': patch
---

feat(setup): Setup navigation gets ten group anchors; a nav group's `renamedFrom` keeps retired ids working

Clause-②: yes (widening)
Metadata-protocol: added

**New key: `renamedFrom` on a group nav item** (`GroupNavItemSchema`, optional, a list of nav ids). It names the group ids the group replaced. A `navigationContributions[]` entry whose `group` names one of them lands in that group instead of the app's top level. The merge looks for an exact group id first and reads `renamedFrom` only when none matches. The app's own parse refuses an entry that is the group's own id, repeats in the list, is an id another entry of the app still declares, or is claimed by a second group, and refuses the key on a group inside `areas[].navigation`, where no contribution is merged. Nothing changes for an app that does not write the key. `@objectstack/spec/ui` exports the check, `checkAppNavGroupRenamedFrom`, and `@object-ui/types`' `AppComponentSchema` chains it and accepts `renamedFrom` on a navigation item, so objectui's validator judges the key as the publish door does instead of dropping it.

**New warning: `nav_contribution_group_renamed`.** A contribution that names a retired id is logged at `warn` by the runtime and reported by `os build` and `os validate` under its own headline. The message names the package, the retired id and the group that took it over; the fix is to change the contribution's `group` to the new id. It is not a relocation, so the published relocation surface keeps its contract: `NavContributionGroupDiagnostic`, `checkNavContributionGroups()` and `SchemaRegistry#getAppNavDiagnostics()` are unchanged and never carry it (a group id that resolves through `renamedFrom` is not reported there). `@objectstack/objectql` adds `checkNavContributionGroupRenames()` (the compile-time notices, `NavContributionGroupRenamedDiagnostic[]`), `resolveNavGroup()`, `navContributionGroupRenamedDiagnostic()`, `NAV_CONTRIBUTION_GROUP_RENAMED`, and the `NavContributionGroupRenamedDiagnostic` / `NavContributionGroupFinding` (either finding) / `NavGroupResolution` types; `findNavGroup()` now also finds a group through its `renamedFrom`, and `formatNavContributionGroupDiagnostic()` accepts either finding.

**Setup's anchors.** The System Overview dashboard is pinned above the groups. The groups, in order: `group_users_org`, `group_access_sharing`, `group_apps_ai`, `group_routing_approvals`, `group_audit_data` (expanded), then `group_company`, `group_currency_units`, `group_notifications`, `group_login_security`, `group_integrations_dev` (collapsed), labelled in all 11 Setup locales. Each group that replaced an old anchor lists it in `renamedFrom`, so every existing contribution still lands in the right place, with the warning above. `group_overview` has no successor: a contribution still naming it is appended at the top level with the `nav_contribution_group_missing` warning, and it loses the `manage_platform_settings` gate that group carried. In this repository that is `@objectstack/mcp`'s "Connect an AI Assistant" entry (`nav_connect_agent`, no gate of its own): until its contribution moves to a new anchor it shows at Setup's top level to everyone who can open Setup, not only to holders of `manage_platform_settings`. The page itself was already open to every user through the Account app.

**What a package author does.** If your package contributes into Setup, change `group` to the new id named in the warning: `group_people_org` → `group_users_org`, `group_access_control` → `group_access_sharing`, `group_apps` → `group_apps_ai`, `group_approvals` → `group_routing_approvals`, `group_diagnostics` → `group_audit_data`, `group_configuration` → `group_company`, `group_integrations` and `group_advanced` → `group_integrations_dev`. A translation bundle keyed by an old group id (`apps.setup.navigation.<id>`) no longer labels anything; key it by the new id.
