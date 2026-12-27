---
'@objectstack/plugin-approvals': patch
---

fix(approvals): a rejected or recalled request puts a number back together with its unit, and every field back to one moment (#46056)

Clause-②: no
Metadata-protocol: none

A load saved from 500 to 600 gram, which the approval's own flow then wrote as 0.6 kilogram, held 500 kilogram once the request was rejected. The number went back to before the save, and the unit stayed as the flow had written it.

- A number whose unit or currency stands in another field of the record (`unitConfig.unitField`, `currencyConfig.currencyField`) now goes back together with that field, with the app's factor of the unit (`unitConfig.baseQuantity.factorField`) and with every other number in it, or all of them stay. The unit goes back to before the save that started the approval, and each number to the last value the approvals read of it in that unit.
- All of them stay where somebody changed any one of them while the request was pending, where the old value of one is closed, where a `readonlyWhen` holds on one, where the unit is one the organization has retired since or the currency has no exchange rate any more, or where no value in the old unit is recorded. The other fields of the record go back all the same.
- A rejection that waited for a newer approval is written on the record only where a number is back in its own unit. A number beside another unit counts as a change nobody approved.
- A field that was first changed after a send-back now goes back to its value from before the save that started the approval. It went back to what it held at the send-back, which the flow or another writer could have changed.

A number whose unit did not change, and a field with no unit, are put back as before, with one difference. Where the engine does not take the number's unit or currency any more (a retired unit, a currency with no exchange rate, no home currency set), the number stays and is recorded as a closed value, and the other fields go back. Before, that refused the whole restore, and no field went back.

Requests that are open when this version is installed are put back by the new rule too. One exception: a request opened by a version that did not yet record which fields were changed after a send-back, and sent back since, does not tell which of the two moments some of its values are from. Such a value is put back as before where its unit never changed, and stays, with its unit, where it did. There is nothing to migrate.
