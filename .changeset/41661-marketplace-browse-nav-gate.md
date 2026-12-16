---
'@objectstack/cloud-connection': patch
---

fix(cloud-connection): Setup's Browse Marketplace entry is shown only to an administrator who may install

Clause-②: no
Metadata-protocol: none

The Browse Marketplace entry in Setup's Apps & AI group now requires `manage_metadata`, the capability every other way into the marketplace page already asks for: Home's Install from Marketplace button and the Add app menu, and the local install itself. Before, the entry had no requirement of its own, so an administrator holding only Setup access (an auditor, an organization administrator) saw the Apps & AI group, and the page it opened then told them they had no access. Administrators who hold `manage_metadata`, including the platform administrator, see the entry as before. Nothing an author can write changes.
