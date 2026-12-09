---
'@objectstack/metadata-protocol': patch
'@objectstack/objectql': patch
'@objectstack/spec': patch
---

fix(metadata-protocol)!: a package-less stored doc row is taken down when a late install, enable or uninstall leaves one enabled holder of its name

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (already-registered doc-bare-read-environment-entry-first) that step-19 entry declares this read's answer and is narrowed again in this change, before 19.0.0 is stable, to the holder set changing after the hydration; no key is added, removed or re-shaped and no stored row is converted -->

**BREAKING** for an environment that stores a package-less `sys_metadata` doc row under a name a package installed, enabled or left alone after the last hydration ships. No switch restores the old behaviour.

- **What a read answers.** Beside exactly one enabled holder, such a row is that holder's unserved leftover, and every read naming no package answers the holder's doc. The boot hydration already judged that; it is now judged again, inside the registry verb and for the reads each transition below names, whenever the holder set changes afterwards: a package that ships the name is installed, the one disabled holder is enabled, or one of two holders is uninstalled. The row is kept at rest, untouched.
- **FROM → TO, late install.** FROM: a row hydrated while no package held the name kept the registry's bare slot after a package shipping the name was installed, so `GET /api/v1/meta/doc/NAME`, the in-process item read and the registry's reads answered the row until the next hydration. TO: the row's entry is taken down inside the install, and `GET /api/v1/meta/doc/NAME`, the in-process item read and the registry's `getItem` and `resolveItem` answer the package's doc. The metadata facade read (`metadata.get`) does not follow a late install yet (#40488).
- **FROM → TO, late enable.** FROM: a row hydrated while its one holder was disabled was registered stamped with the disabled holder's envelope; after the enable the registry's reads served the row's text as the holder's own doc, and no hydration healed it, only a restart. TO: while every holder is disabled the row is the environment's own entry in the registry (no longer stamped as the disabled holder's doc), and the enable takes it down; the same reads and the metadata facade read then answer the holder's doc.
- **FROM → TO, uninstall of one of two holders.** FROM: the environment's entry, served first beside two holders, kept being served beside the one left. TO: the uninstall takes it down, and the same reads answer the remaining holder's doc; the metadata facade read does not follow an uninstall yet (#40488).
- **Unchanged.** A doc registered with no package and no stored row is still the environment's entry. Beside two or more enabled holders a package-less stored row is still the environment's entry. A **disable** that leaves one of two holders is not covered: until the next hydration the registry's reads still serve the row there.
- **The fix.** To keep the row's wording, save it as a declared override in the holder's paired customization package (`PACKAGE.custom`, with `overrides: { package: 'PACKAGE', basedOn: 'VERSION' }`); the reads then serve it.
- **New in `@objectstack/objectql`.** `SchemaRegistry#onPackageInstalled(listener)` tells a listener each time a package body has registered (a first install, an upgrade or a re-install), inside the registration run, and returns the unsubscribe, as `onPackageEnabled` and `onPackageUninstalled` do.
