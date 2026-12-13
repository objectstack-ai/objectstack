---
'@object-ui/cli': patch
---

fix(cli): `objectui check` knows the `field:record-pointer` component type

Clause-②: no
Metadata-protocol: none

`@object-ui/plugin-form` now registers a `field:record-pointer` component, the face a record form draws for a `referenceVia` pointer pair. `objectui check` lists it among the component types the ObjectUI stack registers, so a schema naming `field:record-pointer` is no longer reported as an unrecognised type.
