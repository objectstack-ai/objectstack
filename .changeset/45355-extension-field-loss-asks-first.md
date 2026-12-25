---
'@objectstack/metadata-protocol': patch
'@objectstack/cloud-connection': patch
'@objectstack/spec': patch
'@object-ui/app-shell': patch
---

fix(metadata-protocol)!: a save that removes or retypes a live field of an object extension asks first, as an object save does

Clause-②: yes (narrowing: a save of an object_extension that removes or retypes a live field is refused 409 DESTRUCTIVE_CHANGE without `force`)
Metadata-protocol: none
Skills-docs: none — no published skill describes this refusal

**BREAKING** A field added to an installed app's object is stored in the `object_extension` of the app's paired package. A write that left such a field out, or changed its type, was stored without a word, and the field's values were no longer served. It now answers `409 DESTRUCTIVE_CHANGE` with the same `issues` an object save gives, the items that still show the field included. This holds for `PUT /meta/object_extension/:name`, the runtime dispatcher, the metadata authoring tools of MCP, and draft saves.

- The save is compared with the live extension the same package holds, never with the merged object. A field the app itself or another package still declares with the same type is not a loss.
- Only a removed field and a changed type are asked about. A save that loses neither answers as before.
- To go ahead over REST, send the same save with `?force=true`. The dispatcher and MCP accept no `force`, as for an object.
- Duplicating a package again into a package that holds its own extension of the same object reports such an extension in `failed[]` and leaves the held one as it is, as it does for an object. That door accepts no `force`: duplicate into another package, or reconcile the held extension first.
- Studio asks the person before the Save of an installed app's object, and now sends `force` when they agree, so they are asked once.
- Installing a paired customization package or the organization customization package is not asked, as before: the file replaces the extensions the package holds.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes, and no stored row is rewritten; what narrows is the save door's answer to an extension save that loses a live field, which the same save with `force` still makes -->
