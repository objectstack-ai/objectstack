---
'@objectstack/service-analytics': minor
'@objectstack/lint': minor
'@objectstack/spec': minor
---

feat(service-analytics, lint)!: a dataset measure that totals a per-record currency or unit without its grouping is refused when the dataset is written

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered dataset-record-mode-measure-ungrouped-refused -->

**BREAKING** accept-set narrowing of the dataset compile (`registerDataset`, `queryDataset` and the dataset catalogue), `os validate`, `os build`, `os lint` and the `dataset` save door (ADR-0144 "At build", ADR-0158 U7 R1). A dataset measure `sum` / `avg` / `min` / `max` over a field declared `currencyConfig: { currencyMode: 'record', currencyField }` is refused when the dataset declares no dimension whose `field` is that `currencyField`, and always when `currencyField` is a path to the parent's code; a measure over a `number` declared `unitConfig: { unitMode: 'record', unitField }` is refused when the dataset declares no dimension over that `unitField`; and a `derived` `sum` / `difference` that combines such a quantity with a measure in another unit field, a `fixed` unit or no unit is refused. The compile answers `400 DATASET_INVALID` naming the measure, the field and the fix; the authoring rules report `measure-record-mode-ungrouped-refused` and `measure-derived-unit-mixed-refused` (new gating rules in `@objectstack/lint`, exported as `validateDatasetRecordModeMeasures`), and a save through Studio, REST `/meta` or MCP answers 422. `DatasetSchema` is unchanged. No switch restores the old behaviour.

- **Why.** Such a measure can never answer: every query of it was already refused (`400 INVALID_FIELD`), because a total that does not group by the code or unit field adds amounts in different currencies or quantities in different units. The dataset saved and compiled clean, so the author learned it only when a chart failed.
- **Upgrade impact.** The refusal is the whole dataset: after upgrade a dataset carrying such a measure no longer compiles, so its other measures stop being served and it drops out of the dataset catalogue until the measure is fixed. Run `os validate` before upgrading.
- **Not refused.** A measure grouped as above, a `count` or `count_distinct`, a measure over the home field, a `fixed`-unit or plain number, a measure over a dotted path (the query door still refuses it ungrouped), and a derived `ratio` or `product`.

Fix, one of: add a dimension over the code or unit field to the dataset and select it with the measure, for one row per currency or unit; or, for one total in the home currency, point the measure at the amount's home field (`currencyConfig.homeAmount.field`; declare `homeAmount` first if it has none), which is the only fix for an amount whose currency follows its parent. For a derived sum across units, derive it from measures over the same unit field. `os explain measure-record-mode-ungrouped-refused` prints the rule, and `os migrate meta --from 18` lists the entry `dataset-record-mode-measure-ungrouped-refused`.
