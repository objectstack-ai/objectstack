---
'@objectstack/formula': patch
---

perf(formula)!: `toEvalPermissions` and `inferFormulaReturn` move to their own entries, `@objectstack/formula/eval-permissions` and `@objectstack/formula/formula-return`, so the main entry no longer reaches `@objectstack/spec/data` or `@objectstack/spec/security`

Clause-②: yes (narrowing) — adds two published subpath entries, `@objectstack/formula/eval-permissions` and `@objectstack/formula/formula-return`, and removes the two functions they serve from the main entry, with no re-export; no metadata key is added or narrowed
Metadata-protocol: none

<!-- adr-0087: not-required (runtime-export-retired @objectstack/formula#toEvalPermissions @objectstack/formula#inferFormulaReturn) Two engine helpers move to subpath entries of the same package, unchanged: toEvalPermissions adapts the /auth/me/permissions objects map for evaluation and inferFormulaReturn computes the declaration authoring stamps on a formula field. Neither is an authored key, a stored shape or a metadata type, and no stored row names either, so there is nothing for objectstack migrate meta to rewrite; the compiler names the one-line import fix. -->

The main entry imported `EffectiveObjectPermissionSchema` from `@objectstack/spec/security` (for `toEvalPermissions`) and `CurrencyConfigSchema` from `@objectstack/spec/data` (for `inferFormulaReturn`). A console that loads the formula engine on its first page load kept both schema graphs and zod with them, even where neither function ran: the import edge alone held them (objectstack#40029, ruling 7790886204). Each function now has its own entry, and the main entry's only spec reads are `@objectstack/spec/browser-safe` and the root `ExpressionSchema`. The three entries share one built engine chunk, so `ExpressionEngine`, `validateExpression` and the rest behave the same whichever entry loaded them. Both functions behave exactly as before. The types `EvalPermissions`, `EvalSystemPermissions`, `FormulaReturnDeclaration` and `FormulaSourceField` stay on the main entry.

**BREAKING** for code that imported `toEvalPermissions` or `inferFormulaReturn` from `@objectstack/formula`. No metadata changes.

- FROM `toEvalPermissions` TO the same function imported from `@objectstack/formula/eval-permissions`: `import { toEvalPermissions } from '@objectstack/formula/eval-permissions'`
- FROM `inferFormulaReturn` TO the same function imported from `@objectstack/formula/formula-return`: `import { inferFormulaReturn } from '@objectstack/formula/formula-return'`
