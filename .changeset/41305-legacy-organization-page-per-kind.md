---
'@object-ui/app-shell': patch
---

feat(console): on a host that serves its own organization pages, a legacy member, invitation or settings address can open the page of its own kind

Clause-②: no
Metadata-protocol: none

On a cloud-managed environment and on the cloud console, the legacy organization addresses already open the host's organizations page. A host can now also say which of its pages the member, invitation and settings addresses open: it contributes a group per kind into the Account app's organization section, `grp_account_menu_organization_members`, `grp_account_menu_organization_invitations` or `grp_account_menu_organization_settings`, holding the row of that page. The first row of the group the console can open is the target, by the same rule as the organizations page: a row that leads back under `/organizations` is never taken. The bare `/organizations/:slug` counts as members, as its old index route opened members.

The page of a kind belongs to the active organization, while the legacy address names one by slug. So the kind's page is opened only when the slug names this session's active organization and the page opens in this session (a console route, a server path, or an address on this console's origin). Otherwise the person lands on the host's organizations page and picks the organization there. The console never switches the active organization to follow a slug. A legacy create request (`?create=1`) still rides on the organizations page only.

The account menu draws no row of these groups: they say where a legacy address goes, not what the menu shows. A host that declares no such group behaves exactly as before, and self-hosted deployments, which draw the legacy pages, are unchanged. No metadata key changed: the group ids are values, beside the section's other reserved ids. Nothing to migrate.

A console older than this one draws every row of the organization section, kind groups included, and takes the first openable row as the organizations page; a host that declares its organizations row before its kind groups keeps that answer right on older consoles.
