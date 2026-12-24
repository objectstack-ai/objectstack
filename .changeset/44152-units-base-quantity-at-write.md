---
'@objectstack/spec': minor
'@objectstack/formula': minor
'@objectstack/objectql': minor
---

feat(objectql,spec): a quantity can also be stored in its base unit when it is written

Clause-②: yes
Metadata-protocol: added — `unitConfig.baseQuantity` on a `number` field with `unitMode: 'record'` is a new key an app author can write.
Skills-docs: follow-up: `objectstack-data` names the key in a change of its own; until then the page "Units" in the docs is the reference.

A business buys by the box and issues by the piece. A quantity whose unit is chosen per record can now declare `baseQuantity`, and the engine stores it a second time in the base unit, with the factor it used:

```ts
quantity: { type: 'number', scale: 5, unitConfig: {
  unitMode: 'record', unitField: 'unit_code',
  baseQuantity: { field: 'base_quantity', factorField: 'units_per_pack', factorUsedField: 'base_factor' },
} }
```

- The factor is the app's own when `factorField` holds one (a box holds 200 pieces), 1 when the unit is the base unit, and otherwise the ratio of the two units when both are of one dimension.
- With none of them the write is refused with `ERR_UNIT_FACTOR_MISSING` / 400, a new code. A missing factor is never replaced by 1 or by an empty base quantity.
- The arithmetic is exact and rounds once, to the `scale` of the base field.
- Changing the unit of a record that holds an app factor needs the factor in the same write, so "1 box" changed to "1 piece" does not become 200 pieces.
- The base field and the factor field are `readonly: true` and written by the engine only.

Records stored before the key was added keep a blank base quantity until a write touches them. An app that does not declare the key sees no change.

`increment` on an update refuses a field the engine calculates: a home amount, a base quantity, and the rate or factor beside them. Until now a system write could add to a home amount, and the stored number no longer matched its amount.

`@objectstack/formula` exports the arithmetic: `baseQuantityByFactor`, `baseQuantityByRatio`, `unitRatioFactor` and `UNIT_FACTOR_PLACES`.
