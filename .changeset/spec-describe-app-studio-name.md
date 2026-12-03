---
'@objectstack/spec': patch
---

Clause-②: no
Metadata-protocol: none

Text in `@objectstack/spec` now calls the authoring surface by its name, App Studio, where 39 lines in 15 `*.zod.ts` files still said the retired "Studio" (ADR-0084, 2026-11-26 amendment, decision 2). 28 are schema descriptions. 10 are the sentences of parse refusals and unknown-key guidance, so a tool that matches refusal text sees new wording: the `history` refusal (`data/object.zod.ts`), the `viewItems` refusal (`stack.zod.ts`), the unknown-key guidance of `studio/plugin.zod.ts`, the retired-key messages of `system/email-template.zod.ts`, and guidance in `ui/app.zod.ts` and `ui/view.zod.ts`. One is the description of a default metadata route (`api/plugin-rest-api.zod.ts`). The generated JSON schema and reference docs carry the new wording. Only prose changes: no key, type name, identifier or `/studio` address moves, and every refusal fires on the same input, at the same path, with the same code.
