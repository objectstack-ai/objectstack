---
'@objectstack/lint': patch
---

fix(lint): `field-group-empty` counts the fields an `objectExtensions[]` entry adds to the owning object, and `os lint --explain object-field-ref-unknown` names the structured-field `$record` refusal

Clause-②: no
Metadata-protocol: none

- **Before:** an owning object that declares a field group whose only members come from an `objectExtensions[]` entry (the pattern `ObjectExtensionSchema` prescribes: the owner declares the group, each extension field opts in with `group`) got a false `field-group-empty` warning, so `os lint --strict` failed although the served form draws the group. A group's `fields` list naming an extension-added field was also reported by `field-group-member-unknown`.
- **Now:** both rules judge group membership over the fields as served, extension fields folded in. A group no field of the owner or of any extension fills still warns.
- The `os lint --explain object-field-ref-unknown` text now says a `lookupFilters[].value.$record` path is refused when its first field, or its leaf behind the hop, holds a list or an object rather than one value: a multi-valued field or a structured one (`json`, `address`, `location`, `repeater` and the like). It used to name only the multi-valued case.
