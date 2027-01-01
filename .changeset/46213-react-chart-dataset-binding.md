---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

feat(lint)!: a chart on a react page is refused when it names a dataset, dimension or value that does not exist

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered react-chart-dataset-binding-unknown-refused -->

**BREAKING** for a page of `kind: 'react'` whose `<ObjectChart>` binds a `dataset`. `os validate`, `os lint` and `os build` now report three errors on it that a dashboard widget and a page's chart component already had equivalents of: `chart-dataset-unknown`, `chart-dimension-unknown` and `chart-measure-unknown`. Before, the page passed every check and the chart failed when someone opened it.

- `dimensions` and `values` take the names the dataset declares, not the fields behind them.
- A `series[].name` or `yAxis[].field` that names no selected measure is a warning, as on a page's chart component: the chart is still drawn.
- A dataset that may come from a package the command does not load (a dependency the manifest declares, a plugin, or the platform, such as `sys_user_metrics`) is a warning that says it was not judged.
- Not judged: a value the page computes when it runs, a chart with a `{...spread}`, and a chart given `data`.
- A page saved or published on a server is not judged for this, as for the other props of a react page's blocks.

Fix: correct the name to one the message suggests, or declare the dataset, dimension or measure. `<ObjectChart dataset="sales" dimensions={['stage']} values={['amount']} />` becomes `values={['sum_amount']}` when `sum_amount` is the measure over `amount`.
