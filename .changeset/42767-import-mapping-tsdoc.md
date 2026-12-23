---
'@objectstack/spec': patch
---

docs(spec): the `ImportFieldMappingSchema` type documentation names the function that applies a transform

Clause-②: no
Metadata-protocol: none

The TSDoc sent a reader to `packages/rest/src/import-mapping.ts` for the row by row application of `fieldMapping[].transform`. That loop is `applyMappingToRows` in `packages/core/src/utils/import-mapping.ts`. The text now names it, and says that the `javascript` transform is refused by the import door and by both job pulls, connector and datasource. No schema and no behaviour changes.
