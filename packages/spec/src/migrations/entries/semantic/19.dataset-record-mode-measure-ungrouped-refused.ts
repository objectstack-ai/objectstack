// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// [ADR-0144 "At build", ADR-0158 U7 R1] A declared aggregate over a value whose
// currency or unit is per record is judged where it is declared: the dataset
// compile (`400 DATASET_INVALID`) and the authoring rules (`os validate`,
// `os build`, `os lint`, the `dataset`, `object` and `object_extension` save doors) refuse a raw measure no
// declared dimension can group, and a derived sum across units. A narrowing of
// what compiles and saves, not of any key: `DatasetSchema` is unchanged, so no
// tombstone and no conversion. Sibling of `dataset-dimension-virtual-field-refused`.
export const entry: SemanticMigration = {
  id: 'dataset-record-mode-measure-ungrouped-refused',
  surface:
    'datasets[].measures[]: a `sum` / `avg` / `min` / `max` over a field of the dataset\'s object, or along a '
    + 'relationship path it `include`s (`order.amount`), declared `currencyConfig: { currencyMode: \'record\', '
    + 'currencyField }` when no declared dimension groups by that `currencyField` on the object that declares the '
    + 'amount (`order.currency_code` for `order.amount`; and always when `currencyField` is a path to the '
    + 'parent\'s code), or declared `unitConfig: { unitMode: \'record\', unitField }` when no declared dimension '
    + 'groups by that `unitField` on its object; and a `derived` `sum` / `difference` combining such a quantity with a '
    + 'measure in another unit field, a `fixed` unit or no unit. Rule ids `measure-record-mode-ungrouped-refused` '
    + 'and `measure-derived-unit-mixed-refused`',
  replacement:
    'For a total per currency or per unit: add a dimension over the code or unit field to the dataset '
    + '(`{ name: \'currency\', field: \'currency_code\', type: \'string\' }`) and select it with the measure. '
    + 'For one total in the home currency: point the measure at the amount\'s home field '
    + '(`currencyConfig.homeAmount.field`, declaring `homeAmount` first if it has none); this is the only fix '
    + 'for an amount whose currency follows its parent. For a derived sum across units: derive it from measures '
    + 'over the same unit field, or drop the other operand. There is no automatic rewrite: which of the two a '
    + 'dashboard means is the author\'s call',
  reason:
    'A record-mode amount or quantity is a bare number whose currency or unit lives in another field, one per '
    + 'record, so a total that does not group by that field adds 100 USD to 100 EUR (or 10 KGM to 10 LBR) and '
    + 'answers 200. Every query of such a raw measure was already refused (`400 INVALID_FIELD`), but the dataset '
    + 'saved and compiled clean, so the author learned it only when a chart failed in front of someone else; '
    + 'ADR-0144 and ADR-0158 rule that refusal at build. The derived half is different: a derived `sum` / '
    + '`difference` across units DID answer once its operands\' unit dimensions were selected, and its number '
    + 'was wrong, because it adds the bare numbers (10 KGM + 10 LBR answers 20, in no unit). Refusing it is the '
    + 'maintainer\'s ruling, not an ADR sentence (ADR-0158 U7 R1 covers raw aggregates only), and it takes away '
    + 'an answer that was served before. ⚠️ The refusal is the WHOLE dataset: after upgrade a '
    + 'dataset carrying such a measure no longer compiles, so its other measures stop being served with it, and '
    + 'it drops out of the dataset catalogue, until the measure is fixed. After upgrade an object save that newly '
    + 'leaves a stored dataset\'s total ungrouped (by making the field it totals `record`-mode, or re-pointing its '
    + 'code or unit field) is refused 422 naming that dataset: add the grouping dimension to the dataset before the '
    + 'object edit, or carry that dimension in the same "Publish all". A dataset that was already ungrouped does '
    + 'not block an unrelated object edit. Every door that publishes the object refuses it: an active save, its '
    + 'per-item publish, a package\'s "Publish all" and the draft verdict of the object draft. An object extension '
    + 'that does the same through a field it adds, or through a field its own package\'s object declares and it '
    + 'declares again, is refused at the same doors',
  acceptanceCriteria:
    '`os validate` reports no `measure-record-mode-ungrouped-refused` and no `measure-derived-unit-mixed-refused`, '
    + 'and every dataset compiles. A dataset on an object whose `amount` is record-currency over `currency_code`, '
    + 'with the measure `{ name: \'total\', aggregate: \'sum\', field: \'amount\' }` and only a `region` dimension, fails '
    + '`os validate` at `datasets[0].measures[0].field` and its save answers 422; `queryDataset` answers '
    + '`400 DATASET_INVALID` naming the measure, `currency_code` and the home field. With a dimension over '
    + '`currency_code` added, or the measure pointed at the home field, all three pass. A `count`, a `fixed`-unit '
    + 'quantity and a plain number are unchanged. Along an `include` path the same holds with the path written in: a sum of '
    + '`order.amount` needs a dimension over `order.currency_code`, or the measure over `order.amount_home`',
  relevantWhen: { kind: 'stack-declares', keys: ['datasets'] },
};
