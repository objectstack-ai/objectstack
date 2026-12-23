---
'@objectstack/lint': patch
---

fix(lint): the `seed-record-key-repeated` hint between two packages no longer offers "the same value" for a masked column

Clause-②: no
Metadata-protocol: none

Text only; no finding is added or removed.

When two packages of one composition seed the same record and both set a masked column (`secret`, `password`) on it, the rule refuses the later record without comparing the two values. The hint still offered "gives it the same value" as a way out, and an author who followed it got the same finding again. The hint now says what the seed load's refusal says:

- **Only masked columns clash:** one of the two packages stops setting the column on this record, or makes its dataset `ignore`.
- **A masked and a plain column clash together:** the same two remedies, and the hint names the plain columns the same value would settle.
- **Only plain columns clash:** the hint is unchanged.
