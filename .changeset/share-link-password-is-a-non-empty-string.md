---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing)!: a password sent when a share link is created is a non-empty string, or no link is created

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or public export changes, and no stored row is rewritten; what narrows is the request body of the share-link create door -->

**BREAKING** accept-set narrowing of `POST /api/v1/share-links` and of `ShareLinkService.createLink`. A `password` that is present must be a non-empty string. Any other value, an empty string included, is refused with `400 VALIDATION_FAILED` and no link is created. Leave `password` out, or send `null`, for a link without one. The share dialog in the Console already sends it that way.
