---
"@objectstack/spec": patch
"@objectstack/metadata-protocol": patch
"@objectstack/rest": patch
"@object-ui/types": patch
---

fix(spec)!: the batch request schema refuses a `matchFields` inside `options` or on a row, as the server does

Clause-②: yes (narrowing)
Metadata-protocol: none

`BatchUpdateRequestSchema` and its published JSON Schema now say what `POST /api/v1/data/:object/batch` already answered: `matchFields` stands beside `operation` and `records`, and inside `options` or on a row of `records` it is refused. Before, the schema dropped the key there without a word, so the API reference did not mention the rule and another implementation of the protocol would not know it.

The refusal is one issue at the place of the key, with the repair in its message and `params.code` `INVALID_REQUEST`. The rule is exported as `misplacedMatchFieldsRefusal` from `@objectstack/spec/api`, and the protocol asks the same function, so the HTTP door and a caller in process get one code and one sentence: `400 INVALID_REQUEST`, as in 19.1.0.

**BREAKING** for code that parses a batch request with `BatchUpdateRequestSchema` itself: a body with the key in one of these places no longer parses, and the `BatchUpdateRequest` type refuses it. Over HTTP it was refused already. A request that has this fault and a second one is now told of this one first, with `INVALID_REQUEST`: where the second is an empty `matchFields` on the request, or one on another operation, a row with an `id` beside it, too many rows, an empty `expectedVersion`, a bad `Idempotency-Key` on an atomic batch, or an object that is not registered (`404` before). An unknown `operation` or a value of the wrong type still answers `VALIDATION_FAILED`.

FROM `{ "operation": "upsert", "records": [...], "options": { "matchFields": ["erp_ref"] } }` TO `{ "operation": "upsert", "matchFields": ["erp_ref"], "records": [...] }`. On any other operation, or where the key already stands beside `operation` and `records`, delete the stray one.

`@object-ui/types` keeps the `not` of such a field on the schemas it derives from the spec.

<!-- adr-0087: not-required (already-registered batch-record-external-id-retired) that entry prescribes the same destination, the request-level matchFields; this key was never declared in the two places, nothing stored carries a batch request, and no rewrite tool has anything to do -->
