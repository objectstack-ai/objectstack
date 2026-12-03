---
'@object-ui/app-shell': patch
---

fix(app-shell): the ⌘K command palette finds the app's component and url navigation entries, so every Setup page can be found by its name

Clause-②: no
Metadata-protocol: none

The palette matched only object, dashboard, page and report navigation entries. Nearly every Setup page is a `component` entry (Audit Log, Recycle Bin, Positions and Permissions, Packages) or a `url` entry (Mail Delivery, Localization, Company, Authentication), so searching 邮件, 审计 or "mail" in Setup found no page.

- Such an entry is now listed under Pages, matched by the label the sidebar shows (in the viewer's language) and, for a component entry, by its `componentRef`. A `url` entry is not matched by its address.
- Only the entries the sidebar shows this member are offered: an entry hidden by its `requiredPermissions`, a capability gate or `visible` stays hidden.
- Picking one opens it where its sidebar row's link does: the component route with its params, the url entry's address, and a `_blank` url entry in a new tab.

Nothing to migrate.
