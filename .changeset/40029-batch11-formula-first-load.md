---
'@object-ui/app-shell': patch
'@objectstack/objectql': patch
'@object-ui/console': patch
---

perf(ui): the console's first load no longer carries `@objectstack/spec/data`, `@objectstack/spec/security` or zod through the formula engine; `current_user.can(...)` waits for its adapter instead of answering from an unbound scope

Clause-②: no
Metadata-protocol: none

- `celAuthoring` loaded `@objectstack/formula` with `import()` and handed the whole namespace on. The console's first load imports the same module statically, so the namespace kept every formula export on every page load. It now reads `validateExpression`, `introspectScope`, `inferExpressionType` and `ExpressionEngine` one by one, and loads `inferFormulaReturn` from `@objectstack/formula/formula-return`. Nothing the editors show changes; if that entry fails to load, the other four keep working, the currency stamp is skipped (as it is for an engine that does not offer it), and the console says so once.
- `ExpressionProvider` binds `current_user.can(object, verb)` and `hasCapability(name)` through `toEvalPermissions` from `@objectstack/formula/eval-permissions`, loaded with `import()`. The console starts that load at boot (`loadEvalPermissionsAdapter`, exported by `@object-ui/app-shell`). The console holds its shell behind the permissions loading fallback until the adapter has landed too (`EvalPermissionsAdapterGate`, exported by `@object-ui/app-shell`, mounted directly under `MePermissionsProvider`), so no gate is withheld, opened or reported in that window; a failed load shows the error splash with its Retry, and is loaded again by that Retry or by the next mount. A mount with no such gate suspends to the nearest `<Suspense>` while a binding is owed, and throws a failed load to the nearest error boundary. With no permissions answer to bind, nothing waits.
- `@objectstack/objectql` imports `toEvalPermissions` from `@objectstack/formula/eval-permissions`. Nothing it does changes.
