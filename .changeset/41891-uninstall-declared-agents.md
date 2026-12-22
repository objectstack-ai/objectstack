---
'@objectstack/metadata-protocol': patch
---

feat(metadata-protocol): an uninstall cleanup is handed the agents the package declared

Clause-②: yes
Metadata-protocol: none

`UninstallDeclared`, the names a package declared that every registered uninstall cleanup receives as `declared`, now types `agent?: string[]` beside `permission`. `captureUninstallDeclared` fills it from the agents the registry lists under the package (a disabled package's included) and from the package's stored `agent` rows, read just before the registry withdraws the package. Both uninstall doors call that one capture, so a cleanup that keys on the package's agents, such as an agent-binding cleanup, reads `declared.agent` from the typed contract on either door.

The member is present only when the package declared at least one agent, so a package that declared none hands its cleanups exactly the request they had before. Nothing an author can write changes.
