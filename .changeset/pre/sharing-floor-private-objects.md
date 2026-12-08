---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing)!: SharingServicePlugin has no `enforce` option

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (runtime-interface-only packages/plugins/plugin-sharing/src/sharing-plugin.ts#SharingPluginOptions) No authorable key, accepted value or metadata type changes, and every metadata document that parsed before parses the same. What moves is a plugin constructor's options interface, which no metadata reads, and which compositions boot: no stored row or authored value has to be rewritten. -->

**BREAKING — upgrade note.** `SharingServicePlugin` has no `enforce` option. Its enforcement middleware and sharing-rule hooks are always installed; the share-link service is registered as before.

What to do:

- `new SharingServicePlugin({ enforce: false })` → `new SharingServicePlugin()`. Remove the key: it no longer compiles.

A kernel that composes `SecurityPlugin` mounts `SharingServicePlugin` beside it; the `@objectstack/plugin-security` entry of this release states that rule and who moves.
