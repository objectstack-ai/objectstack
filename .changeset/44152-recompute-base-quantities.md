---
'@objectstack/objectql': minor
'@objectstack/cli': minor
---

feat(cli,objectql): `os migrate recompute-base-quantities` converts the base quantities of stored rows

Clause-②: yes (widening)
Metadata-protocol: none

`os migrate recompute-base-quantities --object <object>` converts the base quantities that stored rows hold, by the ratios and factors in force now. Run it after you declare `baseQuantity` on an object that already holds rows, or after a unit's ratio is changed and past rows must follow. It previews by default and writes with `--apply`. The preview counts the rows never converted apart from the rows stored with another result, and lists each row it cannot convert with the field to correct.

`@objectstack/objectql` exports the run as `recomputeBaseQuantities`, with `formatBaseQuantityRecomputeReport`, `baseQuantityRecomputeComplete` and `BASE_QUANTITY_SKIP_REASONS`.
