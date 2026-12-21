---
'@objectstack/metadata-core': patch
'@objectstack/rest': patch
'@objectstack/runtime': patch
---

fix(rest, runtime): an object_extension read follows the read of the object it extends

Clause-②: yes (widening)
Metadata-protocol: none

An `object_extension` item is served only to a caller the extended object's own read serves (ADR-0106, the object-level read rule). For a caller the object read answers as a name that names no object, every `/meta` read of an extension of that object answers the same way, on both transports: the item read (whether or not it is served from the shared item cache) answers as a name with nothing behind it, the list leaves the extension out, the `/layers` read answers as absent, and the `/published` read answers as a name with nothing published. The decision is the object read's own, so a caller it admits is served the extension as before, shaped by the per-caller field-name rule; a caller exempt from field projection (a metadata author) is served it unchanged; an object read decision that cannot be evaluated is answered as the field-visibility fault, never the item.

The validator of a projected `object_extension` read now changes whenever its served body does: list and `relatedLists` columns the projection removes for every projected caller (an entry naming no child, `columns` that is not a list, a column that is not a string) enter the fingerprint folded into the validator, so such a body is never handed the stored validator. `applyObjectExtensionMask` (`@objectstack/metadata-core`) answers `hidden: true` for a hidden posture, and `projectMetaObjectExtensionForCaller` / `projectMetaObjectExtensionItem` (`@objectstack/rest`) answer `withhold` for it. Both are public-surface widenings: `MetaObjectExtensionProjection` (the return type of those two `@objectstack/rest` root exports) gains a `withhold` member, and `ObjectExtensionMaskResult` (`@objectstack/metadata-core` root, via `export *`) gains a required `hidden` field.
