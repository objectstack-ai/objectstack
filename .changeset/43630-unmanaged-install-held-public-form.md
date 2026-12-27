---
'@objectstack/spec': minor
'@objectstack/metadata-protocol': patch
'@objectstack/cloud-connection': patch
'@objectstack/cli': patch
---

fix(metadata-protocol): an unmanaged install of a package with a public form is no longer refused whole when another form holds the form's address

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: none — a new field on the install door's answer; no metadata an author writes changes

Installing a package as an editable copy (`installMode: 'unmanaged'`) used to roll the whole install back with `409 FORM_ADDRESS_TAKEN` when a form of the package named a public link whose address another form of the deployment already held, for example the managed install of the same package. Nothing of the package was installed, and the advice in the refusal (give the form another link) could not be followed, because the form was in a built package file.

- **The copy is installed.** A copied form whose address another form holds is written without its `sharing.publicLink`; `enabled` and `allowAnonymous` stay as the package wrote them. Its author gives it an address of its own to open it.
- **A free address is kept.** A copied form whose address no other form holds keeps its link and answers at it.
- **Switched on or off.** A form holds an address while its link names it, switched on or off. So a holder that is switched off counts, and a copied form that is switched off loses a held link too: before, such a copy kept the link and the holder could no longer be switched on again.
- **Two forms of the same package over one address.** The first written keeps the link, and the others arrive without it.
- **The answer says so.** `ImportUnmanagedPackageResponseSchema` (`@objectstack/spec/api`) has a new optional `notes` array, each entry `code: 'form_public_link_removed'` with the form's `type`, `name`, `label` and the `publicLink` it did not keep. It is the same entry the duplicate answer's `notes` uses, declared once for both. Absent when nothing was changed.
- A refusal of any other cause still rolls the whole install back, as before.
- **The install door and the CLI pass it on.** `POST /api/v1/marketplace/install-local` with `installMode: 'unmanaged'` relays the import's `notes` on its answer the way it relays `strippedLocks` (absent when there are none), and `os package install --install-mode unmanaged` prints them under `Items changed`, one line each as `TYPE.NAME: CODE — LINK`.
