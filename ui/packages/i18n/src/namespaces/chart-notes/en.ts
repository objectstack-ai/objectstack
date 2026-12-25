/**
 * English (en) — the lazy `chart-notes` namespace's catalogue.
 *
 * A PARTIAL pack: the same shape as `../../locales/en.ts`, holding only
 * the `chartNotes` group, which `./index.ts` deep-merges into an i18next
 * instance when a chart has a note to show. `./index.ts` says what the
 * namespace is, why it is lazy, and which gates read this file.
 *
 * ⛔ Keep the declaration `const en = { … }` and `export default en`:
 * the i18n gates under `ui/scripts/` read this file by AST under that name.
 */
const en = {
  chartNotes: {
    // The three notices a chart draws instead of a plot when its family is not
    // one it can draw.
    noType: 'This chart names no chart type — nothing was drawn.',
    unknownType: 'Chart type “{{type}}” is not a spec chart type — nothing was drawn.',
    tabularType: 'Chart type “{{type}}” is tabular — render it with the data-table / pivot components; a chart block draws series charts.',
    // An axis whose `position` names a side it cannot take, or one already
    // taken, and where it is drawn instead. `{{key}}`, `{{position}}` and
    // `{{first}}` are drawn as code: the metadata keys and the value as written.
    xAxisAcross: "{{key}} is {{position}} — this chart's x axis runs across it, so it sits at the top or the bottom. It is drawn at the bottom.",
    xAxisDown: "{{key}} is {{position}} — this chart's categories run down its side, so its x axis sits on the left or the right. It is drawn on the left.",
    yAxisUpLeft: "{{key}} is {{position}} — this chart's value axes run up its side, so each sits on the left or the right. It is drawn on the left.",
    yAxisUpRight: "{{key}} is {{position}} — this chart's value axes run up its side, so each sits on the left or the right. It is drawn on the right.",
    yAxisAcrossBottom: "{{key}} is {{position}} — this chart's value axes run across it, so each sits at the bottom or the top. It is drawn at the bottom.",
    yAxisAcrossTop: "{{key}} is {{position}} — this chart's value axes run across it, so each sits at the bottom or the top. It is drawn at the top.",
    yAxisTakenLeft: '{{key}} is {{position}} — {{first}} already sits on the right, so this axis is drawn on the left.',
    yAxisTakenRight: '{{key}} is {{position}} — {{first}} already sits on the left, so this axis is drawn on the right.',
    yAxisTakenBottom: '{{key}} is {{position}} — {{first}} already sits at the top, so this axis is drawn at the bottom.',
    yAxisTakenTop: '{{key}} is {{position}} — {{first}} already sits at the bottom, so this axis is drawn at the top.',
    // A `yAxis` entry past the ones the chart draws, and what its field does.
    yAxisUndrawnOne: '{{entry}} is not drawn — this chart draws one value axis, {{axis}}.',
    yAxisUndrawnUp: '{{entry}} is not drawn — this chart draws at most two value axes, one on each side.',
    yAxisUndrawnAcross: '{{entry}} is not drawn — this chart draws at most two value axes, one at the bottom and one at the top.',
    undrawnFieldRight: 'When the chart declares neither {{series}} nor {{categories}}, its field {{field}} is plotted against the axis on the right, {{axis}}.',
    undrawnFieldTop: 'When the chart declares neither {{series}} nor {{categories}}, its field {{field}} is plotted against the axis at the top, {{axis}}.',
    // Refusals: the rows carry nothing the axes or the series could plot.
    noCategoryField: 'This chart cannot plot its category axis: no row has a {{field}} field.',
    noSeriesDeclared: 'This chart cannot plot any series: none was declared to draw against its {{axis}} axis.',
    noSeriesReached: 'This chart cannot plot any series: no measure or group reached its {{axis}} axis.',
    noSeriesField: 'This chart cannot plot its series: no row has a {{fields}} field.',
    noScaleOneRow: 'This chart has no scale to draw on: its only row has no numeric value for {{fields}}.',
    noScaleRows: 'This chart has no scale to draw on: none of the {{total}} rows has a numeric value for {{fields}}.',
    // Joins the field names of `{{fields}}` in `noSeriesField` and `noScale*`.
    or: 'or',
    // Pie, donut, funnel and treemap size by value; the sankey draws flows.
    nothingToSize: "This chart has nothing to size: no row's {{fields}} is above zero.",
    unsizedRows: '{{count}} of {{total}} rows have no {{field}} above zero — this chart sizes by value, so those rows are not drawn to scale.',
    unsizedRows_one: '{{count}} of {{total}} rows has no {{field}} above zero — this chart sizes by value, so that row is not drawn to scale.',
    unsizedRows_other: '{{count}} of {{total}} rows have no {{field}} above zero — this chart sizes by value, so those rows are not drawn to scale.',
    nothingToFlow: "This chart has no flow to draw: no row's {{fields}} is above zero.",
    onePieSeries: 'A pie draws one series, and this chart carries {{total}}: {{series}}. Drawing only the first would hide the others, so none is drawn.',
    oneDonutSeries: 'A donut draws one series, and this chart carries {{total}}: {{series}}. Drawing only the first would hide the others, so none is drawn.',
    oneFunnelSeries: 'A funnel draws one series, and this chart carries {{total}}: {{series}}. Drawing only the first would hide the others, so none is drawn.',
    // The scatter, which places each row by two numbers.
    nothingToPlace: 'This chart has nothing to place: no row carries a number for both {{x}} and {{y}}.',
    unplottedPoints: '{{count}} of {{total}} rows have no number for both {{x}} and {{y}} — this chart plots by position, so those points are not drawn.',
    unplottedPoints_one: '{{count}} of {{total}} rows has no number for both {{x}} and {{y}} — this chart plots by position, so that point is not drawn.',
    unplottedPoints_other: '{{count}} of {{total}} rows have no number for both {{x}} and {{y}} — this chart plots by position, so those points are not drawn.',
  },
};

export default en;
