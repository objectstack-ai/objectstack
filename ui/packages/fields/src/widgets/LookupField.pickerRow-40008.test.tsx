/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A lookup's candidate row reads what the referenced object declares —
 * objectstack#40008, ruling A.
 *
 * Each row is one line: the record's picture (the object's `imageField`) or
 * the object's icon, its name, then the first one or two of the object's own
 * `highlightFields` the record holds, as plain read text joined by "·". A
 * lookup can override that with its own `descriptionField`, then its authored
 * `lookupColumns`. A `boolean` reads as its label, and only when true, so
 * `sys_user`'s `email_verified` never draws a checkbox in a row the user
 * clicks. The value the field holds is pinned first and checked, and the
 * pinned footer offers Create, Browse all and Clear.
 *
 * jsdom has no layout, so "that fit" (the renderer hides a value the row cannot
 * hold) is read in a browser; the pull request records it. Here: which fields
 * a row reads, in which order, and in which face.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, act, fireEvent, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider } from '@object-ui/i18n';
import { LookupField } from './LookupField';
// Installs the cell-renderer resolver the row draws its values with.
import '../index';

type SchemaField = { type: string; label: string; [key: string]: unknown };

const ACCOUNT_FIELDS: Record<string, SchemaField> = {
  name: { type: 'text', label: 'Account Name' },
  status: {
    type: 'select',
    label: 'Status',
    options: [{ value: 'active', label: 'Active', color: '#10B981' }],
  },
  industry: {
    type: 'select',
    label: 'Industry',
    options: [{ value: 'manufacturing', label: 'Manufacturing' }],
  },
  annual_revenue: { type: 'currency', label: 'Annual Revenue' },
  website: { type: 'url', label: 'Website' },
  phone: { type: 'phone', label: 'Phone' },
  logo: { type: 'image', label: 'Logo' },
};

const ACCOUNT = {
  name: 'account',
  icon: 'building-2',
  color: 'blue',
  nameField: 'name',
  highlightFields: ['status', 'industry', 'annual_revenue'],
  fields: ACCOUNT_FIELDS,
};

const USER = {
  name: 'sys_user',
  nameField: 'name',
  highlightFields: ['name', 'email', 'email_verified'],
  fields: {
    name: { type: 'text', label: 'Name' },
    email: { type: 'email', label: 'Email' },
    email_verified: { type: 'boolean', label: 'Email verified' },
    image: { type: 'url', label: 'Profile Image' },
  } as Record<string, SchemaField>,
};

function makeDataSource(schema: Record<string, unknown>, rows: Record<string, unknown>[]) {
  return {
    find: vi.fn(async () => ({ data: rows, total: rows.length })),
    findOne: vi.fn(async (_o: string, id: string) => rows.find((r) => r.id === id) ?? null),
    getObjectSchema: vi.fn(async () => schema),
  };
}

/** The field, holding its own value as a form would, so a pick re-renders it. */
function Controlled({ initial, onChange, ...rest }: { initial: unknown; onChange?: (v: unknown) => void; [k: string]: unknown }) {
  const [value, setValue] = React.useState<unknown>(initial);
  return (
    <LookupField
      {...(rest as unknown as React.ComponentProps<typeof LookupField>)}
      value={value as never}
      onChange={(v: unknown) => {
        setValue(v);
        onChange?.(v);
      }}
    />
  );
}

async function openPicker(opts: {
  schema: Record<string, unknown>;
  rows: Record<string, unknown>[];
  field?: Record<string, unknown>;
  value?: unknown;
  waitFor: string;
  onChange?: (v: unknown) => void;
  multiple?: boolean;
  wrap?: (node: React.ReactElement) => React.ReactElement;
}): Promise<void> {
  const dataSource = makeDataSource(opts.schema, opts.rows);
  const node = (
    <Controlled
      initial={opts.value}
      onChange={opts.onChange}
      dataSource={dataSource as never}
      field={{ reference: opts.schema.name, ...(opts.multiple ? { multiple: true } : {}), ...(opts.field ?? {}) } as never}
    />
  );
  render(opts.wrap ? opts.wrap(node) : node);
  // The rows read the referenced object's schema; let it land first.
  await waitFor(() => expect(dataSource.getObjectSchema).toHaveBeenCalled());
  await act(async () => {
    fireEvent.click(screen.getByTestId('lookup-trigger'));
  });
  await waitFor(() => expect(screen.getAllByRole('option').length).toBeGreaterThan(0));
  await waitFor(() => expect(rowOf(opts.waitFor)).not.toBeNull());
}

/** The candidate row whose name is `name`. */
function rowOf(name: string): HTMLElement | null {
  return (
    screen
      .queryAllByRole('option')
      .find((o) => o.querySelector('[data-lookup-option-name]')?.textContent === name) ?? null
  );
}

/** The fields a row reads after its name, in order. */
function fieldsOf(row: HTMLElement): string[] {
  return Array.from(row.querySelectorAll<HTMLElement>('[data-lookup-preview]')).map(
    (el) => el.getAttribute('data-lookup-preview')!,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('LookupField candidate row: name + the object\'s own highlight fields (objectstack#40008)', () => {
  it('reads the first two highlightFields as plain text joined by "·", never a badge', async () => {
    await openPicker({
      schema: ACCOUNT,
      rows: [{ id: 'a1', name: 'Acme', status: 'active', industry: 'manufacturing', annual_revenue: 12000000 }],
      waitFor: 'Acme',
    });
    await waitFor(() => expect(fieldsOf(rowOf('Acme')!)).toEqual(['status', 'industry']));
    const row = rowOf('Acme')!;
    const preview = within(row).getByTestId('lookup-option-preview');
    expect(preview.textContent).toBe('·Active·Manufacturing');
    // The third highlight field does not show: two at most.
    expect(row.querySelector('[data-lookup-preview="annual_revenue"]')).toBeNull();
    // A select reads as its option label, not as a coloured badge.
    expect(row.querySelector('[data-lookup-preview="status"] [title="Active"]')).toBeNull();
    expect(row.querySelector('[style*="background"]')).toBeNull();
  });

  it('skips a highlight field the record leaves empty and takes the next one', async () => {
    await openPicker({
      schema: ACCOUNT,
      rows: [{ id: 'a2', name: 'Globex', status: null, industry: 'manufacturing', annual_revenue: 500 }],
      waitFor: 'Globex',
    });
    await waitFor(() => expect(fieldsOf(rowOf('Globex')!)).toEqual(['industry', 'annual_revenue']));
  });

  it('reads a boolean as its label only when true, and never draws a checkbox', async () => {
    await openPicker({
      schema: USER,
      rows: [
        { id: 'u1', name: 'Zhang San', email: 'zhang@example.com', email_verified: true },
        { id: 'u2', name: 'Li Si', email: 'li@example.com', email_verified: false },
      ],
      waitFor: 'Zhang San',
    });
    await waitFor(() => expect(fieldsOf(rowOf('Zhang San')!)).toEqual(['email', 'email_verified']));
    const verified = rowOf('Zhang San')!;
    expect(verified.querySelector('[data-lookup-preview="email_verified"]')!.textContent).toBe('Email verified');
    // An unverified person shows nothing for the flag.
    expect(fieldsOf(rowOf('Li Si')!)).toEqual(['email']);
    for (const option of screen.getAllByRole('option')) {
      expect(within(option).queryByRole('checkbox')).toBeNull();
      expect(option.querySelector('input[type="checkbox"], button[role="checkbox"]')).toBeNull();
    }
    // The name field (also the first highlight field) is the row's name, not a value after it.
    expect(verified.querySelector('[data-lookup-preview="name"]')).toBeNull();
  });

  it('lets the lookup\'s descriptionField override everything, alone', async () => {
    await openPicker({
      schema: ACCOUNT,
      rows: [{ id: 'a3', name: 'Initech', status: 'active', industry: 'manufacturing', website: 'initech.example' }],
      field: { descriptionField: 'website', lookupColumns: ['name', 'industry'] },
      waitFor: 'Initech',
    });
    await waitFor(() => expect(fieldsOf(rowOf('Initech')!)).toEqual(['website']));
  });

  it('lets authored lookupColumns override the object\'s highlightFields', async () => {
    await openPicker({
      schema: ACCOUNT,
      rows: [{ id: 'a4', name: 'Umbrella', status: 'active', industry: 'manufacturing', phone: '+1 555 0100', website: 'u.example' }],
      field: { lookupColumns: ['name', 'phone', 'website', 'industry'] },
      waitFor: 'Umbrella',
    });
    await waitFor(() => expect(fieldsOf(rowOf('Umbrella')!)).toEqual(['phone', 'website']));
  });

  it('draws the object\'s icon when it declares no picture, and the imageField when it does', async () => {
    await openPicker({
      schema: ACCOUNT,
      rows: [{ id: 'a5', name: 'Hooli', logo: 'https://cdn.example/hooli.png' }],
      waitFor: 'Hooli',
    });
    expect(rowOf('Hooli')!.querySelector('[data-lookup-option-picture="icon"] [data-object-icon-tile="blue"]')).not.toBeNull();
    cleanup();

    await openPicker({
      schema: { ...ACCOUNT, imageField: 'logo' },
      rows: [{ id: 'a5', name: 'Hooli', logo: 'https://cdn.example/hooli.png' }],
      waitFor: 'Hooli',
    });
    expect(rowOf('Hooli')!.querySelector('[data-lookup-option-picture="avatar"]')).not.toBeNull();
    expect(rowOf('Hooli')!.querySelector('[data-lookup-option-picture="icon"]')).toBeNull();
  });

  it('pins the held value first and checks it', async () => {
    const rows = [
      { id: 'a6', name: 'Alpha' },
      { id: 'a7', name: 'Bravo' },
      { id: 'a8', name: 'Charlie' },
    ];
    await openPicker({ schema: ACCOUNT, rows, value: 'a8', waitFor: 'Charlie' });
    await waitFor(() => {
      const options = screen.getAllByRole('option');
      expect(options[0].querySelector('[data-lookup-option-name]')!.textContent).toBe('Charlie');
    });
    const options = screen.getAllByRole('option');
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    expect(options[0]).toHaveAttribute('data-lookup-pinned');
    expect(within(options[0]).getByTestId('lookup-option-check')).not.toHaveClass('invisible');
    // Listed once: not again among the rest.
    expect(options.filter((o) => o.querySelector('[data-lookup-option-name]')!.textContent === 'Charlie')).toHaveLength(1);
    expect(within(options[1]).getByTestId('lookup-option-check')).toHaveClass('invisible');
  });

  it('offers Browse all and Clear in the pinned footer', async () => {
    await openPicker({ schema: ACCOUNT, rows: [{ id: 'a9', name: 'Delta' }], value: 'a9', waitFor: 'Delta' });
    const footer = screen.getByTestId('lookup-panel-footer');
    expect(within(footer).getByTestId('lookup-footer-browse-all')).toBeInTheDocument();
    expect(within(footer).getByTestId('lookup-footer-clear')).toBeInTheDocument();
  });

  it('Clear empties a single-value field', async () => {
    const onChange = vi.fn();
    await openPicker({ schema: ACCOUNT, rows: [{ id: 'a9', name: 'Delta' }], value: 'a9', waitFor: 'Delta', onChange });
    await act(async () => {
      fireEvent.click(screen.getByTestId('lookup-footer-clear'));
    });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it('Clear empties a multi-value field to an empty list', async () => {
    const onChange = vi.fn();
    await openPicker({
      schema: ACCOUNT,
      rows: [{ id: 'a9', name: 'Delta' }, { id: 'a10', name: 'Echo' }],
      value: ['a9', 'a10'],
      multiple: true,
      waitFor: 'Delta',
      onChange,
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('lookup-footer-clear'));
    });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith([]);
  });

  it('Browse all opens the full record picker', async () => {
    await openPicker({ schema: ACCOUNT, rows: [{ id: 'a9', name: 'Delta' }], value: 'a9', waitFor: 'Delta' });
    expect(screen.queryByTestId('record-picker-dialog')).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByTestId('lookup-footer-browse-all'));
    });
    await waitFor(() => expect(screen.getByTestId('record-picker-dialog')).toBeInTheDocument());
  });

  it('keeps the order pinned at open while multi-select rows are toggled', async () => {
    const rows = [
      { id: 'm1', name: 'Alpha' },
      { id: 'm2', name: 'Bravo' },
      { id: 'm3', name: 'Charlie' },
    ];
    await openPicker({ schema: ACCOUNT, rows, value: ['m3'], multiple: true, waitFor: 'Charlie' });
    const order = () =>
      screen.getAllByRole('option').map((o) => o.querySelector('[data-lookup-option-name]')!.textContent);
    await waitFor(() => expect(order()).toEqual(['Charlie', 'Alpha', 'Bravo']));
    // Pick Bravo: it is checked where it stands; nothing moves until the list is reopened.
    await act(async () => {
      fireEvent.click(rowOf('Bravo')!);
    });
    await waitFor(() => expect(rowOf('Bravo')).toHaveAttribute('aria-selected', 'true'));
    expect(order()).toEqual(['Charlie', 'Alpha', 'Bravo']);
    // Unpick the pinned one: it stays first, now unchecked.
    await act(async () => {
      fireEvent.click(rowOf('Charlie')!);
    });
    await waitFor(() => expect(rowOf('Charlie')).toHaveAttribute('aria-selected', 'false'));
    expect(order()).toEqual(['Charlie', 'Alpha', 'Bravo']);
  });

  it('reads a true boolean as its translated field label', async () => {
    const bundle = { 'zh-Hans': { testapp: { fields: { sys_user: { email_verified: '邮箱已验证' } } } } };
    await openPicker({
      schema: USER,
      rows: [{ id: 'u1', name: 'Zhang San', email: 'zhang@example.com', email_verified: true }],
      waitFor: 'Zhang San',
      wrap: (node) => (
        <I18nProvider config={{ defaultLanguage: 'zh-Hans', detectBrowserLanguage: false, resources: bundle }}>
          {node}
        </I18nProvider>
      ),
    });
    await waitFor(() =>
      expect(rowOf('Zhang San')!.querySelector('[data-lookup-preview="email_verified"]')!.textContent).toBe('邮箱已验证'),
    );
  });
});

/**
 * "The first one or two that fit": the row keeps its name, and a value the
 * line cannot hold beside the whole name leaves whole, with every value after
 * it. jsdom has no layout, so the line is modelled: the name takes what the
 * shown values leave, and a value never shrinks.
 */
describe('LookupField candidate row: a value that does not fit leaves whole (objectstack#40008)', () => {
  const NAME_WIDTH = 100;
  const VALUE_WIDTH: Record<string, number> = { status: 80, industry: 90 };
  let lineWidth = 0;

  const lineOf = (el: HTMLElement) => el.closest<HTMLElement>('[data-lookup-option-name]')?.parentElement ?? null;
  function shownValuesWidth(line: HTMLElement): number {
    return Array.from(line.querySelectorAll<HTMLElement>('[data-lookup-preview-segment]'))
      .filter((s) => !s.hidden)
      .reduce((sum, s) => sum + 4 + (VALUE_WIDTH[s.getAttribute('data-lookup-preview-segment')!] ?? 0), 0);
  }
  function stubRowLayout(): void {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      if (this.hasAttribute('data-lookup-option-name')) {
        const line = lineOf(this)!;
        return Math.max(0, Math.min(NAME_WIDTH, lineWidth - shownValuesWidth(line)));
      }
      return 0;
    });
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute('data-lookup-option-name') ? NAME_WIDTH : 0;
    });
  }
  const shown = () =>
    Array.from(rowOf('Acme')!.querySelectorAll<HTMLElement>('[data-lookup-preview-segment]'))
      .filter((s) => !s.hidden)
      .map((s) => s.getAttribute('data-lookup-preview-segment'));

  it.each([
    [400, ['status', 'industry'], false],
    // The second value would cut the name: it leaves, the first stays.
    [250, ['status'], false],
    // Not even one value fits beside the whole name.
    [150, [], false],
    // The name alone is cut: it carries its whole text as its title.
    [60, [], true],
  ])('on a %ipx line shows %j', async (width, expected, nameTitled) => {
    lineWidth = width;
    stubRowLayout();
    await openPicker({
      schema: ACCOUNT,
      rows: [{ id: 'a1', name: 'Acme', status: 'active', industry: 'manufacturing' }],
      waitFor: 'Acme',
    });
    await waitFor(() => expect(fieldsOf(rowOf('Acme')!)).toEqual(['status', 'industry']));
    expect(shown()).toEqual(expected);
    const name = rowOf('Acme')!.querySelector('[data-lookup-option-name]')!;
    expect(name.getAttribute('title')).toBe(nameTitled ? 'Acme' : null);
  });
});
