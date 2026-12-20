---
'@objectstack/metadata-protocol': patch
'@objectstack/objectql': patch
'@objectstack/spec': patch
---

fix(metadata-protocol)!: a package-less stored doc, app, page, dataset, book or mapping row answers, right after any install, enable, disable or uninstall, what it answers after a restart

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: registered packageless-row-holder-set-change-answers-as-hydration -->

**BREAKING** for an environment that stores a package-less `sys_metadata` row of a doc, app, page, dataset, book or mapping under a name whose holders change after the last hydration. No switch restores the old behaviour, and nothing in a project changes.

The boot hydration judges such a row once, against the packages holding its name. That judgment is now made again inside every registry verb that changes the holders (an install, an enable, a disable or an uninstall), by the same rule, so every read that names no package answers right after the verb what it answers after the next restart. The stored row is kept at rest, untouched.

- **FROM → TO, a doc beside one of two holders disabled.** FROM: the doors answered the remaining holder's doc, while the registry's `getItem` and `resolveItem` answered the row until the next hydration. TO: they answer the remaining holder's doc too.
- **FROM → TO, a doc row declined beside its one holder, then a second holder installed or enabled.** FROM: `GET /api/v1/meta/doc/NAME` and the in-process item read answered `409 RESOURCE_CONFLICT` naming both holders until the next hydration. TO: every read naming no package answers the environment's row, as beside two holders after a restart; a later uninstall or disable that leaves one holder takes it down again.
- **FROM → TO, that one holder uninstalled.** FROM: the registry's `getItem` and `resolveItem` answered nothing. TO: they answer the environment's row, as the doors did.
- **FROM → TO, that one holder disabled.** FROM: the registry's `getItem` and `resolveItem` answered the disabled holder's doc. TO: they answer the row as the environment's own entry (a disabled package holds no name, ADR-0150 D3). The read doors still withhold the row with its disabled holder: `404` on HTTP and the withheld envelope in process, as after a restart.
- **FROM → TO, an app, page, dataset, book or mapping row hydrated while no package shipped its name, then a package that ships it installed.** FROM: `GET /api/v1/meta/TYPE/NAME` and the in-process item read served the row's body under the package's envelope (`packageId`, `_provenance: 'package'`) until the next hydration. TO: they answer the package's own item; the row is that package's unserved customization. After that package's uninstall, the registry's `getItem` answers the row again, where it answered nothing.
- **To keep the row's wording beside a holder:** save it as a declared override in the holder's paired customization package (`PACKAGE.custom`, with `overrides: { package: 'PACKAGE', basedOn: 'VERSION' }`).
- **New in `@objectstack/objectql`.** `SchemaRegistry#onPackageDisabled(listener)` tells a listener each time `disablePackage` switches an enabled package off (never for one already disabled), after its served folds are dropped, and returns the unsubscribe, as `onPackageEnabled` does. A throwing listener does not refuse the disable; it is logged at `error`.
