---
"@objectstack/cli": patch
"@objectstack/spec": patch
---

feat(cli): `os push` and `os pull` carry forms

Clause-②: yes (widening)
Metadata-protocol: none

A syncable package may hold forms, one file each: `forms/OBJECT.KEY.form.ts`. Before this change one form in the package, which Studio offers beside the types that were synced, stopped both commands. A form is bound to an object of the package. The plan of `os push` says when a push opens the public address of a form, which anyone can then submit without signing in, and when an address takes no more submissions. `os generate form NAME --object OBJECT --package ID` writes one. `SYNCABLE_PACKAGE_METADATA_TYPES` gains `form`, so Studio does not warn about forms in such a package any more.
