---
'@object-ui/react': patch
---

fix(react)!: `judgeElementApiDataSource` is retired; judge an API binding with `judgeElementApiDataSourceWith`, handing in the schema

Clause-②: no (narrowing) — removes one published `@object-ui/react` export, `judgeElementApiDataSource`; `judgeElementApiDataSourceWith` gives the same verdict with the schema handed in; no metadata key is added or narrowed
Metadata-protocol: none

<!-- adr-0087: not-required (runtime-export-retired @object-ui/react#judgeElementApiDataSource) A renderer helper with no metadata surface of its own: it judged a page element's API binding with the spec's ElementApiDataSourceSchema, which is unchanged; no stored row and no authored key reads the helper, so there is nothing for objectstack migrate meta to rewrite; the compiler carries the break. -->

Nothing in the console called `judgeElementApiDataSource` any more, yet its static import of `ElementApiDataSourceSchema` alone kept the whole `@objectstack/spec/ui` schema graph (about 110 KB gzip) on the console's first load (ruling 7768968688 on objectstack#40029). `judgeElementApiDataSourceWith` answers the same verdict, from the same schema, with the schema handed in, so the schema can be loaded on demand. `useElementApiDataSource` reads it that way.

**BREAKING** for code that called `judgeElementApiDataSource` from `@object-ui/react`. No metadata changes.

- FROM `judgeElementApiDataSource(value)` TO `judgeElementApiDataSourceWith(await loadSpecUiRenderSchemas(), value)`, both from `@object-ui/react`. In a render, read the schemas with `useSpecUiRenderSchemas()` instead of awaiting them; code that already imports `ElementApiDataSourceSchema` from `@objectstack/spec/ui` can hand in `{ ElementApiDataSourceSchema }`.
