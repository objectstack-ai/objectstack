// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Regression (#3108): a multi-value lookup hydrated its committed ids with a
 * SERIAL `findOne` per id — 41 selected users meant 41 sequential round-trips,
 * during which the trigger rendered the bare "Select…" placeholder,
 * indistinguishable from having no value at all.
 *
 * Fixed behaviour under test:
 *  1. unresolved ids are fetched in ONE batched `$in` query (chunked), not
 *     one findOne per id;
 *  2. while hydration is in flight the trigger shows a loading indicator and
 *     the committed-value count instead of the empty placeholder;
 *  3. the loading state settles (falls back to placeholder) when hydration
 *     fails, instead of spinning forever.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, fireEvent, waitFor, screen, within } from '@testing-library/react';
import { LookupField } from './LookupField';

afterEach(cleanup);

const USERS = [
  { id: 'u1', name: 'Ada Lovelace' },
  { id: 'u2', name: 'Grace Hopper' },
  { id: 'u3', name: 'Margaret Hamilton' },
];

describe('LookupField — multi-value hydration batches and shows loading (#3108)', () => {
  it('hydrates several ids with one $in query instead of a findOne per id', async () => {
    const find = vi.fn(async (_obj: string, params: any) => {
      const wanted: any[] = params?.$filter?.id?.$in ?? [];
      return { data: USERS.filter((u) => wanted.includes(u.id)) };
    });
    const findOne = vi.fn(async () => null);
    render(
      <LookupField
        value={['u1', 'u2', 'u3']}
        onChange={() => {}}
        dataSource={{ find, findOne } as never}
        field={{ reference: 'sys_user', multiple: true } as never}
      />,
    );

    await waitFor(() => expect(screen.getByText('Ada Lovelace')).toBeTruthy());
    expect(screen.getByText('Grace Hopper')).toBeTruthy();
    expect(screen.getByText('Margaret Hamilton')).toBeTruthy();

    // One batched round-trip, zero per-id GETs.
    expect(findOne).not.toHaveBeenCalled();
    const hydrationCalls = find.mock.calls.filter((c) => c[1]?.$filter?.id?.$in);
    expect(hydrationCalls).toHaveLength(1);
    expect(hydrationCalls[0][1].$filter.id.$in).toEqual(['u1', 'u2', 'u3']);
  });

  it('shows the committed count + spinner while hydration is in flight, never the empty placeholder', async () => {
    let resolveFind!: (v: any) => void;
    const find = vi.fn(
      () => new Promise((resolve) => { resolveFind = resolve; }),
    );
    render(
      <LookupField
        value={['u1', 'u2', 'u3']}
        onChange={() => {}}
        dataSource={{ find } as never}
        field={{ reference: 'sys_user', multiple: true } as never}
      />,
    );

    // In-flight: loading indicator + raw committed count, no "Select…".
    await waitFor(() => expect(screen.getByTestId('lookup-hydrating')).toBeTruthy());
    expect(screen.queryByText('Select…')).toBeNull();
    expect(screen.getByText(/3/)).toBeTruthy();

    resolveFind({ data: USERS });
    await waitFor(() => expect(screen.getByText('Ada Lovelace')).toBeTruthy());
    expect(screen.queryByTestId('lookup-hydrating')).toBeNull();
  });

  it('settles (no infinite spinner) when the hydration fetch fails', async () => {
    const find = vi.fn(async (_obj: string, params: any) => {
      if (params?.$filter?.id?.$in) throw new Error('boom');
      return { data: [] };
    });
    render(
      <LookupField
        value={['u1', 'u2']}
        onChange={() => {}}
        dataSource={{ find } as never}
        field={{ reference: 'sys_user', multiple: true } as never}
      />,
    );

    await waitFor(() => expect(find).toHaveBeenCalled());
    // The failed attempt is marked settled — the spinner clears instead of
    // spinning forever (pre-existing fallback: unresolvable ids drop).
    await waitFor(() => expect(screen.queryByTestId('lookup-hydrating')).toBeNull());
  });

  it('readonly mode shows the loading count instead of an empty value while hydrating', async () => {
    let resolveFind!: (v: any) => void;
    const find = vi.fn(
      () => new Promise((resolve) => { resolveFind = resolve; }),
    );
    render(
      <LookupField
        value={['u1', 'u2']}
        onChange={() => {}}
        readonly
        dataSource={{ find } as never}
        field={{ reference: 'sys_user', multiple: true } as never}
      />,
    );

    await waitFor(() => expect(screen.getByTestId('lookup-hydrating')).toBeTruthy());

    resolveFind({ data: USERS.slice(0, 2) });
    await waitFor(() => expect(screen.getByText('Ada Lovelace')).toBeTruthy());
  });

  it('keeps the cheap findOne GET for a single unresolved primary id', async () => {
    const find = vi.fn(async () => ({ data: [] }));
    const findOne = vi.fn(async () => ({ id: 'u1', name: 'Ada' }));
    render(
      <LookupField
        value={['u1']}
        onChange={() => {}}
        dataSource={{ find, findOne } as never}
        field={{ reference: 'sys_user', multiple: true } as never}
      />,
    );
    await waitFor(() => expect(findOne).toHaveBeenCalledWith('sys_user', 'u1'));
  });
});

/**
 * objectstack#42936 — a held id whose read settles without a record (the user
 * may not read it, it is gone, or the read failed) resolved to nothing, so the
 * field drew "Select…" and offered no clear control while the id was still in
 * the form. It is drawn as a held value the user can clear or replace, in words
 * that never carry the id.
 */
describe('LookupField — a held value with no readable record (objectstack#42936)', () => {
  const HIDDEN = 'usr_hidden_9f3a';
  const forbidden = () => Object.assign(new Error('refused'), { status: 403, code: 'PERMISSION_DENIED' });

  function draw(props: Record<string, unknown>, dataSource: Record<string, unknown>) {
    const onChange = vi.fn();
    const view = render(
      <LookupField
        onChange={onChange}
        dataSource={{ find: vi.fn(async () => ({ data: [] })), ...dataSource } as never}
        field={{ name: 'owner', reference: 'sys_user' } as never}
        {...(props as any)}
      />,
    );
    return { ...view, onChange };
  }

  it.each([
    ['answers no record', async () => null],
    ['is refused', async () => { throw forbidden(); }],
  ])('one value: the read %s, so the trigger says "Restricted record" and never the id', async (_how, findOne) => {
    const { container, onChange } = draw({ value: HIDDEN }, { findOne: vi.fn(findOne) });
    const trigger = screen.getByTestId('lookup-trigger-owner');

    await waitFor(() => expect(trigger).toHaveTextContent('Restricted record'));
    expect(within(trigger).getByTestId('lookup-held-unavailable')).toBeInTheDocument();
    expect(trigger).not.toHaveTextContent('Select…');
    expect(container.innerHTML).not.toContain(HIDDEN);

    fireEvent.click(screen.getByRole('button', { name: 'Remove Restricted record' }));
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it('a read that failed claims nothing about access: the object is named as unavailable', async () => {
    const { container } = draw(
      { value: HIDDEN },
      {
        findOne: vi.fn(async () => { throw new Error('network down'); }),
        getObjectSchema: async () => ({ name: 'sys_user', label: 'User', fields: { name: { type: 'text' } } }),
      },
    );
    await waitFor(() =>
      expect(screen.getByTestId('lookup-trigger-owner')).toHaveTextContent('User · record unavailable'));
    expect(container.innerHTML).not.toContain(HIDDEN);
    expect(screen.getByTestId('lookup-clear')).toBeInTheDocument();
  });

  it('several values: the unreadable one is a chip of its own, counted and removable', async () => {
    const { container, onChange } = draw(
      { value: ['u1', HIDDEN], field: { name: 'owner', reference: 'sys_user', multiple: true } },
      { find: vi.fn(async () => ({ data: [USERS[0]] })) },
    );
    await waitFor(() => expect(screen.getByText('Restricted record')).toBeInTheDocument());
    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument();
    expect(screen.getByTestId('lookup-trigger-owner')).toHaveTextContent('2 selected');
    expect(container.innerHTML).not.toContain(HIDDEN);

    fireEvent.click(screen.getByRole('button', { name: 'Remove Restricted record' }));
    expect(onChange).toHaveBeenCalledWith(['u1']);
  });

  it('the open list never offers it as a candidate', async () => {
    draw(
      { value: HIDDEN },
      { find: vi.fn(async () => ({ data: USERS, total: USERS.length })), findOne: vi.fn(async () => null) },
    );
    const trigger = screen.getByTestId('lookup-trigger-owner');
    await waitFor(() => expect(trigger).toHaveTextContent('Restricted record'));
    fireEvent.click(trigger);
    const list = await screen.findByTestId('lookup-popover');
    await waitFor(() => expect(within(list).getByText('Ada Lovelace')).toBeInTheDocument());
    expect(within(list).queryByText('Restricted record')).toBeNull();
    expect(within(list).getByTestId('lookup-footer-clear')).toBeInTheDocument();
  });

  it('read-only: the held value is said, not drawn as an empty one', async () => {
    const { container } = draw({ value: HIDDEN, readonly: true }, { findOne: vi.fn(async () => null) });
    await waitFor(() => expect(container).toHaveTextContent('Restricted record'));
    expect(container.innerHTML).not.toContain(HIDDEN);
  });

  it('a disabled field says it too, with no clear control', async () => {
    draw({ value: HIDDEN, disabled: true }, { findOne: vi.fn(async () => null) });
    await waitFor(() => expect(screen.getByTestId('lookup-trigger-owner')).toHaveTextContent('Restricted record'));
    expect(screen.queryByTestId('lookup-clear')).toBeNull();
  });

  it('CONTROL — a value still loading looks as before', async () => {
    draw({ value: HIDDEN }, { findOne: vi.fn(() => new Promise(() => {})) });
    const trigger = screen.getByTestId('lookup-trigger-owner');
    await waitFor(() => expect(within(trigger).getByTestId('lookup-hydrating')).toBeInTheDocument());
    expect(trigger).toHaveTextContent('Loading…');
    expect(screen.queryByTestId('lookup-held-unavailable')).toBeNull();
  });

  it('CONTROL — an empty value looks as before, also after an unreadable one was cleared', async () => {
    const dataSource = { find: vi.fn(async () => ({ data: [] })), findOne: vi.fn(async () => null) } as never;
    const field = { name: 'owner', reference: 'sys_user' } as never;
    const { rerender } = render(
      <LookupField value={HIDDEN} onChange={() => {}} dataSource={dataSource} field={field} />,
    );
    const trigger = screen.getByTestId('lookup-trigger-owner');
    await waitFor(() => expect(trigger).toHaveTextContent('Restricted record'));
    rerender(<LookupField value={null} onChange={() => {}} dataSource={dataSource} field={field} />);
    expect(trigger).toHaveTextContent('Select…');
    expect(screen.queryByTestId('lookup-held-unavailable')).toBeNull();
    expect(screen.queryByTestId('lookup-clear')).toBeNull();
  });
});
