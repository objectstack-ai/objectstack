---
'@objectstack/cloud-connection': patch
'@object-ui/i18n': patch
---

feat(cloud-connection, console): the marketplace listing shows a package the environment holds as an unmanaged copy as installed

Clause-②: yes
Metadata-protocol: none

Who sees it: an administrator of a hosted environment who opens the marketplace listing of a package the environment already holds as an unmanaged copy (for example, the starter app a new workspace installs on its first open).

- **Before:** the listing read as if the package were not installed: the managed / unmanaged choice and an "Install to cloud…" button, whose install could only be refused (`Package '…-copy' already exists`).
- **Now:** the listing says "Installed as a copy", names the copy's base, and offers the copy's app (when the environment serves one) instead of the choice and the button. A managed installation shows as before.
- `GET /api/v1/cloud-connection/installation` takes an optional `manifest_id` beside `package_id`. When the control plane holds no installation of the package, it asks the environment's install-local door for a copy of it (read by `manifest_id`, else `package_id`) and, when one is held, answers `{ installed: true, installMode: 'unmanaged', copy: { packageId, version? } }`. A managed installation answers as before, with neither key.
- A copy counts as held only while its base is still installed and writable, and is still the base the copy landed as. A copy made before the door kept its record of copies is not shown.
