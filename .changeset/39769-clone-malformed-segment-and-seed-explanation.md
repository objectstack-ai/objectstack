---
'@objectstack/runtime': patch
'@objectstack/lint': patch
---

fix(runtime,lint): cloning a permission set whose name in the path is not valid URL encoding answers 400, and `os explain seed-record-key-repeated` offers no fix that is refused again

Clause-②: no
Metadata-protocol: none

- **`POST /security/permission-sets/:name/clone`, on a host built with `createHonoApp`:** a broken escape in the name, such as `%zz`, answered `500 INTERNAL_ERROR` ("URI malformed"). It answers `400 VALIDATION_ERROR` now: "The permission set name in the path is not a valid URL-encoded segment." Nothing was written in either case. A caller who is not signed in, or who may not clone, gets the same `401` or `403` as before, and a valid name is cloned as before. The standalone server never answered `500` here and is unchanged.
- **`os explain seed-record-key-repeated`:** the fix it gives for two datasets that clash was "give it the same value in both". It now says that this does not settle a masked column (`secret`, `password`) that two packages both set. That is refused whatever the values are, so one of the two packages stops setting the column, or makes its dataset `ignore`.
