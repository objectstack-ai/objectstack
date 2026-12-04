---
'@objectstack/setup': patch
'@objectstack/studio': patch
---

Clause-②: no
Metadata-protocol: none

The in-product help for administrators is corrected and extended.

- **Setup overview** no longer teaches roles and a role hierarchy. It says what the product does: positions hand out permission sets and are flat, and the one hierarchy is the business-unit tree.
- **App Studio overview** no longer says an edit is a draft only its author sees until it is published. A Save is live for everyone at once; only changes the AI assistant drafts wait, on the package Overview's Pending tab.
- Three pages join the Setup manual, read by whoever may open Setup: **Going live** (`setup_go_live`: the order to set an organization up in, why a new user sees almost nothing, what a pending invitation is, what a ban does), **Who can see and do what** (`setup_access`: how access adds up, object permission against record visibility against field security, and how to find out why a record cannot be seen or edited) and **Installing and upgrading apps** (`setup_install_upgrade`: what an install adds, what an update keeps and asks to confirm, why no earlier version can be put back, what uninstall leaves). Each page marks where editions differ.

The pages are in English. The Chinese of the three new pages is not shipped yet, and the two overviews keep their earlier Chinese text until it is translated from the corrected English. `@objectstack/setup` now also exports `SETUP_GO_LIVE_DOC`, `SETUP_ACCESS_DOC` and `SETUP_INSTALL_UPGRADE_DOC`.
