// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Chart bindings (`validate-chart-bindings.ts`) ──────────────────────────

/** Which chart surfaces the two ids judge, and which they leave alone (both write it out). */
const CHART_BINDING_SURFACES =
  'Judged on the chart surfaces the dashboard rule does not reach: a report\'s own selection ' +
  '(`rows`, `columns`, `values`) and its chart, a list-view chart, and a dataset-bound page chart ' +
  'component. Not judged: the react `ObjectChart` block. Bound to an object, it is keyed by raw ' +
  'field names and `validate-react-page-props` judges it. Bound to a `dataset`, no rule reads its ' +
  '`dimensions` or `values`, so a name the dataset does not declare is not reported. Also not ' +
  'judged: the chart of a `joined` report or of a report block, which no renderer draws (their own ' +
  'selections are judged).';

export const CHART_MEASURE_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'chart-measure-unknown',
  covers: 'which chart positions bind a measure, per surface',
  paragraphs: [
    'Post-ADR-0021 a dataset query\'s result rows are keyed by MEASURE NAME (`sum_amount`), not by ' +
      'the base field (`amount`). A position that names a raw field instead of a declared measure ' +
      'still renders, and the series it feeds comes back empty.',
    'At a QUERY position the name is a binding, and an unknown one is an error: a report\'s ' +
      '`values` and its chart\'s `yAxis` (the embedded report chart queries `chart.xAxis` × ' +
      '`chart.yAxis` itself), a list-view chart\'s `values`, and a page chart\'s `values`.',
    'At a PRESENTATION position the renderer does not bind the name, so an unknown one is a ' +
      'warning: a report `chart.series[]` entry is a per-measure display-name override, paired with ' +
      'the derived series whose key it equals and ignored when it names no declared measure; a page ' +
      'chart\'s `series[]` is replaced wholesale by one derived entry per selected measure; and a ' +
      'page chart\'s `yAxis[].field` keeps its slot (the count turns on a secondary axis) and its ' +
      'scale, while the plotted columns come from `values`.',
    'So at a presentation position the fix is the name or nothing: `series[].name` selects WHICH ' +
      'derived series a label and its presentation land on and cannot add, remove or re-point one ' +
      '(membership belongs to the dataset selection), and `yAxis[]` carries presentation only — title, ' +
      'min/max, position, gridlines. None of these surfaces carries a `suppressWarnings` key, so ' +
      'correcting the name or dropping the entry is the only way to clear the advisory. The fix line ' +
      'names the nearest declared measure ("Did you mean") rather than listing the dataset\'s measures.',
    CHART_BINDING_SURFACES,
  ],
};

export const CHART_AXIS_NOT_SELECTED_EXPLANATION: RuleExplanation = {
  rule: 'chart-axis-not-selected',
  covers: 'which selection a chart position is measured against',
  paragraphs: [
    'The entry sits at a PRESENTATION position — a report `chart.series[]` override, or a page ' +
      'chart\'s `series[]` or `yAxis[].field` — and names a measure the dataset declares but the ' +
      'chart does not select. No series is derived for it, so the entry lands on nothing and the ' +
      'chart drawn is unaffected. Advisory: the selection may legitimately be widened at runtime. A ' +
      'query position is never reported: it IS the selection, or the query itself.',
    'The selection is per surface. On a page chart it is `values`, the measure set the query asks ' +
      'for. On a report it is the chart\'s own `chart.yAxis`: the embedded chart queries its ' +
      '`chart.xAxis` dimension (and its `chart.seriesBy` split, when set) × that one measure and, ' +
      'without a split, derives ONE series, while `report.values` is the ' +
      'selection of the table beneath it. So a report\'s `chart.yAxis` is never reported — a chart ' +
      'cannot fail to select what it queries — and a `chart.series[].name` override lands only when ' +
      'it names `chart.yAxis`. With `chart.seriesBy` set the chart derives one series per value of ' +
      'that dimension, so an override names a value, which no static check can see, and is not ' +
      'judged. The verdict quotes at most three names of the selection.',
    CHART_BINDING_SURFACES,
  ],
};
