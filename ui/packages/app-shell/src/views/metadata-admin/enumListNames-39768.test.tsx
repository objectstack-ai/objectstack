// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39768 — a select whose form row declares no options shows the
 * names the Studio string table has for the same setting, not the stored
 * values: a joined report block's sort direction and type, an action's variant,
 * a dashboard widget's color, a menu entry's badge style and record mode, where
 * an action opens, a page's template, a list's row height and row selection.
 */

// The form reaches these dynamic imports; their first load is paid at
// collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/metadata-core';
import '@objectstack/lint';
import '@objectstack/formula/formula-return';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { z } from 'zod';
import { ActionSchema, DashboardWidgetSchema, ListViewSchema, ObjectNavItemSchema, PageSchema, ReportSchema } from '@objectstack/spec/ui';
import { I18nProvider } from '@object-ui/i18n';
import { STUDIO_LANGUAGE_CODES, loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import { translateEnumOption, translateSortRowColumn } from './i18n.js';
import { SchemaForm } from './SchemaForm.js';
import { getReportForm, getReportSchema } from './report-schema.js';

afterEach(cleanup);

type Json = { properties?: Record<string, Json>; items?: Json; enum?: string[] };
const json = (schema: z.ZodType) => z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Json;
const block = json(ReportSchema).properties?.blocks?.items?.properties;
const nav = json(ObjectNavItemSchema).properties;

/** Each list as the spec declares it, by the field a form shows it in. */
const LISTS: Array<[what: string, field: string, values: string[] | undefined]> = [
  ['a report block’s sort direction', 'direction', block?.order?.items?.properties?.direction?.enum],
  ['a report block’s type', 'type', block?.type?.enum],
  ['a report’s type', 'type', json(ReportSchema).properties?.type?.enum],
  ['an action’s variant', 'variant', json(ActionSchema).properties?.variant?.enum],
  ['a widget’s color', 'colorVariant', json(DashboardWidgetSchema).properties?.colorVariant?.enum],
  ['a menu entry’s badge style', 'badgeVariant', nav?.badgeVariant?.enum],
  ['where an action opens its link', 'openIn', json(ActionSchema).properties?.openIn?.enum],
  ['where an action goes after it succeeds', 'openIn', json(ActionSchema).properties?.onSuccess?.properties?.openIn?.enum],
  ['a page’s template', 'template', json(PageSchema).properties?.template?.enum],
  ['a list’s row height', 'rowHeight', json(ListViewSchema).properties?.rowHeight?.enum],
  ['a list’s row selection', 'type', json(ListViewSchema).properties?.selection?.properties?.type?.enum],
  ['a menu entry’s record mode', 'recordMode', nav?.recordMode?.enum],
];

describe('a value list the string table names', () => {
  it.each(LISTS)('%s: every value has its own name, in every language of the table', async (_what, field, values) => {
    expect(values?.length).toBeGreaterThan(1);
    for (const language of STUDIO_LANGUAGE_CODES) {
      const words = Object.values(await loadStudioCatalogue(language));
      const names = values!.map((value) => translateEnumOption(field, value, language, values));
      for (const [i, value] of values!.entries()) {
        expect(names[i], `${language} ${value}`).not.toBe(value);
        expect(words, `${language} ${value}`).toContain(names[i]);
      }
      expect(new Set(names).size, language).toBe(values!.length);
    }
  });

  it('CONTROL — another list that shares a value keeps its own words', () => {
    expect(translateEnumOption('variant', 'primary', 'en-US', ['primary', 'outline'])).toBe('primary');
    expect(translateEnumOption('order', 'asc', 'en-US', ['asc', 'desc', 'text', '2dsphere'])).toBe('asc');
  });
});

describe('the columns of a sort row', () => {
  it('CONTROL — `by` and `direction` of a row with another list keep their own names', () => {
    expect(translateSortRowColumn('direction', ['in', 'out'], 'zh-CN')).toBeUndefined();
    expect(translateSortRowColumn('by', undefined, 'zh-CN')).toBeUndefined();
    expect(translateSortRowColumn('field', ['asc', 'desc'], 'zh-CN')).toBeUndefined();
  });
});

describe('a joined report block in the form', () => {
  const report = {
    name: 'stock',
    label: 'Stock',
    type: 'joined',
    blocks: [{ name: 'sales', type: 'summary', dataset: 'orders', values: ['amount'], order: [{ by: 'amount', direction: 'desc' }] }],
  };
  /** The block's selects, by the text they show. */
  const shown = (language: string) => {
    render(
      <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
        <SchemaForm schema={getReportSchema()} form={getReportForm(language)} value={report} onChange={() => {}} />
      </I18nProvider>,
    );
    const opener = screen.queryByRole('button', { name: /^#1/ });
    if (opener && !screen.queryByRole('table')) fireEvent.click(opener);
    return { all: screen.getAllByRole('combobox').map((el) => el.textContent), table: screen.getByRole('table') };
  };

  it('names the type and the direction, and the direction’s text stays on one line', () => {
    const { all, table } = shown('en-US');
    expect(all).toEqual(expect.arrayContaining(['Summary', 'Descending']));
    expect(within(table).getAllByRole('columnheader').slice(0, 2).map((el) => el.textContent)).toEqual(['Sort By*', 'Direction']);
    expect(within(table).getByRole('combobox')).toHaveTextContent('Descending');
    // Chinese breaks between any two characters: without it the column shrinks
    // to the first one. jsdom does no layout, so the rule itself is held.
    expect(within(table).getByRole('combobox')).toHaveClass('[&>span]:whitespace-nowrap');
  });

  it('in Chinese too', async () => {
    await loadStudioCatalogue('zh');
    const { all, table } = shown('zh-CN');
    expect(all).toEqual(expect.arrayContaining(['汇总', '降序']));
    expect(within(table).getAllByRole('columnheader').slice(0, 2).map((el) => el.textContent)).toEqual(['排序依据*', '排序方向']);
  });
});
