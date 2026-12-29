/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39988 — a field's read face and its in-place editor show the
 * same thing. The record page and the list grid read a value through the same
 * cell renderer (`getCellRenderer`), so each case below renders through the
 * registry, the way both hosts resolve a read-mode value.
 */

import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider, LocalizationProvider } from '@object-ui/i18n';
import { getCellRenderer, resolveCellRendererType, type CellRendererProps } from '../index';
import { BooleanField } from '../widgets/BooleanField';
import { TagsField } from '../widgets/TagsField';
import { FieldEditWidget } from '../FieldEditWidget';

afterEach(() => cleanup());

function renderCell(type: string, value: unknown, field: Record<string, unknown> = {}) {
  const Renderer = getCellRenderer(resolveCellRendererType({ type }) || type);
  return render(<Renderer value={value} field={{ type, ...field } as never} />);
}

describe('objectstack#39988 — a toggle reads as the switch its form draws', () => {
  it('`toggle` draws a switch, checked for true, named by the field', () => {
    renderCell('toggle', true, { name: 'f_toggle', label: 'Toggle' });
    expect(screen.getByRole('switch', { name: 'Toggle' })).toBeChecked();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('`toggle` holding false draws an unchecked switch', () => {
    renderCell('toggle', false, { name: 'f_toggle', label: 'Toggle' });
    expect(screen.getByRole('switch', { name: 'Toggle' })).not.toBeChecked();
  });

  it('the read face and the form control are the same control for both types', () => {
    for (const [type, role] of [['toggle', 'switch'], ['boolean', 'checkbox']] as const) {
      const field = { name: `f_${type}`, label: type, type };
      const read = renderCell(type, true, field);
      const readRole = read.container.querySelector('[role="switch"], [role="checkbox"]')?.getAttribute('role');
      cleanup();
      const edit = render(<BooleanField field={field as never} value onChange={() => {}} />);
      const editRole = edit.container.querySelector('[role="switch"], [role="checkbox"]')?.getAttribute('role');
      cleanup();
      expect(readRole, `${type}: read face`).toBe(role);
      expect(editRole, `${type}: form control`).toBe(role);
    }
  });

  it('an explicit boolean `widget` decides the read face as it decides the form (one map)', () => {
    renderCell('boolean', true, { name: 'f_boolean', label: 'Boolean', widget: 'switch' });
    expect(screen.getByRole('switch', { name: 'Boolean' })).toBeChecked();
  });

  it('CONTROL — `boolean` keeps the checkbox', () => {
    renderCell('boolean', true, { name: 'f_boolean', label: 'Boolean' });
    expect(screen.getByRole('checkbox', { name: 'Boolean' })).toBeChecked();
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('CONTROL — a non-boolean toggle value draws "No value" and no control', () => {
    const { container } = renderCell('toggle', 'true', { name: 'f_toggle', label: 'Toggle' });
    expect(screen.queryByRole('switch')).toBeNull();
    expect(container.querySelector('[data-slot="empty-value"]')).not.toBeNull();
  });
});

describe('objectstack#39988 — a tag reads as it is stored, the text its editor lists', () => {
  const TAGS = { name: 'f_tags', label: 'Tags', type: 'tags' };

  it('the read face draws `alpha`, `beta` — not humanized to `Alpha`, `Beta`', () => {
    renderCell('tags', ['alpha', 'beta'], TAGS);
    expect(screen.getByText('alpha')).toBeInTheDocument();
    expect(screen.getByText('beta')).toBeInTheDocument();
    expect(screen.queryByText('Alpha')).toBeNull();
  });

  it('the read face and the in-cell editor list show the same words', () => {
    const value = ['alpha', 'in_progress', 'Mixed Case'];
    const read = renderCell('tags', value, TAGS);
    const readWords = Array.from(read.container.querySelectorAll('[data-select-badge]')).map((b) => b.textContent);
    cleanup();
    render(<TagsField field={TAGS as never} value={value} onChange={() => {}} inCell />);
    const editWords = screen.getAllByRole('option').map((o) => o.textContent?.trim());
    expect(readWords).toEqual(value);
    for (const word of value) expect(editWords).toContain(word);
  });

  it('a tag naming a declared option still reads as the option label', () => {
    renderCell('tags', ['vip'], { ...TAGS, options: [{ value: 'vip', label: 'VIP customer' }] });
    expect(screen.getByText('VIP customer')).toBeInTheDocument();
  });

  it('CONTROL — a `multiselect` code with no option keeps its humanized words', () => {
    renderCell('multiselect', ['in_progress'], { name: 'f_ms', type: 'multiselect' });
    expect(screen.getByText('In Progress')).toBeInTheDocument();
  });
});

/**
 * The date-family faces in a session locale. `useDisplayLocale()` reads the
 * tenant locale first, so the tag is set there; the suite runs in UTC.
 */
function renderFace(locale: string, type: string, value: unknown, host: Partial<CellRendererProps> = {}) {
  const Renderer = getCellRenderer(type);
  const { container } = render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <LocalizationProvider value={{ locale }}>
        <Renderer value={value} field={{ type, name: `f_${type}` } as never} {...host} />
      </LocalizationProvider>
    </I18nProvider>,
  );
  const text = container.textContent ?? '';
  cleanup();
  return text;
}

/** What `DetailSection` hands a section row's cell (a record page). */
const RECORD_PAGE: Partial<CellRendererProps> = { alwaysShowYear: true, absoluteDate: true };
/** What a list grid column hands its cell. */
const GRID_COLUMN: Partial<CellRendererProps> = { inGridColumn: true };

describe('objectstack#39988 — a date and a date/time write one day one way', () => {
  it('zh-CN record page: `2026年6月17日` and `2026年6月17日 下午10:30`', () => {
    expect(renderFace('zh-CN', 'date', '2026-06-17', RECORD_PAGE)).toBe('2026年6月17日');
    expect(renderFace('zh-CN', 'datetime', '2026-06-17T22:30:00.000Z', RECORD_PAGE)).toBe('2026年6月17日 下午10:30');
  });

  it('en record page: `Jun 17, 2026` and `Jun 17, 2026 10:30 pm`', () => {
    expect(renderFace('en-US', 'date', '2026-06-17', RECORD_PAGE)).toBe('Jun 17, 2026');
    expect(renderFace('en-US', 'datetime', '2026-06-17T22:30:00.000Z', RECORD_PAGE)).toBe('Jun 17, 2026 10:30 pm');
  });

  it.each(['zh-CN', 'en-US', 'de-DE', 'ja-JP'])('%s: the date/time cell starts with the date cell, on the record page and in the grid', (locale) => {
    // A past year, so the grid's date cell writes its year too (it drops only
    // the current one) and the two faces are comparable in both hosts.
    for (const host of [RECORD_PAGE, GRID_COLUMN]) {
      const day = renderFace(locale, 'date', '2024-06-17', host);
      const instant = renderFace(locale, 'datetime', '2024-06-17T22:30:00.000Z', host);
      expect(instant.startsWith(`${day} `), `${locale}: "${instant}" starts with "${day} "`).toBe(true);
    }
  });

  it('the grid cell and the record page draw the same date/time', () => {
    for (const locale of ['zh-CN', 'en-US']) {
      expect(renderFace(locale, 'datetime', '2026-06-17T22:30:00.000Z', GRID_COLUMN))
        .toBe(renderFace(locale, 'datetime', '2026-06-17T22:30:00.000Z', RECORD_PAGE));
    }
  });

  it('CONTROL — the date/time face is no longer the numeric one', () => {
    expect(renderFace('zh-CN', 'datetime', '2026-06-17T22:30:00.000Z', RECORD_PAGE)).not.toContain('2026/6/17');
    expect(renderFace('en-US', 'datetime', '2026-06-17T22:30:00.000Z', RECORD_PAGE)).not.toContain('6/17/2026');
  });
});

describe('objectstack#39988 — a time reads its clock as the date/time beside it does', () => {
  it('zh-CN: `14:30:00` reads `下午2:30`, the time half of the date/time face', () => {
    expect(renderFace('zh-CN', 'time', '14:30:00')).toBe('下午2:30');
    expect(renderFace('zh-CN', 'datetime', '2026-06-17T14:30:00.000Z').endsWith(' 下午2:30')).toBe(true);
  });

  it('en: `14:30:00` reads `2:30 pm`, the time half of the date/time face', () => {
    expect(renderFace('en-US', 'time', '14:30:00')).toBe('2:30 pm');
    expect(renderFace('en-US', 'datetime', '2026-06-17T14:30:00.000Z').endsWith(' 2:30 pm')).toBe(true);
  });

  it('seconds show only when the stored value has some', () => {
    expect(renderFace('en-US', 'time', '14:30:15')).toBe('2:30:15 pm');
    expect(renderFace('zh-CN', 'time', '09:05:07')).toBe('上午9:05:07');
    expect(renderFace('en-US', 'time', '09:05')).toBe('9:05 am');
  });

  it('the grid cell and the record page draw the same time', () => {
    expect(renderFace('zh-CN', 'time', '14:30:00', GRID_COLUMN)).toBe(renderFace('zh-CN', 'time', '14:30:00', RECORD_PAGE));
  });

  it('CONTROL — an empty time draws "No value"; a value that is no time of day keeps its text', () => {
    expect(renderFace('en-US', 'time', '')).toBe(renderFace('en-US', 'text', ''));
    expect(renderFace('en-US', 'time', 'soon')).toBe('soon');
  });
});

describe('objectstack#39988 — a figure\'s in-place editor keeps the side its read face draws it on', () => {
  const FIGURES = [
    { name: 'f_number', type: 'number', value: 420 },
    { name: 'f_currency', type: 'currency', currency: 'USD', value: 1299.95 },
    { name: 'f_percent', type: 'percent', value: 0.75 },
  ] as const;

  const editorInput = (container: HTMLElement) =>
    container.querySelector('input[data-in-cell-input]') as HTMLInputElement;

  it('the record page\'s read face draws the figure on the left', () => {
    for (const { value, ...field } of FIGURES) {
      const { container } = renderCell(field.type, value, field);
      expect(container.querySelector('.text-right, .justify-end'), `${field.type}: read face`).toBeNull();
      cleanup();
    }
  });

  it('a host that hands no side (the record page) gets an editor typing on the left', () => {
    for (const { value, ...field } of FIGURES) {
      const { container } = render(<FieldEditWidget field={field as never} value={value} onChange={() => {}} inCell />);
      const input = editorInput(container);
      expect(input?.type, field.type).toBe('number');
      expect(input.className, `${field.type}: editor`).not.toContain('text-right');
      cleanup();
    }
  });

  it('a host that hands `end` (a right-aligned list column) gets an editor typing on the right', () => {
    for (const { value, ...field } of FIGURES) {
      const { container } = render(
        <FieldEditWidget field={field as never} value={value} onChange={() => {}} inCell inCellAlign="end" />,
      );
      expect(editorInput(container).className, `${field.type}: editor`).toContain('text-right');
      cleanup();
    }
  });

  it('CONTROL — the side reaches the input only; no `inCellAlign` attribute lands on the DOM', () => {
    const { container } = render(
      <FieldEditWidget field={FIGURES[0] as never} value={420} onChange={() => {}} inCell inCellAlign="end" />,
    );
    expect(container.querySelector('[inCellAlign], [incellalign]')).toBeNull();
  });
});
