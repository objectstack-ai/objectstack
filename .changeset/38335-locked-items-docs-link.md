---
'@objectstack/platform-objects': patch
'@objectstack/spec': patch
---

docs: the lock banner's "View docs" link opens the hand-written Locked items page

Clause-②: no
Metadata-protocol: none

The platform's locked items (the Setup, Studio and Account apps, and the identity objects such as `sys_user` and `sys_session`) now set `protection.docsUrl` to `https://objectstack.ai/docs/permissions/locked-items`. That page says what a locked item is, why the platform locks its own, and what an administrator can do instead of editing or deleting it. The `ProtectionSchema` docblock example in `@objectstack/spec` links the same page. The old address, `https://objectstack.ai/docs/references/shared/protection`, stays reachable from the items an earlier release shipped. Nothing an author can write changed.
