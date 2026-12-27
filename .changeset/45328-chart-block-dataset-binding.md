---
'@objectstack/spec': minor
'@objectstack/lint': patch
'@objectstack/skills': patch
---

feat(spec,lint): a react page's `<ObjectChart>` binds a dataset or inline rows without an `objectName`

Clause-②: yes (widening)
Metadata-protocol: added

The `<ObjectChart>` block of a `kind: 'react'` page draws from an object, from a dataset or from inline rows. Its entry in the react block index named only the first: `objectName` was marked required, and `dataset`, `dimensions` and `values` were not listed, although the `drillDown` row already said what a click does on a dataset chart. `os validate` and publish therefore refused a dataset chart and an inline `data` chart with "missing the required prop objectName", and passed them only with an object the author did not need.

The block now declares all three bindings, and needs one of them:

```tsx
<ObjectChart type="bar" objectName="invoice"
  aggregate={{ field: 'total', function: 'sum', groupBy: 'status' }}
  xAxis={{ field: 'status' }} yAxis={[{ field: 'total' }]} />

<ObjectChart type="bar" dataset="sales_by_stage"
  dimensions={['stage']} values={['sum_amount']} />

<ObjectChart type="bar" data={rows}
  xAxis={{ field: 'month' }} yAxis={[{ field: 'amount' }]} />
```

- **New props `dataset`, `dimensions`, `values`.** The same three keys a chart list view and a dashboard widget select from a dataset with. The first dimension is the category, each value is a series, and with exactly one value a second dimension splits the series.
- **`objectName` is no longer required by itself.** One of `objectName`, `dataset` or `data` is. A chart that writes none of them is refused as before, under the same rule id (`react-prop-missing-required`), and the message now names the three.
- **`requiresOneOf` on `ReactBlockDef`.** The index's way to say "one of these bindings" for a block that binds more than one way. The publish gate reads it.
- A misspelt `dataset`, `dimensions` or `values` now gets the "did you mean" warning the other props of the block get.
- The `drillDown` row said a date group gives its bucket key, not a date. That holds for a date grouped by a period longer than a day (`2026-04`); a bare date or a day bucket gives a date. The row now says so.

No page has to change. A chart that passed before passes now. A page that added an `objectName` to a dataset chart only to pass the check may remove it. With both written, the rows come from the dataset, and the object a click opens and the category's option colours are read from `objectName` first. With `objectName` removed, both follow the dataset's own object.
