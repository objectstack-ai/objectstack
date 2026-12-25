---
'@objectstack/spec': minor
'@objectstack/objectql': minor
---

feat(spec,objectql)!: an object extension stores a home amount in fields it adds itself

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — no skill teaches `homeAmount` on an object extension; the currency page does, and it is updated here

<!-- adr-0087: registered home-amount-extension-result-not-added-refused -->

**BREAKING** for an object extension that declares `currencyConfig.homeAmount`. A home amount and its rate are results the engine writes, and a result is a field the extension adds itself, the rule `unitConfig.baseQuantity` has.

- **At the parse** (`os validate`, build, install, the save door): `homeAmount.field` or `homeAmount.rateField` that names a field the extension does not add is refused, and what it adds is judged as on an object: `readonly: true`, no `expression`, the right type, and no `scale` below 12 on the rate. `rateDate` and `currencyField` may still be the object's own; a `rateDate` the extension adds itself has to be a `date` or `datetime` field. `homeAmount` on a field that is no stored `currency` field is refused too.
- **At the write**: a result under a name the object already has, or an amount of the object declared again with another `homeAmount` or with none, refuses every write that carries a value for that amount with `VALIDATION_FAILED`. The object is served and its own amounts convert as before. The server's log names the amount once. Until the declaration is corrected, a change of the currency or the document date alone, or a write that clears the amount, is stored and leaves the home amount and the rate as they were.
- An amount of the object that the extension declares again with the same `homeAmount` and the same two result fields converts as before.

**FROM → TO**

```ts
// from: the extension names a field it does not add
freight: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code',
  homeAmount: { field: 'amount_home', rateDate: 'invoice_date', rateField: 'amount_rate' } } },
// to: it adds both result fields
freight: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code',
  homeAmount: { field: 'freight_home', rateDate: 'invoice_date', rateField: 'freight_rate' } } },
freight_home: { type: 'currency', readonly: true },
freight_rate: { type: 'number', readonly: true },
```

Then fill the rows stored before with `os migrate recompute-home-amounts --object OBJECT`. An extension already stored still loads; it is refused at its next save. A built artifact from before with such an extension fails its parse at load, and the whole artifact is refused: correct the source and build it again.
