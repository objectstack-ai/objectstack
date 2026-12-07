---
'@object-ui/app-shell': patch
---

feat(account-menu): a host's own organization rows replace the built-in ones in the account menu

Clause-②: no
Metadata-protocol: none

Who sees it: a signed-in person on a deployment whose host contributes its own row into the account menu's organization section, such as the cloud control plane.

- **Before:** the built-in My Organizations and Create Organization rows, and the organization switcher, yielded only on a cloud-managed environment (`features.cloudManaged`). A host that is multi-organization but not cloud-managed, such as the cloud control plane, could add its own My Organizations into `grp_account_menu_organization`, but the menu then showed two My Organizations rows, because a contribution cannot remove the platform's rows.
- **Now:** when the served `grp_account_menu_organization` holds a row the Account app does not declare, the menu draws the host's rows only: the built-in My Organizations and Create Organization rows and the built-in organization switcher are not drawn. This is judged on the navigation as served, before the member gates, so a host row this member is not shown still replaces the built-in rows, and nothing appears and then vanishes while the host row's data read is pending. With no host row in that group, the menu is unchanged. Rows in other groups are unaffected, and no new feature flag is served.
