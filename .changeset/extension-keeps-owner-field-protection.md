---
'@objectstack/objectql': minor
---

fix(objectql)!: an object extension that declares an owner's field again keeps what protects the field

Clause-②: no (narrowing)
Metadata-protocol: semantic
Skills-docs: updated here — `content/docs/data-modeling/object-extensions.mdx`; no skill teaches replacing an owner's field, the data skill sends authors to `fieldPatches`

<!-- adr-0087: not-required (no-migration-prescription) no authorable key is added, removed or re-shaped, every extension still parses and no stored row is converted; what moves is which declaration of a protecting key is served, and an author who wants the field open changes it in the package that owns it -->

**BREAKING** for a package whose extension declares, in `fields`, a field the object's owner declares, and leaves out or changes one of the keys below. The owner's now stands, on every object. No switch turns this off.

- **`internal`, `hidden`, `readonly`:** `true` on the owner's field stays `true`.
- **`readonlyWhen`:** the owner's condition stays. `readonly: true` of the extension's own is served beside it.
- **`type`:** the owner's `secret` or `password` type stays.
- **`requiredPermissions`, `maskingRule`:** the owner's stand, together. Capabilities the extension names are added to the owner's, and a caller needs them all. An extension does not add a mask to a field its owner gates by capability alone, or a capability to a field its owner only masks.

That is the complete list. Unchanged: every other key is served as the extension declares it, an extension may add any of these protections to a field whose owner declares none, a field an extension adds itself is its own, and nothing is refused. The boot log line that names a redeclared field now lists the keys kept from the owner.

No extension has to be rewritten. `fieldPatches` stays the way to relabel an owner's field, and a field of your own under a new name the way to store or show something the owner's does not allow.
