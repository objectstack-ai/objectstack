---
'@objectstack/metadata-protocol': patch
'@objectstack/cloud-connection': patch
'@object-ui/app-shell': patch
---

feat(metadata-protocol): the write that ends a flow's short address says so

Clause-②: yes (widening)
Metadata-protocol: none

- Two packages of different namespaces may each hold a flow of one name. From then on a call that names only the flow is refused `409`, and each flow answers at its namespace address. The write that brought the second flow used to answer as if nothing had changed. Now it answers one `warning` in `advisories`, rule `flow-bare-address-ended`: which flow, whether posts from outside start it, and the address left for each holder. The write still succeeds.
- It is said by a save that is live at once, a publish (one draft, or a package's drafts), a restore of one version, the revert of a publish, and an install from a file or the marketplace. An install as an editable copy never ends one: it is refused when a name is taken. Saving a draft says nothing, and neither does a later write over a name that is already shared.
- The console shows it after a save and a publish as it shows the other findings, and now also in the result of an install: on the Marketplace page, on a package's page, and after Import under Installed Apps.
- Enabling a package again, duplicating one, moving a flow into one (`POST /api/v1/packages/:id/move-in`) and `POST /api/v1/packages` can end an address too. Their answers have no `advisories`, so they do not say it yet.
- `@objectstack/metadata-protocol` exports `captureFlowBareAddresses`, which the install doors use.
