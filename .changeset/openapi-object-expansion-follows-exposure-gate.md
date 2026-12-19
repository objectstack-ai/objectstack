---
'@objectstack/rest': patch
---

fix(rest): `GET /api/v1/openapi.json` documents only the data operations an object's API-exposure gate serves. The `{object}` expansion used to copy every templated `/data/{object}…` operation onto every object, so the document listed operations the server refuses at request time: 404 `OBJECT_API_DISABLED` for an object with `enable.apiEnabled: false`, and 405 `OBJECT_API_METHOD_NOT_ALLOWED` for an operation outside its effective `enable.apiMethods`. On the stock showcase that was 1,230 of 4,543 documented operations. Each object's copy now leaves out the operations the gate refuses (the same `apiAccessDenialFromEnable` verdict the data routes answer with, asked with the operation each route gates under), and a path left with no operation is not emitted. Objects without an `enable` block, and routes that ask no exposure question, are documented as before. SDKs, codegen and AI clients built from the document stop calling operations that always fail.

Clause-②: no
Metadata-protocol: none
