---
'@objectstack/skills': patch
---

docs(skills): the platform skill's operations reference corrects the Turso driver row and the first-admin grant check

Clause-②: no
Metadata-protocol: none

Two sentences in the operations reference were wrong. The driver table said the Turso driver is Cloud / EE only and that the CLI refuses a `libsql://` URL with `UnsupportedDriverError`; it now says `@objectstack/driver-turso` is an optional package that a `libsql://` URL loads, and that a deployment without it fails with `MissingDriverPackageError`, which names the install command. The "Setup / Studio missing" row told the reader to look for an `admin_full_access` link with `organization_id = NULL`; it now says the link is owned by the Default Organization (the organization with slug `default`, else the only one), and that an error log reading `platform-admin promotion WITHHELD` means no Default Organization was named and nothing was granted. Nothing in the platform changes.
