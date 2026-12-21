---
'@objectstack/metadata-core': patch
'@objectstack/rest': patch
'@objectstack/runtime': patch
---

fix(rest, runtime): a caller who cannot read a field does not receive its name from an object_extension read

Clause-②: no
Metadata-protocol: none

A caller who cannot read a field does not receive its name from an `object_extension` read, as with the object document (ADR-0106 D1). Each name an extension item carries is judged against the caller's readable fields on the object it belongs to: the extended object for the fields the extension adds or patches, its rules, field groups and field placements; the list's child object for the `columns` of a list placement or a `relatedLists` entry. Where the caller's readable fields on that object cannot be determined, the names are withheld.

The `/meta` item chain both transports share (the runtime item read, and the REST read when it is not served from the shared item cache), the list, the `/layers` read and the runtime `/published` read apply it. A caller who can read every field is served the item unchanged, and so is a caller exempt from field projection (a metadata author). `applyObjectExtensionMask` and `relateObjectExtensionMaskPosture` (`@objectstack/metadata-core`) and `projectMetaObjectExtensionItem` (`@objectstack/rest`) are new exports.
