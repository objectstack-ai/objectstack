---
'@object-ui/types': patch
---

fix(types)!: `@object-ui/types` no longer re-exports `ActionLocationSchema`; import it from `@objectstack/spec/ui`

Clause-②: no (narrowing) — removes one published `@object-ui/types` export, `ActionLocationSchema`, a re-export of `@objectstack/spec/ui`'s schema; no metadata key is added or narrowed
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) Only a re-export leaves @object-ui/types: ActionLocationSchema itself stays published by @objectstack/spec/ui unchanged, so no spec key, accepted value, metadata type or stored shape changes and there is nothing for objectstack migrate meta to rewrite; runtime-export-retired does not apply because the retired name is a re-export of a spec Zod schema that is not retired. The compiler names the one-line import fix. -->

Nothing in the console read `ActionLocationSchema` through `@object-ui/types`, yet that one re-export kept the whole `@objectstack/spec/ui` schema graph (about 110 KB gzip) on the console's first load. It is removed (ruling 7768968688 on objectstack#40029, which overrides objectui#2561 decision (a) for this one name). `ACTION_LOCATIONS` and the `ActionLocation` type stay, unchanged.

**BREAKING** for code that imported `ActionLocationSchema` from `@object-ui/types`. No metadata changes.

- FROM `ActionLocationSchema` from `@object-ui/types` TO `ActionLocationSchema` from `@objectstack/spec/ui`. It is the same schema object, so every parse and every message is unchanged.
