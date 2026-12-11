---
'@objectstack/service-analytics': minor
'@objectstack/lint': minor
'@objectstack/spec': minor
---

feat(service-analytics, lint)!: a dataset measure that totals a per-record currency or unit without its grouping is refused when the dataset is written

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered dataset-record-mode-measure-ungrouped-refused -->

**BREAKING** accept-set narrowing of the dataset compile (`registerDataset`, `queryDataset` and the dataset catalogue), `os validate`, `os build`, `os lint` and the `dataset` save door (ADR-0144 "At build", ADR-0158 U7 R1). A dataset measure `sum` / `avg` / `min` / `max` over a field declared `currencyConfig: { currencyMode: 'record', currencyField }`, on the dataset's object or along a relationship path it `include`s (`order.amount`), is refused when no declared dimension groups by that `currencyField` on the object that declares the amount (`order.currency_code` for `order.amount`), and always when `currencyField` is a path to the parent's code; a measure over a `number` declared `unitConfig: { unitMode: 'record', unitField }` is refused when no declared dimension groups by that `unitField` on its object; and a `derived` `sum` / `difference` that combines such a quantity with a measure in another unit field, a `fixed` unit or no unit is refused. The compile answers `400 DATASET_INVALID` naming the measure, the field and the fix; the authoring rules report `measure-record-mode-ungrouped-refused` and `measure-derived-unit-mixed-refused` (new gating rules in `@objectstack/lint`, exported as `validateDatasetRecordModeMeasures`), and an active save or a publish through Studio, REST `/meta` or MCP answers 422 (a draft save stores the draft, and its verdict reports the refusal the publish will give). `DatasetSchema` is unchanged. No switch restores the old behaviour.

- **Why.** A raw measure of this kind can never answer: every query of it was already refused (`400 INVALID_FIELD`), because a total that does not group by the code or unit field adds amounts in different currencies or quantities in different units. The dataset saved and compiled clean, so the author learned it only when a chart failed. The derived half is different: a derived `sum` / `difference` across units **did answer** on earlier versions once its operands' unit dimensions were selected, and the answer was wrong, since it adds bare numbers (10 KGM + 10 LBR answered 20, in no unit). Refusing it follows the maintainer's ruling on #36083 (ruling record 7622364296; ADR-0158 U7 R1 covers raw aggregates only), and it removes an answer that was served before.
- **Upgrade impact.** The refusal is the whole dataset: after upgrade a dataset carrying such a measure no longer compiles, so its other measures stop being served and it drops out of the dataset catalogue until the measure is fixed. Run `os validate` with the new CLI on the project before upgrading. Datasets stored only in an environment are not in the project: they surface at their first query, in the catalogue's defect log, or when they are next published.
- **Not refused.** A measure grouped as above, a `count` or `count_distinct`, a measure over the home field, a `fixed`-unit or plain number, and a derived `ratio` or `product`.

Fix, one of: add a dimension over the code or unit field to the dataset and select it with the measure, for one row per currency or unit; or, for one total in the home currency, point the measure at the amount's home field (`currencyConfig.homeAmount.field`; declare `homeAmount` first if it has none), which is the only fix for an amount whose currency follows its parent. For a derived sum across units, derive it from measures over the same unit field. `os explain measure-record-mode-ungrouped-refused` prints the rule, and `os migrate meta --from 18` lists the entry `dataset-record-mode-measure-ungrouped-refused`.
