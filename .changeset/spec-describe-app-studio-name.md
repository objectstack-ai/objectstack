---
'@objectstack/spec': patch
---

Clause-②: no
Metadata-protocol: none

Schema descriptions in `@objectstack/spec` now call the authoring surface by its name, App Studio, where 43 lines in 16 `*.zod.ts` files still said the retired "Studio" (ADR-0084, 2026-11-26 amendment, decision 2). The generated JSON schema and reference docs carry the new wording. Only prose changes: no key, type name, identifier or `/studio` address moves, and nothing a metadata author writes is accepted or refused differently.
