---
'@objectstack/plugin-approvals': patch
---

fix(approvals): a rejected or recalled request puts a number back together with its unit, and every field back to one moment (#46056)

Clause-②: no
Metadata-protocol: none

A load saved from 500 to 600 gram, which the approval's own flow then wrote as 0.6 kilogram, held 500 kilogram once the request was rejected. The number went back to before the save, and the unit stayed as the flow had written it.

- A number whose unit or currency stands in another field of the record (`unitConfig.unitField`, `currencyConfig.currencyField`) now goes back together with that field, or both stay. Both stay where somebody changed either one while the request was pending, or where the object declares the old value of either one closed.
- A field that was first changed after a send-back now goes back to its value from before the save that started the approval. It went back to what it held at the send-back, which the flow or another writer could have changed.

A number whose unit did not change, and a field with no unit, are put back as before. Requests that are open when this version is installed are put back by the new rule too. One exception: a request opened by a version that did not yet record which fields were changed after a send-back, and sent back since, keeps the earlier behaviour for the values it cannot tell apart. There is nothing to migrate.
