/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/** objectstack#48074 — a definition published while a view is open is read again, in place. */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { notifyDefinitionsChanged, useDefinitionsRevision } from './definitions-invalidation';
import { keepSameDefinition, useSettledSchema } from './hooks/useSettledSchema';

const changed = () => act(async () => notifyDefinitionsChanged());
const object = (...fields: string[]) => ({ name: 'task', fields: Object.fromEntries(fields.map((f) => [f, { type: 'text' }])) });

/** Mounts the hook and keeps every value it rendered with. */
async function mount(getObjectSchema: (name: string) => Promise<unknown>, key = 'task') {
  const ds: any = { getObjectSchema: vi.fn(getObjectSchema) };
  const seen: Array<{ ready: boolean; def: unknown }> = [];
  const view = renderHook(({ of, from }) => {
    const settled = useSettledSchema<any>(of, from);
    seen.push({ ready: settled.ready, def: settled.def });
    return settled;
  }, { initialProps: { of: key, from: ds } });
  await act(async () => {});
  return { ...view, ds, seen };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useDefinitionsRevision', () => {
  it('moves once per change, for as long as the reader is mounted', () => {
    const { result, unmount } = renderHook(() => useDefinitionsRevision());
    const before = result.current;
    act(() => notifyDefinitionsChanged());
    act(() => notifyDefinitionsChanged());
    expect(result.current).toBe(before + 2);
    unmount();
    expect(() => notifyDefinitionsChanged()).not.toThrow();
  });
});

describe('useSettledSchema on a definitions change (objectstack#48074)', () => {
  it('reads again and shows the new definition, without one render that is not ready', async () => {
    let served = object('name');
    const { result, ds, seen } = await mount(async () => served);
    expect(result.current.def).toEqual(object('name'));
    seen.length = 0;

    served = object('name', 'reason');
    await changed();

    expect(ds.getObjectSchema).toHaveBeenCalledTimes(2);
    expect(result.current.def).toEqual(object('name', 'reason'));
    expect(seen.every((render) => render.ready && render.def !== null)).toBe(true);
  });

  it('keeps the object in hand when the answer is the same', async () => {
    const { result, ds } = await mount(async () => object('name'));
    const held = result.current.def;
    await changed();
    expect(ds.getObjectSchema).toHaveBeenCalledTimes(2);
    expect(result.current.def).toBe(held);
  });

  it('⛔ a read again that fails keeps the definition in hand, and the next one is shown', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let answer: () => Promise<unknown> = async () => object('name');
    const { result } = await mount(() => answer());

    answer = async () => { throw new Error('503'); };
    await changed();
    expect(result.current).toMatchObject({ ready: true, def: object('name') });

    answer = async () => object('name', 'reason');
    await changed();
    expect(result.current.def).toEqual(object('name', 'reason'));
  });

  it('⛔ a failed FIRST read, of another object or from another source, still settles with nothing, never the former definition', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const failing = async () => { throw new Error('503'); };
    const { result, rerender, ds } = await mount(async (name) => (name === 'other' ? failing() : object('name')));
    await changed();
    rerender({ of: 'other', from: ds });
    await act(async () => {});
    expect(result.current).toMatchObject({ ready: true, def: null });

    rerender({ of: 'task', from: ds });
    await act(async () => {});
    expect(result.current.def).toEqual(object('name'));
    rerender({ of: 'task', from: { getObjectSchema: vi.fn(failing) } });
    await act(async () => {});
    expect(result.current).toMatchObject({ ready: true, def: null });
  });

  it('⛔ settles with nothing when the first read was still out and the one again fails: no view waits for ever', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result, ds } = await mount(() => new Promise(() => {}));
    expect(result.current.ready).toBe(false);
    ds.getObjectSchema.mockRejectedValueOnce(new Error('503'));
    await changed();
    expect(result.current).toMatchObject({ ready: true, def: null });
  });

  it('a read still out when definitions change is dropped for the newer one', async () => {
    const answers: Array<(def: unknown) => void> = [];
    const { result } = await mount(() => new Promise((ok) => { answers.push(ok); }));
    await changed();
    expect(answers).toHaveLength(2);
    await act(async () => answers[1](object('name', 'reason')));
    await act(async () => answers[0](object('name')));
    expect(result.current.def).toEqual(object('name', 'reason'));
  });
});

describe('keepSameDefinition', () => {
  it('answers the one in hand for an equal payload, the new one otherwise', () => {
    const held = object('name');
    expect(keepSameDefinition(held, object('name'))).toBe(held);
    const next = object('name', 'reason');
    expect(keepSameDefinition(held, next)).toBe(next);
    expect(keepSameDefinition<unknown>(null, next)).toBe(next);
  });
});
