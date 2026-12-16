---
'@object-ui/console': patch
'@object-ui/core': patch
'@object-ui/data-objectstack': patch
'@object-ui/fields': patch
'@object-ui/plugin-designer': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-form': patch
'@object-ui/plugin-gantt': patch
'@object-ui/plugin-grid': patch
'@object-ui/plugin-list': patch
'@object-ui/plugin-view': patch
'@object-ui/types': patch
---

perf(ui): the remaining ui value imports of zod-free spec helpers read `@objectstack/spec/browser-safe`, and a lint guard keeps them there

Clause-②: no
Metadata-protocol: none

- **ui imports switched.** Every ui source file that value-imported a name `@objectstack/spec/browser-safe` serves from another spec entry (`@objectstack/spec`, `/ui`, `/data`, `/kernel`, `/shared`) now takes exactly those names from `./browser-safe`; its other spec imports stay where they were, and a declaration left holding only types became `import type`. Same objects, so no behaviour changes. The console's app shell is among them and ships in `@object-ui/console`.
- **Guard.** The ui lint config refuses such an import in ui source (tests and stories excepted). The name lists are derived from `packages/spec/src/browser-safe/index.ts` when the config loads, never copied, and a type-only import is never refused.
- No schema, parse, accepted value, default or refusal text changes.
