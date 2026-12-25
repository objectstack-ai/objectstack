/**
 * What a chart says when it cannot draw all it was given (objectstack#44828).
 *
 * Every sentence here is a `chartNotes.*` key of the lazy
 * `@object-ui/i18n/namespaces/chart-notes` namespace. {@link ChartNote} is the
 * frame that waits for it; the components after it are the sentences, and each
 * is drawn inside one. The boxes they sit in, and when each is drawn, are
 * `AdvancedChartImpl`'s.
 */

import React from 'react';
import { createSafeTranslation } from '@object-ui/i18n';
import { useChartNotesNamespace } from '@object-ui/i18n/namespaces/chart-notes';

/**
 * The namespace's English, for a host without an `I18nProvider` and for a page
 * whose catalogues could not be fetched. Byte-identical to
 * `namespaces/chart-notes/en.ts`; `check:i18n-keys` holds the two together.
 */
const CHART_NOTES_DEFAULTS: Record<string, string> = {
  'chartNotes.noType': 'This chart names no chart type — nothing was drawn.',
  'chartNotes.unknownType': 'Chart type “{{type}}” is not a spec chart type — nothing was drawn.',
  'chartNotes.tabularType': 'Chart type “{{type}}” is tabular — render it with the data-table / pivot components; a chart block draws series charts.',
  'chartNotes.xAxisAcross': "{{key}} is {{position}} — this chart's x axis runs across it, so it sits at the top or the bottom. It is drawn at the bottom.",
  'chartNotes.xAxisDown': "{{key}} is {{position}} — this chart's categories run down its side, so its x axis sits on the left or the right. It is drawn on the left.",
  'chartNotes.yAxisUpLeft': "{{key}} is {{position}} — this chart's value axes run up its side, so each sits on the left or the right. It is drawn on the left.",
  'chartNotes.yAxisUpRight': "{{key}} is {{position}} — this chart's value axes run up its side, so each sits on the left or the right. It is drawn on the right.",
  'chartNotes.yAxisAcrossBottom': "{{key}} is {{position}} — this chart's value axes run across it, so each sits at the bottom or the top. It is drawn at the bottom.",
  'chartNotes.yAxisAcrossTop': "{{key}} is {{position}} — this chart's value axes run across it, so each sits at the bottom or the top. It is drawn at the top.",
  'chartNotes.yAxisTakenLeft': '{{key}} is {{position}} — {{first}} already sits on the right, so this axis is drawn on the left.',
  'chartNotes.yAxisTakenRight': '{{key}} is {{position}} — {{first}} already sits on the left, so this axis is drawn on the right.',
  'chartNotes.yAxisTakenBottom': '{{key}} is {{position}} — {{first}} already sits at the top, so this axis is drawn at the bottom.',
  'chartNotes.yAxisTakenTop': '{{key}} is {{position}} — {{first}} already sits at the bottom, so this axis is drawn at the top.',
  'chartNotes.yAxisUndrawnOne': '{{entry}} is not drawn — this chart draws one value axis, {{axis}}.',
  'chartNotes.yAxisUndrawnUp': '{{entry}} is not drawn — this chart draws at most two value axes, one on each side.',
  'chartNotes.yAxisUndrawnAcross': '{{entry}} is not drawn — this chart draws at most two value axes, one at the bottom and one at the top.',
  'chartNotes.undrawnFieldRight': 'When the chart declares neither {{series}} nor {{categories}}, its field {{field}} is plotted against the axis on the right, {{axis}}.',
  'chartNotes.undrawnFieldTop': 'When the chart declares neither {{series}} nor {{categories}}, its field {{field}} is plotted against the axis at the top, {{axis}}.',
  'chartNotes.noCategoryField': 'This chart cannot plot its category axis: no row has a {{field}} field.',
  'chartNotes.noSeriesDeclared': 'This chart cannot plot any series: none was declared to draw against its {{axis}} axis.',
  'chartNotes.noSeriesReached': 'This chart cannot plot any series: no measure or group reached its {{axis}} axis.',
  'chartNotes.noSeriesField': 'This chart cannot plot its series: no row has a {{fields}} field.',
  'chartNotes.noScaleOneRow': 'This chart has no scale to draw on: its only row has no numeric value for {{fields}}.',
  'chartNotes.noScaleRows': 'This chart has no scale to draw on: none of the {{total}} rows has a numeric value for {{fields}}.',
  'chartNotes.or': 'or',
  'chartNotes.nothingToSize': "This chart has nothing to size: no row's {{fields}} is above zero.",
  'chartNotes.unsizedRows': '{{count}} of {{total}} rows have no {{field}} above zero — this chart sizes by value, so those rows are not drawn to scale.',
  'chartNotes.unsizedRows_one': '{{count}} of {{total}} rows has no {{field}} above zero — this chart sizes by value, so that row is not drawn to scale.',
  'chartNotes.unsizedRows_other': '{{count}} of {{total}} rows have no {{field}} above zero — this chart sizes by value, so those rows are not drawn to scale.',
  'chartNotes.nothingToFlow': "This chart has no flow to draw: no row's {{fields}} is above zero.",
  'chartNotes.onePieSeries': 'A pie draws one series, and this chart carries {{total}}: {{series}}. Drawing only the first would hide the others, so none is drawn.',
  'chartNotes.oneDonutSeries': 'A donut draws one series, and this chart carries {{total}}: {{series}}. Drawing only the first would hide the others, so none is drawn.',
  'chartNotes.oneFunnelSeries': 'A funnel draws one series, and this chart carries {{total}}: {{series}}. Drawing only the first would hide the others, so none is drawn.',
  'chartNotes.nothingToPlace': 'This chart has nothing to place: no row carries a number for both {{x}} and {{y}}.',
  'chartNotes.unplottedPoints': '{{count}} of {{total}} rows have no number for both {{x}} and {{y}} — this chart plots by position, so those points are not drawn.',
  'chartNotes.unplottedPoints_one': '{{count}} of {{total}} rows has no number for both {{x}} and {{y}} — this chart plots by position, so that point is not drawn.',
  'chartNotes.unplottedPoints_other': '{{count}} of {{total}} rows have no number for both {{x}} and {{y}} — this chart plots by position, so those points are not drawn.',
};

const useChartNotesTranslation = createSafeTranslation(CHART_NOTES_DEFAULTS, 'chartNotes.noType');

/**
 * Draws a sentence once the page can say it in its own language, and nothing
 * until then: a translated page never shows English for a moment. Where the
 * catalogue cannot be fetched the sentence is drawn from the defaults above,
 * because a chart that is wrong and says nothing is worse than an English note.
 *
 * ⛔ Always the PARENT of the component that asks for the key: the namespace is
 * put into the page's translator while this renders.
 */
export function ChartNote({ children }: { children: React.ReactNode }) {
  const namespace = useChartNotesNamespace();
  return namespace.status === 'loading' ? null : <>{children}</>;
}

/**
 * Private-use marks interpolated in place of the parts drawn as code. A `<code>`
 * cannot be interpolated as text, and cutting the sentence around it would fix
 * every language to English word order, so the translated sentence is split on
 * the marks and each part goes where the language put it.
 */
const PART_A = '\uE000';
const PART_B = '\uE001';
const PART_C = '\uE002';
const PART_D = '\uE003';
const PART_MARKS: readonly string[] = [PART_A, PART_B, PART_C, PART_D];

/** `sentence` with each mark replaced by its part: `PART_A` by the first, and so on. */
function withParts(sentence: string, ...parts: React.ReactNode[]): React.ReactNode {
  return sentence.split(/([\uE000-\uE003])/).map((piece, i) => {
    const part = PART_MARKS.indexOf(piece);
    return <React.Fragment key={i}>{part === -1 ? piece : parts[part]}</React.Fragment>;
  });
}

function Code({ children }: { children: React.ReactNode }) {
  return <code className="font-mono">{children}</code>;
}

/** Several names as code, with `between` between them. */
function Names({ names, between }: { names: readonly string[]; between: string }) {
  return (
    <>
      {names.map((name, i) => (
        <React.Fragment key={`${i}-${name}`}>
          {i > 0 ? between : null}
          <Code>{name}</Code>
        </React.Fragment>
      ))}
    </>
  );
}

/** The side of the plot an axis is drawn on. */
export type DrawnSide = 'left' | 'right' | 'top' | 'bottom';

/** The chart names no family. */
export function NoChartType() {
  const { t } = useChartNotesTranslation();
  return <>{t('chartNotes.noType')}</>;
}

/** The chart names a family the spec does not. */
export function UnknownChartType({ type }: { type: string }) {
  const { t } = useChartNotesTranslation();
  return <>{t('chartNotes.unknownType', { type })}</>;
}

/** The chart names a family the data-table / pivot components draw. */
export function TabularChartType({ type }: { type: string }) {
  const { t } = useChartNotesTranslation();
  return <>{t('chartNotes.tabularType', { type })}</>;
}

/** `xAxis.position` names a side this chart's x axis cannot take. */
export function XAxisRefusedSide({ position, categoriesRunDown }: { position: string; categoriesRunDown: boolean }) {
  const { t } = useChartNotesTranslation();
  const sentence = categoriesRunDown
    ? t('chartNotes.xAxisDown', { key: PART_A, position: PART_B })
    : t('chartNotes.xAxisAcross', { key: PART_A, position: PART_B });
  return <>{withParts(sentence, <Code>xAxis.position</Code>, <Code>{position}</Code>)}</>;
}

/** `yAxis[index].position` names a side this chart's value axes cannot take. */
export function YAxisRefusedSide({ index, position, drawn }: { index: number; position: string; drawn: DrawnSide }) {
  const { t } = useChartNotesTranslation();
  const sentences: Record<DrawnSide, string> = {
    left: t('chartNotes.yAxisUpLeft', { key: PART_A, position: PART_B }),
    right: t('chartNotes.yAxisUpRight', { key: PART_A, position: PART_B }),
    bottom: t('chartNotes.yAxisAcrossBottom', { key: PART_A, position: PART_B }),
    top: t('chartNotes.yAxisAcrossTop', { key: PART_A, position: PART_B }),
  };
  return <>{withParts(sentences[drawn], <Code>{`yAxis[${index}].position`}</Code>, <Code>{position}</Code>)}</>;
}

/**
 * `yAxis[index].position` names the side `yAxis[0]` already holds, so the axis
 * is drawn on the opposite one: `drawn`, which is what each sentence is keyed by.
 */
export function YAxisTakenSide({ index, position, drawn }: { index: number; position: string; drawn: DrawnSide }) {
  const { t } = useChartNotesTranslation();
  const sentences: Record<DrawnSide, string> = {
    left: t('chartNotes.yAxisTakenLeft', { key: PART_A, position: PART_B, first: PART_C }),
    right: t('chartNotes.yAxisTakenRight', { key: PART_A, position: PART_B, first: PART_C }),
    bottom: t('chartNotes.yAxisTakenBottom', { key: PART_A, position: PART_B, first: PART_C }),
    top: t('chartNotes.yAxisTakenTop', { key: PART_A, position: PART_B, first: PART_C }),
  };
  return (
    <>
      {withParts(
        sentences[drawn],
        <Code>{`yAxis[${index}].position`}</Code>,
        <Code>{position}</Code>,
        <Code>yAxis[0]</Code>,
      )}
    </>
  );
}

/** `yAxis[index]` is drawn on no axis: this chart draws one, `yAxis[drawnIndex]`. */
export function YAxisUndrawnOfOne({ index, drawnIndex }: { index: number; drawnIndex: number }) {
  const { t } = useChartNotesTranslation();
  return (
    <>
      {withParts(
        t('chartNotes.yAxisUndrawnOne', { entry: PART_A, axis: PART_B }),
        <Code>{`yAxis[${index}]`}</Code>,
        <Code>{`yAxis[${drawnIndex}]`}</Code>,
      )}
    </>
  );
}

/**
 * `yAxis[index]` is drawn on no axis: this chart draws two. `field` is the
 * entry's own; a series derived from it is plotted against `yAxis[boundIndex]`,
 * the axis in the second slot (`placeYAxes`): on the right, or at the top where
 * the value axes run across the plot.
 */
export function YAxisUndrawnOfTwo({
  index,
  valueAxesRunAcross,
  field,
  boundIndex,
}: {
  index: number;
  valueAxesRunAcross: boolean;
  field: string | undefined;
  boundIndex: number;
}) {
  const { t } = useChartNotesTranslation();
  const entry = <Code>{`yAxis[${index}]`}</Code>;
  const undrawn = valueAxesRunAcross
    ? t('chartNotes.yAxisUndrawnAcross', { entry: PART_A })
    : t('chartNotes.yAxisUndrawnUp', { entry: PART_A });
  if (!field) return <>{withParts(undrawn, entry)}</>;
  const plotted = valueAxesRunAcross
    ? t('chartNotes.undrawnFieldTop', { series: PART_A, categories: PART_B, field: PART_C, axis: PART_D })
    : t('chartNotes.undrawnFieldRight', { series: PART_A, categories: PART_B, field: PART_C, axis: PART_D });
  return (
    <>
      {withParts(undrawn, entry)}{' '}
      {withParts(
        plotted,
        <Code>series</Code>,
        <Code>categories</Code>,
        <Code>{field}</Code>,
        <Code>{`yAxis[${boundIndex}]`}</Code>,
      )}
    </>
  );
}

/** No row has the field the category axis plots. */
export function NoCategoryField({ field }: { field: string }) {
  const { t } = useChartNotesTranslation();
  return <>{withParts(t('chartNotes.noCategoryField', { field: PART_A }), <Code>{field}</Code>)}</>;
}

/** The chart declares no series to draw against its category axis. */
export function NoSeriesDeclared({ axis }: { axis: string }) {
  const { t } = useChartNotesTranslation();
  return <>{withParts(t('chartNotes.noSeriesDeclared', { axis: PART_A }), <Code>{axis}</Code>)}</>;
}

/** The chart's series were computed, and came out empty. */
export function NoSeriesReached({ axis }: { axis: string }) {
  const { t } = useChartNotesTranslation();
  return <>{withParts(t('chartNotes.noSeriesReached', { axis: PART_A }), <Code>{axis}</Code>)}</>;
}

/** No row has any field the series plot. */
export function NoSeriesField({ fields }: { fields: readonly string[] }) {
  const { t } = useChartNotesTranslation();
  return (
    <>
      {withParts(
        t('chartNotes.noSeriesField', { fields: PART_A }),
        <Names names={fields} between={` ${t('chartNotes.or')} `} />,
      )}
    </>
  );
}

/** No row has a numeric value an axis could build its scale from. */
export function NoScale({ fields, total }: { fields: readonly string[]; total: number }) {
  const { t } = useChartNotesTranslation();
  const sentence =
    total === 1
      ? t('chartNotes.noScaleOneRow', { fields: PART_A })
      : t('chartNotes.noScaleRows', { total, fields: PART_A });
  return <>{withParts(sentence, <Names names={fields} between={` ${t('chartNotes.or')} `} />)}</>;
}

/** A chart that sizes by value has no row above zero. */
export function NothingToSize({ fields }: { fields: readonly string[] }) {
  const { t } = useChartNotesTranslation();
  return <>{withParts(t('chartNotes.nothingToSize', { fields: PART_A }), <Names names={fields} between=" / " />)}</>;
}

/** A chart that sizes by value has some rows that are not above zero. */
export function UnsizedRows({ count, total, field }: { count: number; total: number; field: string }) {
  const { t } = useChartNotesTranslation();
  return <>{withParts(t('chartNotes.unsizedRows', { count, total, field: PART_A }), <Code>{field}</Code>)}</>;
}

/** A sankey has no row above zero. */
export function NothingToFlow({ fields }: { fields: readonly string[] }) {
  const { t } = useChartNotesTranslation();
  return <>{withParts(t('chartNotes.nothingToFlow', { fields: PART_A }), <Names names={fields} between=" / " />)}</>;
}

/** The families that draw one series and are refused when they carry more. */
export type OneSeriesFamily = 'pie' | 'donut' | 'funnel';

/** A one-series family carries several. */
export function OneSeriesOnly({ family, series }: { family: OneSeriesFamily; series: readonly string[] }) {
  const { t } = useChartNotesTranslation();
  const total = series.length;
  const sentences: Record<OneSeriesFamily, string> = {
    pie: t('chartNotes.onePieSeries', { total, series: PART_A }),
    donut: t('chartNotes.oneDonutSeries', { total, series: PART_A }),
    funnel: t('chartNotes.oneFunnelSeries', { total, series: PART_A }),
  };
  return <>{withParts(sentences[family], <Names names={series} between=", " />)}</>;
}

/** A scatter has no row with a number for both of its axes. */
export function NothingToPlace({ x, y }: { x: string; y: string }) {
  const { t } = useChartNotesTranslation();
  return (
    <>
      {withParts(
        t('chartNotes.nothingToPlace', { x: PART_A, y: PART_B }),
        <Code>{x}</Code>,
        <Code>{y}</Code>,
      )}
    </>
  );
}

/** A scatter has some rows without a number for both of its axes. */
export function UnplottedPoints({ count, total, x, y }: { count: number; total: number; x: string; y: string }) {
  const { t } = useChartNotesTranslation();
  return (
    <>
      {withParts(
        t('chartNotes.unplottedPoints', { count, total, x: PART_A, y: PART_B }),
        <Code>{x}</Code>,
        <Code>{y}</Code>,
      )}
    </>
  );
}
