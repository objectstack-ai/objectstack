---
'@objectstack/client': patch
'@object-ui/data-objectstack': patch
'@object-ui/app-shell': patch
'@object-ui/plugin-detail': patch
---

perf(client, console): the remaining api answer schemas and the realtime event schemas load when they are needed, so `@objectstack/spec/api` leaves the console's first load

Clause-②: yes (widening)
Metadata-protocol: none

- **`@objectstack/client` realtime.** The metadata, data and bulk data event schemas load with the first subscription instead of with the SDK. The poll holds buffered events until they have loaded, so every payload is still parsed by the same schema before any callback sees it, and nothing is dropped while they load. A failed load is logged and asked for again on the next tick.
- **The data adapter.** The dropped-fields reasons and the dataset query batch limit come from `@objectstack/spec/browser-safe`. The validate-data issue schema loads only when a write answer carries warnings; if it cannot load, the warnings are skipped with a console warning and the write still succeeds.
- **Draft pins in the console.** The readers of a draft's version pin (`draftPinOf`, `publishedPinOf`, `pinOfConflict` and their wrappers) take the loaded schemas as their first parameter, from `loadDraftPinSchemas()`. Called without them, they throw a `TypeError` that names `loadDraftPinSchemas`, so no pin is ever read unchecked.
- **Package customization and record stage reads** load their answer schemas with `import()` at the parse, through the same small per-package modules that only `import()` reaches.
- No schema, parse, accepted value, default or refusal text changes.
