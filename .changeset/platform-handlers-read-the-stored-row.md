---
"@objectstack/plugin-auth": patch
"@objectstack/plugin-sharing": patch
"@objectstack/service-messaging": patch
---

fix(plugin-auth,plugin-sharing,service-messaging): the platform's handlers on its own tables act on the stored row

Clause-②: no
Metadata-protocol: none

A platform handler acts on the stored row, whatever an app's hook answers. The handlers these three packages run after a write to the platform's own tables read the row as it was stored, before and after the write. An app's hook keeps shaping what the write answers to its caller.
