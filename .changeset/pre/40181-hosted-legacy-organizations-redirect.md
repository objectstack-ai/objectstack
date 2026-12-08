---
'@object-ui/app-shell': patch
---

feat(console): on a host that serves its own organization entries, the legacy organization pages send the person to the host's organizations page

Clause-②: no
Metadata-protocol: none

- **Hosted only.** Where the served `features.cloudManaged` or `features.hostOrganizationMenu` is on, `/organizations` and `/organizations/:slug` (members, invitations, settings) draw none of the legacy layout: after a splash they go to the first row the served Account app carries in its organization section (`grp_account_menu_organization`) that is not one of the built-in My Organizations / Create Organization rows, opened as the account menu opens it. An absolute address or a server path is a document load; a console path is a router hop. The console names no host page: the host's own row is the answer, so no new metadata key and no setting.
- **Every caller follows.** Sign-in and register with no organization, a declined invitation and the shell's no-organization redirect all go to `/organizations`, so they end on the host's page too.
- **No loop.** The shell's organization gate lets the host's page through without an active organization, as it let the legacy list through. A row that points back under `/organizations` is never taken.
- **Self-hosted unchanged.** With neither flag on, and on a host that contributes no row, the legacy pages draw as before, after the served features answer.
- `/organizations?create=1` lands on the host's page; opening its create dialog from the address is not part of this change.
