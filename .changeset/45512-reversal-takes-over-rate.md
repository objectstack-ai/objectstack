---
'@objectstack/spec': minor
'@objectstack/objectql': minor
'@objectstack/metadata-protocol': patch
'@objectstack/cli': patch
---

feat(spec,objectql): a record that reverses or corrects another can take over its exchange rate

Clause-②: yes (widening)
Metadata-protocol: added (`currencyConfig.homeAmount.rateFrom`)

A record-mode amount stores its value converted into the home currency at the rate of the record's document date. After a rate was corrected, a reversal therefore converted at another rate than the record it reverses, and the two home amounts did not cancel.

`homeAmount` now takes an optional `rateFrom`, written `LOOKUP.AMOUNT`: a single-value `lookup` field of the object that declares `deleteBehavior: 'restrict'`, and the amount on the record it names. While the lookup is filled, the amount converts at the rate that record stored, and an amount of the same size stores the same home amount with its own sign. While it is empty, nothing changes. An amount that does not declare `rateFrom` behaves as before.

- A named record that gives no rate refuses the write with `400 VALIDATION_FAILED` on the lookup: it is not found or not readable, is in another currency or organization, stores no rate, or is the record itself. There is no fallback to the document date.
- While a record names it, the original keeps its document date, its currency and its rate: an update that would change them is refused with `400 VALIDATION_FAILED`.
- `os migrate recompute-home-amounts` recomputes a reversal after the record it names, so both move to the new rate. It lists two new reasons, `rate_source_unusable` and `rate_source_loop`. When amounts of another object take their rate from the recomputed one, the report names them under `followers`, and the command exits 1 while they still store the older rate.
- Saving an object that removes or re-points the `rateFrom` of a stored amount answers `409 DESTRUCTIVE_CHANGE` with the finding `home_amount_rate_source_changed`, which `force` lifts.
