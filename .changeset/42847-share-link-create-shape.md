---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing): a malformed share-link request answers 400 and names the key, not 500

Clause-②: no
Metadata-protocol: none

`POST /api/v1/share-links` answered `500 INTERNAL` "Failed to create link" for four mistakes in the request. Each now answers `400 VALIDATION_FAILED` with a message that names the key, and still creates nothing:

- `emailAllowlist` sent as a string, or as a list holding something other than strings
- `label` longer than 200 characters
- `label` sent as an object or a list
- `recordId` sent as an object or a list

Every request that created a link before still does. An in-process caller of `ShareLinkService.createLink` gets the same refusal, where it got a `TypeError` or the engine's `ValidationError`.
