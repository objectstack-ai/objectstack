---
'@object-ui/app-shell': patch
'@objectstack/objectql': patch
'@object-ui/console': patch
---

perf(ui): the console's first load no longer carries `@objectstack/spec/data`, `@objectstack/spec/security` or zod through the formula engine; `current_user.can(...)` waits for its adapter instead of answering from an unbound scope

Clause-②: no
Metadata-protocol: none

- `celAuthoring` loaded `@objectstack/formula` with `import()` and handed the whole namespace on. The console's first load imports the same module statically, so the namespace kept every formula export on every page load. It now reads `validateExpression`, `introspectScope`, `inferExpressionType` and `ExpressionEngine` one by one, and loads `inferFormulaReturn` from `@objectstack/formula/formula-return`. Nothing the editors show changes; if that entry fails to load, the other four keep working, the currency stamp is skipped (as it is for an engine that does not offer it), and the console says so once.
- `ExpressionProvider` binds `current_user.can(object, verb)` and `hasCapability(name)` through `toEvalPermissions` from `@objectstack/formula/eval-permissions`, loaded with `import()`. The console starts that load at boot (`loadEvalPermissionsAdapter`, exported by `@object-ui/app-shell`). Once the permissions answer has loaded, a render that reads the binding before the adapter has landed suspends to the nearest `<Suspense>` instead of evaluating gates against a scope that cannot answer them, so no gate is withheld, opened or reported in that window. A failed load is reported and shown by the nearest error boundary, and the next render loads it again. With no permissions answer to bind, nothing waits.
- `@objectstack/objectql` imports `toEvalPermissions` from `@objectstack/formula/eval-permissions`. Nothing it does changes.
