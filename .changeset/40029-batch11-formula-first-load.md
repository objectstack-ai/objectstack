---
'@object-ui/app-shell': patch
'@objectstack/objectql': patch
---

perf(ui): the console's first load no longer carries `@objectstack/spec/data`, `@objectstack/spec/security` or zod through the formula engine; `current_user.can(...)` binds once its adapter loads

Clause-②: no
Metadata-protocol: none

- `celAuthoring` loaded `@objectstack/formula` with `import()` and handed the whole namespace on. The console's first load imports the same module statically, so the namespace kept every formula export on every page load. It now reads `validateExpression`, `introspectScope`, `inferExpressionType` and `ExpressionEngine` one by one, and loads `inferFormulaReturn` from `@objectstack/formula/formula-return`. Nothing the editors show changes; if that entry fails to load, the other four keep working and the currency stamp is skipped, as it is for an engine that does not offer it.
- `ExpressionProvider` binds `current_user.can(object, verb)` through `toEvalPermissions` from `@objectstack/formula/eval-permissions`, loaded with `import()` when the provider mounts. Until it lands, `can` is unbound, which is the state predicates already treat as "permissions not loaded yet" (fail closed, never an empty map). If it fails to load, the binding stays absent and the console says so once.
- `@objectstack/objectql` imports `toEvalPermissions` from `@objectstack/formula/eval-permissions`. Nothing it does changes.
