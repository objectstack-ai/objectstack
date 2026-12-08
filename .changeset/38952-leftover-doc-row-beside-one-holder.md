---
'@objectstack/metadata-protocol': patch
'@objectstack/spec': patch
---

fix(metadata-protocol)!: a package-less stored doc row beside one enabled holder of its name is that holder's unserved leftover, and every read naming no package answers the holder's doc

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (already-registered doc-bare-read-environment-entry-first) that step-19 entry declares this read's answer and is narrowed in this change for the stored row beside one enabled holder, before 19.0.0 is stable; no key is added, removed or re-shaped and no stored row is converted -->

**BREAKING** for an environment that stores a package-less `sys_metadata` doc row under a name exactly one enabled package ships. No switch restores the old behaviour.

- **What a read answers.** Beside exactly one enabled holder, such a row is that holder's unserved leftover (a managed doc is sealed, and a package-less row bearing a package-held name is the holder's customization, never a second item). The boot hydration no longer registers it, whether the row or the package reached the registry first, so every read naming no package answers the holder's doc under the holder's envelope: `GET /api/v1/meta/doc/NAME`, its `/layers` (`effective` and `code`) and `/published`, the in-process item read, the registry's read and the metadata facade's read. It is the answer a page, app, dataset, book or mapping row already gets.
- **FROM → TO.** FROM: after the boot hydration, in either order, the registry held the row's body in the name's bare slot stamped with the holder's envelope, so the registry's read named the row's text as the holder's doc while the HTTP doors answered the holder's own doc: one name, two docs, by reader. TO: the row is not registered, and every reader answers the holder's own doc. The row is kept at rest, untouched, and the boot report (`metadata_sealed_overlay_unserved`) names it with the remedy.
- **Unchanged.** Beside two or more enabled holders a package-less stored row is still the environment's own entry, served first by every read naming no package. A doc registered with no package and no stored row is still the environment's entry beside one or more holders. `GET /api/v1/meta/doc/NAME?package=PACKAGE` still reads that package's doc. The save and delete naming no package are refused as before.
- **The fix.** To keep the row's wording, save it as a declared override in the holder's paired customization package (`PACKAGE.custom`, with `overrides: { package: 'PACKAGE', basedOn: 'VERSION' }`); the reads then serve it. The `os migrate meta --from 18` entry `doc-bare-read-environment-entry-first` is narrowed to match.
