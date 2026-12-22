---
'@objectstack/cloud-connection': patch
---

fix(cloud-connection): the marketplace install door gives the exact way out when two installs hold one package, and its dry run says when the install will ask for a confirmation

Clause-②: no
Metadata-protocol: none

- When two installs already hold one package, the refusal (`409 MANIFEST_CONFLICT`) says which install to remove. It now names the three things that block that uninstall: a customization package of the package itself, another package that extends its objects, and an active validation rule of another package that reads a field it adds. It no longer says that a customization package of the app the package belongs to blocks it, because it does not.
- The same message now covers the case where the package that extends the objects is part of the other install: uninstall that whole install first, and install it again afterwards. When both installs are multi-package artifacts, the message says that the uninstall removes every package of that install.
- A dry run of an install whose packages are still running here, but whose install record is gone, no longer says that it is not installed. It says that the plan is against no installed version, and what the install will do. For a package installed on its own, the install compares it with the version still in force, and asks for a confirmation if it finds something to confirm. For an artifact of several packages with an id of its own, the install asks you to confirm that the upgrade could not be checked against the installed version (`installed_record_missing`).

Nothing new is accepted or refused, and the answers keep their shape.
