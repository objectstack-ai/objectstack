---
'@objectstack/spec': minor
'@objectstack/plugin-auth': minor
'@objectstack/platform-objects': minor
'@object-ui/auth': minor
'@object-ui/app-shell': minor
---

feat(account-menu): a host that serves its own organization entries says so with `features.hostOrganizationMenu`, and the built-in organization rows and switcher yield

Clause-②: yes (widening)
Metadata-protocol: added

Who sees it: a signed-in person on a deployment whose host sets the new option, such as the cloud control plane. Every other deployment is unchanged.

- **Before:** the account menu's built-in My Organizations and Create Organization rows, and its organization switcher, yielded only on a cloud-managed environment (`features.cloudManaged`). A host that is multi-organization but not cloud-managed, such as the cloud control plane, could contribute its own My Organizations into `grp_account_menu_organization`, but the menu then showed two, because a contribution cannot remove the platform's rows.
- **Now:** the host option `AuthManagerOptions.hostOrganizationMenu` (plugin-auth) is served as `features.hostOrganizationMenu` on `/auth/config`. It is always a boolean, `false` unless the host sets it. While it is `true`, the Account app's built-in organization rows are not drawn: their `visible` gains `&& features.hostOrganizationMenu != true`. The menu's built-in organization switcher is not drawn either. The rows the host contributes into `grp_account_menu_organization` are the section.
- **Package metadata cannot set it.** A package that contributes a row into `grp_account_menu_organization` still only adds it beside the built-in rows, as #39901 states.
- **Added:** `hostOrganizationMenu` joins the public feature-flag registry (surface `shell`, hide-when-on). So `requiresFeature` on an action, a param or a field group now accepts `hostOrganizationMenu`, and `AuthFeaturesConfigSchema` declares the key.
- **Release together:** the built-in organization rows fail closed when `/auth/config` does not carry the key, because a predicate naming an absent `features` key withholds the row. Ship `@objectstack/plugin-auth` and `@objectstack/platform-objects` in the same release, as the fixed version group already does.
