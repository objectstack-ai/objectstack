---
'@objectstack/spec': patch
---

feat(spec): `@objectstack/spec/browser-safe` also serves the filter AST helpers a browser first load reads

Clause-②: yes (widening)
Metadata-protocol: none

- **More names on `@objectstack/spec/browser-safe`.** It now also re-exports `parseFilterAST`, `isFilterAST` and `canonicalAstOperator`. Its built graph still links no `zod`.
- **Nothing moves away.** The filter AST array vocabulary, its folds, the detector and the lowering (`VALID_AST_OPERATORS`, `canonicalAstOperator`, `dollarFilterOperatorOf`, `isFilterAST`, `parseFilterAST`) moved, unchanged, out of `data/filter.zod.ts` into the zod-free sibling module `data/filter-ast.ts`, which `data/filter.zod.ts` re-exports. The zod schemas (`FilterConditionSchema`, `FilterArraySchema` and the rest) stay where they were. `@objectstack/spec/data` and the root entry serve every name as before, and each is the same object through both paths.
- No schema, parse, accepted value or default changes.
