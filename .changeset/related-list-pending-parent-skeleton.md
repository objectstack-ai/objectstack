---
'@object-ui/plugin-detail': patch
'@object-ui/react': patch
'@object-ui/core': patch
'@object-ui/i18n': patch
'@object-ui/app-shell': patch
---

fix(plugin-detail): a related list bound by `parentDataSource` waits with the list's skeleton, and its no-parent sentence is translated

Clause-②: yes (widening)
Metadata-protocol: none

Who sees it: every viewer of an `app` page whose `record:related_list` names its parent with `parentDataSource`, such as a members page bound to the active organization.

- While the parent is not known yet, the list draws its heading and three placeholder rows. Before, a binding filtered by `{current_org_id}` was read while the console still had no active organization, answered no row, and drew the English "No … record matches this related list's parent binding" sentence until the organization arrived.
- `FilterScopeProvider` (`@object-ui/react`) takes an optional `resolving` flag, published as `FilterTokenScope.sessionResolving` (`@object-ui/core`). The console sets it until the organization list has answered. A bound one-row read whose filter still carries a session placeholder sends nothing while it is set. Hosts that do not set it behave as before.
- The same wait applies to `record:details`, `record:highlights` and `record:quick_actions` bound by `dataSource`: they no longer show their "record not found" or empty state for a moment before a session-filtered row arrives.
- The no-parent sentence reads `element.relatedList.parentAbsent` from the bundle in every platform language. When no row answers once the session is known, it is still drawn, and a failed parent read still draws the same error panel.
