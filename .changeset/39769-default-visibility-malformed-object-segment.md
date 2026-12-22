---
'@objectstack/runtime': patch
---

fix(runtime): the object default visibility door answers a malformed object name in the path with 400, not 500

Clause-②: no
Metadata-protocol: none

On a host built with `createHonoApp`, `GET` and `PUT /security/object-default-visibility/:object` answered `500 INTERNAL_ERROR` ("URI malformed") when the object name in the path was not valid percent-encoding, such as `%zz` or `100%`. They answer `400 VALIDATION_ERROR` now, and the message says the object name in the path is not valid. Nothing was saved in either case. The standalone server never answered 500 here: it reads such a name as it is written and answers 404, as before.
