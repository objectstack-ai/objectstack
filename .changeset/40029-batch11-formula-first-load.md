---
'@object-ui/app-shell': patch
---

perf(ui): the metadata designers' CEL authoring reads only the five `@objectstack/formula` names it uses, so the engine's other exports and their `@objectstack/spec` parses leave the console's first load

Clause-②: no
Metadata-protocol: none

- `celAuthoring` loaded `@objectstack/formula` with `import()` and handed the whole namespace on. The console's first load imports the same module statically, so the namespace kept every formula export on every page load, `normalizeExpression` and the seed-value `isExpression` checks with their `ExpressionSchema` parse included. It now takes `validateExpression`, `introspectScope`, `inferExpressionType`, `inferFormulaReturn` and `ExpressionEngine` one by one. Nothing the editors show changes.
