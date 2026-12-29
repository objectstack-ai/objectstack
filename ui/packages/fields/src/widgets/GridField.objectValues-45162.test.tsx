/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A line table draws a field that stores an object as a list draws it
 * (objectstack#45162). It used to write `[object Object]`, read-only, on paper
 * and as the text of an edit box, and what was typed into that box took the
 * place of the object.
 *
 * The expected text of a cell is the text of the list's own cell renderer for
 * the same field, and is written out once beside it.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import * as React from 'react';
import { I18nProvider, LocalizationProvider } from '@object-ui/i18n';
import { PrintPageProvider } from '@object-ui/react';
import { getCellRenderer } from '../index';
import { GridFieldWidget as GridField } from './grid-field/GridFieldWidget';
import { paperSteps } from './grid-field/gridPaper';

afterEach(() => cleanup());

const session = (node: React.ReactNode) => (
  <I18nProvider config={{ defaultLanguage: 'zh', detectBrowserLanguage: false }} persistLanguage={false}>
    <LocalizationProvider value={{ locale: 'zh-CN' }}>{node}</LocalizationProvider>
  </I18nProvider>
);

const ADDRESS = { street: '中策路 1 号', city: '杭州', state: '浙江', postalCode: '310000', country: '中国' };
const CASES: { type: string; value: unknown; text: string }[] = [
  { type: 'address', value: ADDRESS, text: '中国, 310000 浙江, 杭州, 中策路 1 号' },
  { type: 'location', value: { lat: 30.27418, lng: 120.15517 }, text: '30.2742, 120.1552' },
  { type: 'composite', value: { width: 10, height: 20 }, text: 'Width 10 · Height 20' },
  { type: 'record', value: { primary: { score: 9 } }, text: 'Primary (Score 9)' },
  { type: 'repeater', value: [{ a: 1 }, { a: 2 }], text: '2 项' },
  { type: 'json', value: { a: 1 }, text: '{"a":1}' },
  { type: 'video', value: { id: 'f1', name: 'site.mp4', url: '/f1' }, text: 'site.mp4' },
];

const COLUMNS = [{ name: 'item', label: 'Item', type: 'text' }, { name: 'v', label: 'V', type: 'text' }];
const gridOf = (type: string | undefined, value: unknown) => ({
  value: [{ id: '1', item: 'Bearing', v: value }],
  field: { columns: COLUMNS } as never,
  columnFields: type === undefined ? undefined : { v: { type, label: 'V' } },
});
const cellText = (root: Element) =>
  [...root.querySelectorAll('tbody tr:first-child td')][2].textContent!.replace(/\u00a0/g, ' ').trim();

describe('a line table over a field that stores an object (objectstack#45162)', () => {
  it.each(CASES)('$type: read-only, in list mode, in edit and on paper as in a list', ({ type, value, text }) => {
    const Cell = getCellRenderer(type);
    const list = render(session(<Cell value={value} field={{ name: 'v', type } as never} />));
    expect(list.container.textContent!.replace(/\u00a0/g, ' ').trim()).toBe(text);
    cleanup();

    const onChange = vi.fn();
    const grid = gridOf(type, value);
    const ro = render(session(<GridField {...grid} onChange={onChange} readonly />));
    expect(cellText(ro.container)).toBe(text);
    cleanup();

    const listMode = render(session(<GridField {...grid} onChange={onChange} displayMode="list" onRowExpand={() => {}} />));
    expect(cellText(listMode.container)).toBe(text);
    cleanup();

    const edit = render(session(<GridField {...grid} onChange={onChange} />));
    expect(cellText(edit.container)).toBe(text);
    // The text column beside it is typed into; the object is not.
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    cleanup();

    const paper = render(session(
      <PrintPageProvider value={{ paperSize: 'A4' } as never}><GridField {...grid} onChange={onChange} readonly /></PrintPageProvider>,
    ));
    expect(cellText(paper.container)).toBe(text);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('an empty cell of such a field opens no text box either, and reads as empty', () => {
    const { container } = render(session(<GridField {...gridOf('address', null)} onChange={() => {}} />));
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    expect(cellText(container)).toBe('—');
  });

  it('an object of a field the host did not name reads as a list reads an unknown type, and is not typed over', () => {
    const { container } = render(session(<GridField {...gridOf(undefined, { name: 'Hall 3', floor: 2 })} onChange={() => {}} />));
    expect(cellText(container)).toBe('Hall 3');
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
  });

  it('leaves a text column alone: its text, and a list of texts, are typed into as before', () => {
    render(session(<GridField {...gridOf(undefined, 'free text')} onChange={() => {}} />));
    expect(screen.getAllByRole('textbox')).toHaveLength(2);
    cleanup();
    render(session(<GridField {...gridOf(undefined, ['a', 'b'])} onChange={() => {}} />));
    expect(screen.getAllByRole('textbox')).toHaveLength(2);
  });

  it('a key typed in one line draws no other line, on a host that builds its definitions map on every render', () => {
    const drawn: string[] = [];
    const lines = ['l0', 'l1', 'l2'].map((id, i) =>
      Object.defineProperty({ id, item: `Item ${i}` } as Record<string, unknown>, 'v', { get: () => { drawn.push(id); return ADDRESS; } }));
    const def = { type: 'address', label: 'V' };
    const Host = () => {
      const [rows, setRows] = React.useState(lines);
      return <GridField value={rows} onChange={setRows} field={{ columns: COLUMNS } as never} columnFields={{ v: def }} />;
    };
    render(session(<Host />));
    expect(new Set(drawn).size).toBe(3);
    drawn.length = 0;
    fireEvent.change(screen.getAllByRole('textbox')[1], { target: { value: 'Bolt' } });
    expect(screen.getAllByRole<HTMLInputElement>('textbox')[1].value).toBe('Bolt');
    expect(drawn.filter((id) => id !== 'l1')).toEqual([]);
  });

  it('every line follows the definitions: a field named later as an address closes its text box', () => {
    const { value, field, columnFields } = gridOf('address', null);
    const grid = (defs?: typeof columnFields) => session(<GridField value={value} field={field} onChange={() => {}} columnFields={defs} />);
    const { rerender } = render(grid());
    expect(screen.getAllByRole('textbox')).toHaveLength(2);
    rerender(grid(columnFields));
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
  });

  it('gives a printed address the width of its text, and coordinates the room to stay in one piece', () => {
    const css = (type: string, value: unknown) =>
      render(session(
        <PrintPageProvider value={{ paperSize: 'A4' } as never}>
          <GridField {...gridOf(type, value)} onChange={() => {}} readonly />
        </PrintPageProvider>,
      )).container.querySelector('style')!.textContent!;
    const needOf = (whole: boolean, text: string) => paperSteps([
      { whole: false, heading: 'Item', cells: ['Bearing'] },
      { whole, heading: 'V', cells: [text] },
    ])[0].need;
    expect(css('address', ADDRESS)).toContain(`(width >= ${needOf(false, CASES[0].text)}px)`);
    expect(css('location', { lat: 1, lng: 2 })).toContain(`(width >= ${needOf(true, '-00.0000, -000.0000 ')}px)`);
  });
});
