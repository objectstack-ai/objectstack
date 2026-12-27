---
'@objectstack/runtime': patch
---

fix(runtime): a package id or name in the path that is not valid URL encoding answers 400, not 500

Clause-②: no
Metadata-protocol: none

A request whose path holds a broken escape, such as `GET /packages/%zz`, answered `500 INTERNAL_ERROR` ("URI malformed"), as if the server had failed. It answers `400 VALIDATION_ERROR` now, and the message says which part of the path is wrong, for example "The package id in the path is not a valid URL-encoded segment."

- **On every server:** all `/packages/:id` routes, and the commit id of `POST /packages/:id/commits/:commitId/revert`.
- **On a host built with `createHonoApp`:** `PUT /security/permission-sets/:name/adjustment`, `PUT /security/positions/:name/adjustment`, `POST /security/suggested-bindings/:id/confirm`, `/dismiss` and `/reopen`, `DELETE /share-links/:idOrToken`, and the two public routes `GET /share-links/:token/resolve` and `/messages`. The standalone server never answered 500 on these and is unchanged.

Nothing was written in either case. A caller who is not signed in, or who may not use a route, gets the same 401 or 403 as before, and a valid path is read as before.
