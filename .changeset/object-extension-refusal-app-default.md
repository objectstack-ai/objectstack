---
"@objectstack/metadata-protocol": patch
"@objectstack/cloud-connection": patch
---

fix(metadata-protocol, cloud-connection): the default-visibility refusal names the app's declared default

Clause-②: no
Metadata-protocol: none

The refusal of an `object_extension` write that would change an object's default visibility (`sharingModel`) now names the app's declared default, read the same way Setup → Access overview reads it (for example "from the app's default ('public_read_write') to 'public_read'"), instead of "the app's default (no value)". This applies at every door that refuses it: save, draft, publish of a draft, restore, delete and commit revert. The marketplace install-local refusal of a pair package that would change an object's default visibility names the app's default the same way.
