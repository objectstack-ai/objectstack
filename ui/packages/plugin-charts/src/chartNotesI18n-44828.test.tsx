/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What a chart says when it cannot draw all it was given, in the reader's
 * language (objectstack#44828). The English was JSX text, so every language read
 * it; the suites beside this one hold that wording and when each note is drawn.
 *
 * Here: every sentence is its catalogue's in all eleven languages, with the
 * field names in code where that language puts them; a note under a translated
 * page is empty until its language arrives, never English; and a catalogue that
 * cannot be fetched leaves the English note, not a silent chart.
 */

import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';
import { registerBuiltInLocale } from '@object-ui/i18n/locales/registry';
import koPack from '@object-ui/i18n/locales/ko';
import ruPack from '@object-ui/i18n/locales/ru';

vi.mock('recharts', async () => {
  const actual = await vi.importActual<typeof import('recharts')>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: React.ReactElement<{ width?: number; height?: number }> }) =>
      React.cloneElement(children, { width: 480, height: 320 }),
  };
});

const namespace = vi.hoisted(() => ({ failed: false }));
vi.mock('@object-ui/i18n/namespaces/chart-notes', async () => {
  const actual = await vi.importActual<typeof import('@object-ui/i18n/namespaces/chart-notes')>(
    '@object-ui/i18n/namespaces/chart-notes',
  );
  const failed = { status: 'failed' as const, retry: () => {} };
  return { ...actual, useChartNotesNamespace: () => (namespace.failed ? failed : actual.useChartNotesNamespace()) };
});

import AdvancedChartImpl from './AdvancedChartImpl';
import {
  ChartNote,
  NoCategoryField,
  NoChartType,
  NoScale,
  NoSeriesDeclared,
  NoSeriesField,
  NoSeriesReached,
  NothingToFlow,
  NothingToPlace,
  NothingToSize,
  OneSeriesOnly,
  TabularChartType,
  UnknownChartType,
  UnplottedPoints,
  UnsizedRows,
  XAxisRefusedSide,
  YAxisRefusedSide,
  YAxisTakenSide,
  YAxisUndrawnOfOne,
  YAxisUndrawnOfTwo,
} from './chartNotes';

afterEach(() => {
  cleanup();
  namespace.failed = false;
});

type Notes = Record<string, string>;
const CATALOGUES = builtInLocales as unknown as Record<string, { chartNotes: Notes }>;
const LANGUAGES = Object.keys(CATALOGUES);

// The test setup registers every language whole, this namespace included. These
// two are held the way the console holds them, as the pack alone, so the
// catalogue is really fetched. ⚠️ The cases that watch that come first: a fetched
// catalogue stays resident.
registerBuiltInLocale('ko', koPack);
registerBuiltInLocale('ru', ruPack);

// Module constants: the provider re-boots when `config` changes identity.
const CONFIG = Object.fromEntries(
  LANGUAGES.map((code) => [code, { defaultLanguage: code, detectBrowserLanguage: false }]),
);

const inLanguage = (code: string, node: React.ReactNode) =>
  render(<I18nProvider config={CONFIG[code]}>{node}</I18nProvider>);

/** `sentence` with its holes filled, the way a reader sees it. */
const filled = (sentence: string, holes: Record<string, string | number>) =>
  sentence.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(holes[name]));

const ROWS = [{ stage: 'New', amount: 40 }, { stage: 'Won', amount: -3 }, { stage: 'Lost', amount: 0 }];
const chart = (props: Record<string, unknown>) => (
  <AdvancedChartImpl
    {...({ data: ROWS, xAxisKey: 'stage', series: [{ dataKey: 'amount' }], isAnimationActive: false, ...props } as React.ComponentProps<
      typeof AdvancedChartImpl
    >)}
  />
);

describe('while a language is on its way, and when it cannot arrive', () => {
  it('shows nothing until then, never English, and keeps the box', async () => {
    const { container } = inLanguage('ko', chart({ chartType: 'bar', xAxisKey: 'gone' }));
    const box = () => container.querySelector('[data-chart-error="missing-category-key"]');
    expect(box()).toBeTruthy();
    expect(box()?.textContent).toBe('');
    await waitFor(() =>
      expect(box()?.textContent).toBe(filled(CATALOGUES.ko.chartNotes.noCategoryField, { field: 'gone' })),
    );
  });

  it('falls back to the English note, not to silence', () => {
    namespace.failed = true;
    const { container } = inLanguage('ru', chart({ chartType: 'bar', xAxisKey: 'gone' }));
    expect(container.querySelector('[data-chart-error="missing-category-key"]')?.textContent).toBe(
      'This chart cannot plot its category axis: no row has a gone field.',
    );
  });
});

/** A sentence: the key it reads, what fills its holes and what is drawn as code. */
interface Sentence {
  key: string;
  node: React.ReactElement;
  holes?: Record<string, string | number>;
  code?: string[];
  /** For a count family: the count that selects its plural slot. */
  count?: number;
}

const SENTENCES: Sentence[] = [
  { key: 'noType', node: <NoChartType /> },
  { key: 'unknownType', node: <UnknownChartType type="violin" />, holes: { type: 'violin' } },
  { key: 'tabularType', node: <TabularChartType type="pivot" />, holes: { type: 'pivot' } },
  ...(['xAxisAcross', 'xAxisDown'] as const).map((key) => ({
    key,
    node: <XAxisRefusedSide position="left" categoriesRunDown={key === 'xAxisDown'} />,
    holes: { key: 'xAxis.position', position: 'left' },
    code: ['left', 'xAxis.position'],
  })),
  ...([['yAxisUpLeft', 'left'], ['yAxisUpRight', 'right'], ['yAxisAcrossBottom', 'bottom'], ['yAxisAcrossTop', 'top']] as const).map(
    ([key, drawn]) => ({
      key,
      node: <YAxisRefusedSide index={1} position="named" drawn={drawn} />,
      holes: { key: 'yAxis[1].position', position: 'named' },
      code: ['named', 'yAxis[1].position'],
    }),
  ),
  ...([['yAxisTakenLeft', 'left'], ['yAxisTakenRight', 'right'], ['yAxisTakenBottom', 'bottom'], ['yAxisTakenTop', 'top']] as const).map(
    ([key, drawn]) => ({
      key,
      node: <YAxisTakenSide index={1} position="named" drawn={drawn} />,
      holes: { key: 'yAxis[1].position', position: 'named', first: 'yAxis[0]' },
      code: ['named', 'yAxis[0]', 'yAxis[1].position'],
    }),
  ),
  {
    key: 'yAxisUndrawnOne',
    node: <YAxisUndrawnOfOne index={2} drawnIndex={0} />,
    holes: { entry: 'yAxis[2]', axis: 'yAxis[0]' },
    code: ['yAxis[0]', 'yAxis[2]'],
  },
  ...(['yAxisUndrawnUp', 'yAxisUndrawnAcross'] as const).map((key) => ({
    key,
    node: <YAxisUndrawnOfTwo index={2} valueAxesRunAcross={key === 'yAxisUndrawnAcross'} field={undefined} boundIndex={1} />,
    holes: { entry: 'yAxis[2]' },
    code: ['yAxis[2]'],
  })),
  { key: 'noCategoryField', node: <NoCategoryField field="stage" />, holes: { field: 'stage' }, code: ['stage'] },
  { key: 'noSeriesDeclared', node: <NoSeriesDeclared axis="stage" />, holes: { axis: 'stage' }, code: ['stage'] },
  { key: 'noSeriesReached', node: <NoSeriesReached axis="stage" />, holes: { axis: 'stage' }, code: ['stage'] },
  { key: 'noScaleOneRow', node: <NoScale fields={['a']} total={1} />, holes: { fields: 'a' }, code: ['a'] },
  { key: 'noScaleRows', node: <NoScale fields={['a']} total={4} />, holes: { fields: 'a', total: 4 }, code: ['a'] },
  { key: 'nothingToSize', node: <NothingToSize fields={['a', 'b']} />, holes: { fields: 'a / b' }, code: ['a', 'b'] },
  { key: 'nothingToFlow', node: <NothingToFlow fields={['a', 'b']} />, holes: { fields: 'a / b' }, code: ['a', 'b'] },
  ...([['onePieSeries', 'pie'], ['oneDonutSeries', 'donut'], ['oneFunnelSeries', 'funnel']] as const).map(([key, family]) => ({
    key,
    node: <OneSeriesOnly family={family} series={['Won', 'Lost']} />,
    holes: { total: 2, series: 'Won, Lost' },
    code: ['Lost', 'Won'],
  })),
  { key: 'nothingToPlace', node: <NothingToPlace x="xm" y="ym" />, holes: { x: 'xm', y: 'ym' }, code: ['xm', 'ym'] },
  // One count per plural slot the platform's languages select.
  ...[1, 2, 3, 11, 100].flatMap((count): Sentence[] => [
    { key: 'unsizedRows', count, node: <UnsizedRows count={count} total={200} field="a" />, holes: { count, total: 200, field: 'a' }, code: ['a'] },
    {
      key: 'unplottedPoints',
      count,
      node: <UnplottedPoints count={count} total={200} x="xm" y="ym" />,
      holes: { count, total: 200, x: 'xm', y: 'ym' },
      code: ['xm', 'ym'],
    },
  ]),
];

describe('every chart note is said in the page language', () => {
  it.each(LANGUAGES)('%s', async (code) => {
    const notes = CATALOGUES[code].chartNotes;
    const rules = new Intl.PluralRules(code);
    const { container } = inLanguage(
      code,
      <>
        {SENTENCES.map((sentence, i) => (
          <p key={i} data-case={i}>
            <ChartNote>{sentence.node}</ChartNote>
          </p>
        ))}
        <p data-case="fields"><ChartNote><NoSeriesField fields={['a', 'b']} /></ChartNote></p>
        <p data-case="undrawn-up">
          <ChartNote><YAxisUndrawnOfTwo index={2} valueAxesRunAcross={false} field="visits" boundIndex={1} /></ChartNote>
        </p>
        <p data-case="undrawn-across">
          <ChartNote><YAxisUndrawnOfTwo index={2} valueAxesRunAcross field="visits" boundIndex={0} /></ChartNote>
        </p>
      </>,
    );
    const drawn = (id: string | number) => container.querySelector(`[data-case="${id}"]`) as HTMLElement;
    await waitFor(() => expect(drawn(0).textContent).toBe(notes.noType));

    SENTENCES.forEach((sentence, i) => {
      const key = sentence.count === undefined ? sentence.key : `${sentence.key}_${rules.select(sentence.count)}`;
      expect(notes[key], `${code} says ${key}`).toBeTruthy();
      expect(drawn(i).textContent, key).toBe(filled(notes[key], sentence.holes ?? {}));
      const inCode = [...drawn(i).querySelectorAll('code')].map((el) => el.textContent).sort();
      expect(inCode, `${key}: the names drawn as code`).toEqual(sentence.code ?? []);
    });
    expect(drawn('fields').textContent).toBe(filled(notes.noSeriesField, { fields: `a ${notes.or} b` }));
    const holes = { series: 'series', categories: 'categories', field: 'visits' };
    expect(drawn('undrawn-up').textContent).toBe(
      `${filled(notes.yAxisUndrawnUp, { entry: 'yAxis[2]' })} ${filled(notes.undrawnFieldRight, { ...holes, axis: 'yAxis[1]' })}`,
    );
    expect(drawn('undrawn-across').textContent).toBe(
      `${filled(notes.yAxisUndrawnAcross, { entry: 'yAxis[2]' })} ${filled(notes.undrawnFieldTop, { ...holes, axis: 'yAxis[0]' })}`,
    );
  });
});

describe('the chart draws its notes through the page language', () => {
  const zh = CATALOGUES['zh-Hans'].chartNotes;

  it('in place of the plot', async () => {
    const { container } = inLanguage('zh-Hans', chart({ chartType: 'bar', xAxisKey: 'gone' }));
    await waitFor(() =>
      expect(container.querySelector('[data-chart-error="missing-category-key"]')?.textContent).toBe(
        filled(zh.noCategoryField, { field: 'gone' }),
      ),
    );
  });

  it('under the plot, which stays drawn', async () => {
    const { container } = inLanguage('zh-Hans', chart({ chartType: 'pie' }));
    await waitFor(() =>
      expect(container.querySelector('[data-chart-note="unsized-rows"]')?.textContent).toBe(
        filled(zh.unsizedRows_other, { count: 2, total: 3, field: 'amount' }),
      ),
    );
    expect(container.querySelector('[data-slot="chart"]')).toBeTruthy();
  });

  it('for a chart type it does not draw', async () => {
    const { container } = inLanguage('zh-Hans', chart({ chartType: 'violin' }));
    await waitFor(() =>
      expect(container.querySelector('[data-testid="advanced-chart-unknown-type"]')?.textContent).toBe(
        filled(zh.unknownType, { type: 'violin' }),
      ),
    );
  });
});
