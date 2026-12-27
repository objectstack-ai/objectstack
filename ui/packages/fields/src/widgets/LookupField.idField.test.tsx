// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Regression (objectstack #3508): a lookup whose committed value is NOT the
 * primary id (`idField: 'name'` — e.g. approval `position` approvers, which
 * the engine routes by machine name) must hydrate its display label by
 * FILTERING on that field. The old path always called `findOne(object, value)`
 * — a primary-id GET — so a stored machine name never resolved and the field
 * showed an empty placeholder over a real value.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, act, fireEvent } from '@testing-library/react';
import { SchemaRendererContext } from '@object-ui/react';
import { LookupField } from './LookupField';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('LookupField — idField hydration (#3508)', () => {
  it('hydrates by filtering on idField when it is not the primary id', async () => {
    const find = vi.fn(async () => ({
      data: [{ id: 'pos_1', name: 'sales_manager', label: 'Sales Manager' }],
    }));
    const findOne = vi.fn(async () => null);
    render(
      <LookupField
        value="sales_manager"
        onChange={() => {}}
        dataSource={{ find, findOne } as never}
        field={{
          reference: 'sys_position',
          idField: 'name',
          displayField: 'label',
          multiple: false,
        } as never}
      />,
    );
    await waitFor(() => expect(find).toHaveBeenCalled());
    // The stored machine name is not a primary id — findOne(object, name)
    // would 404; hydration must go through $filter on the committed field.
    expect(findOne).not.toHaveBeenCalled();
    const hydration = find.mock.calls.find(
      (c) => (c as unknown[])[1] && ((c as never[])[1] as { $filter?: Record<string, unknown> }).$filter?.name === 'sales_manager',
    );
    expect(hydration).toBeTruthy();
  });

  it('keeps findOne hydration for the default primary-id lookup', async () => {
    const find = vi.fn(async () => ({ data: [] }));
    const findOne = vi.fn(async () => ({ id: 'u1', name: 'Ada' }));
    render(
      <LookupField
        value="u1"
        onChange={() => {}}
        dataSource={{ find, findOne } as never}
        field={{ reference: 'sys_user', multiple: false } as never}
      />,
    );
    await waitFor(() => expect(findOne).toHaveBeenCalledWith('sys_user', 'u1'));
  });
});

/**
 * objectstack#43251: the reference a pick stores, and the title it reads as,
 * are the option's own. A field of the target object named `value` or `label`
 * replaces neither. This is the widget the record form draws.
 */
describe('LookupField: a target with fields named `value` and `label` (objectstack#43251)', () => {
  const ROWS = [
    { id: 'rc1', code: 'RC-1', name: 'Senior consultant', value: 42, label: 'L-senior' },
    { id: 'rc2', code: 'RC-2', name: 'Junior consultant', value: 43, label: 'L-junior' },
    // Its `value` is another record's id: the worst case, a wrong but existing reference.
    { id: 'rc3', code: 'RC-3', name: 'Partner', value: 'rc1', label: 'L-partner' },
  ];
  const makeSource = (highlightFields: string[] = []) => ({
    getObjectSchema: vi.fn(async () => ({
      name: 'rate_card',
      nameField: 'name',
      highlightFields,
      fields: { name: { type: 'text' }, code: { type: 'text' }, value: { type: 'text' }, label: { type: 'text' } },
    })),
    find: vi.fn(async (_object: string, params?: { $filter?: Record<string, { $in?: unknown[] } | unknown> }) => {
      const wanted = Object.entries(params?.$filter ?? {});
      const hits = ROWS.filter((r) =>
        wanted.every(([k, v]) => {
          const held = (r as Record<string, unknown>)[k];
          const list = (v as { $in?: unknown[] } | null)?.$in;
          return list ? list.includes(held) : held === v;
        }),
      );
      return { data: hits.map((r) => ({ ...r })), total: hits.length };
    }),
    findOne: vi.fn(async (_object: string, id: string) => ROWS.find((r) => r.id === id) ?? null),
  });

  function Form({ initial, field, ds, onChange }: {
    initial: unknown;
    field?: Record<string, unknown>;
    ds: ReturnType<typeof makeSource>;
    onChange: (v: unknown) => void;
  }) {
    const [value, setValue] = React.useState(initial);
    return (
      <SchemaRendererContext.Provider value={{ dataSource: ds } as never}>
        <LookupField
          value={value as never}
          onChange={(v: unknown) => { setValue(v); onChange(v); }}
          field={{ reference: 'rate_card', multiple: false, ...field } as never}
        />
      </SchemaRendererContext.Provider>
    );
  }

  async function show(initial: unknown, field?: Record<string, unknown>, ds = makeSource()) {
    const onChange = vi.fn();
    render(<Form initial={initial} field={field} ds={ds} onChange={onChange} />);
    await waitFor(() => expect(ds.getObjectSchema).toHaveBeenCalled());
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    return onChange;
  }
  const open = () => act(async () => { fireEvent.click(screen.getByTestId('lookup-trigger')); });
  const option = (title: string) =>
    waitFor(() => {
      const el = screen.getAllByRole('option').find((o) => o.querySelector(`[title="${title}"]`) ?? o.getAttribute('title') === title);
      if (!el) throw new Error(`${title} not offered`);
      return el;
    });

  it('the dropdown commits the id, and the field reads as the record', async () => {
    const onChange = await show(null);
    await open();
    const el = await option('Partner');
    await act(async () => { fireEvent.click(el); });
    expect(onChange).toHaveBeenLastCalledWith('rc3');
    expect(screen.getByTestId('lookup-trigger')).toHaveTextContent('Partner');
  });

  it('the browse-all table commits the id, and the field reads as the record', async () => {
    const onChange = await show(null);
    await open();
    await act(async () => { fireEvent.click(screen.getByTestId('browse-all-records')); });
    const row = await screen.findByTestId('record-row-rc3');
    await act(async () => { fireEvent.click(row); });
    expect(onChange).toHaveBeenLastCalledWith('rc3');
    await waitFor(() => expect(screen.getByTestId('lookup-trigger')).toHaveTextContent('Partner'));
  });

  it('a multi-value lookup commits ids', async () => {
    const onChange = await show([], { multiple: true });
    await open();
    const el = await option('Senior consultant');
    await act(async () => { fireEvent.click(el); });
    expect(onChange).toHaveBeenLastCalledWith(['rc1']);
  });

  it('an `idField` commits that field', async () => {
    const onChange = await show(null, { idField: 'code' });
    await open();
    const el = await option('Partner');
    await act(async () => { fireEvent.click(el); });
    expect(onChange).toHaveBeenLastCalledWith('RC-3');
  });

  it('a stored id reads as its own record, not as the one whose `value` is that id', async () => {
    await show('rc1');
    await waitFor(() => expect(screen.getByTestId('lookup-trigger')).toHaveTextContent('Senior consultant'));
  });

  it('the row after the name still shows the record\'s own `value` field, on the held record too', async () => {
    await show('rc2', undefined, makeSource(['value']));
    await open();
    await option('Junior consultant');
    const shown = await waitFor(() => {
      const cells = Array.from(document.querySelectorAll('[data-lookup-preview="value"]')).map((n) => n.textContent);
      expect(cells).toHaveLength(3);
      return cells;
    });
    expect([...shown].sort()).toEqual(['42', '43', 'rc1']);
  });
});
