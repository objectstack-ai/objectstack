/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * useNavActionDispatch — nav `action` items reach the action runtime
 * (framework#4509).
 *
 * The contract has three parts, and the third is the one the bug was made of:
 * resolve `actionDef.actionName` against `action` metadata, dispatch the
 * resolved def through the runner, and FAIL LOUDLY when either step comes up
 * empty — a silent return would reproduce the dead click through a new route.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const execute = vi.fn();
const getItem = vi.fn();
const toastError = vi.fn();

vi.mock('sonner', () => ({ toast: { error: (...a: unknown[]) => toastError(...a) } }));
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAction: () => ({ execute }),
}));
vi.mock('../../providers/MetadataProvider', () => ({ useMetadata: () => ({ getItem }) }));

import { useNavActionDispatch } from '../useNavActionDispatch';

const navItem = (over: Record<string, unknown> = {}) => ({
  id: 'nav_export',
  type: 'action',
  label: 'Export Data',
  actionDef: { actionName: 'export_data' },
  ...over,
}) as never;

async function dispatch(item: unknown) {
  const { result } = renderHook(() => useNavActionDispatch());
  await act(async () => {
    result.current(item as never);
    // The handler is fire-and-forget by design (the renderer's onClick is
    // synchronous); let its promise chain settle.
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  execute.mockReset().mockResolvedValue(undefined);
  getItem.mockReset();
  toastError.mockReset();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('useNavActionDispatch', () => {
  it('resolves the action by name and dispatches the resolved definition', async () => {
    getItem.mockResolvedValue({ name: 'export_data', type: 'api', target: '/exports', label: 'Export' });

    await dispatch(navItem());

    expect(getItem).toHaveBeenCalledWith('action', 'export_data');
    expect(execute).toHaveBeenCalledTimes(1);
    const [dispatched] = execute.mock.calls[0];
    // The whole def rides the dispatch — the runner reads type/target/label.
    expect(dispatched).toMatchObject({ name: 'export_data', type: 'api', target: '/exports' });
  });

  it("moves a declared `params` ARRAY to `actionParams` (the runner's dialog input)", async () => {
    getItem.mockResolvedValue({
      name: 'export_data',
      type: 'api',
      params: [{ name: 'format', type: 'text' }],
    });

    await dispatch(navItem());

    const [dispatched] = execute.mock.calls[0];
    expect(dispatched.actionParams).toEqual([{ name: 'format', type: 'text' }]);
    // `params` on the dispatch is the VALUE bag, not the param declarations —
    // leaving the array there would make the runner treat it as values.
    expect(Array.isArray(dispatched.params)).toBe(false);
  });

  it("passes the nav item's own actionDef.params through as the value bag", async () => {
    getItem.mockResolvedValue({ name: 'export_data', type: 'api' });

    await dispatch(navItem({ actionDef: { actionName: 'export_data', params: { format: 'csv' } } }));

    const [dispatched] = execute.mock.calls[0];
    expect(dispatched.params).toEqual({ format: 'csv' });
  });

  it('warns and toasts — without dispatching — when the action is not defined', async () => {
    getItem.mockResolvedValue(null);

    await dispatch(navItem());

    expect(execute).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledTimes(1);
    expect(String(toastError.mock.calls[0][0])).toContain('export_data');
  });

  it('warns and toasts when the nav item names no action at all', async () => {
    await dispatch(navItem({ actionDef: undefined }));

    expect(getItem).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledTimes(1);
  });

  it('surfaces a resolution failure instead of swallowing it', async () => {
    getItem.mockRejectedValue(new Error('offline'));

    await dispatch(navItem());

    expect(execute).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledTimes(1);
  });

  it('surfaces a failure thrown by the action itself', async () => {
    getItem.mockResolvedValue({ name: 'export_data', type: 'api' });
    execute.mockRejectedValue(new Error('boom'));

    await dispatch(navItem());

    expect(toastError).toHaveBeenCalledTimes(1);
  });
});

/**
 * objectstack#32367 — [ADR-0150 D5, row E2] a nav item is written inside its
 * app's package, so its action is read from that package. A bare read of a
 * name two enabled packages hold is refused `409 RESOURCE_CONFLICT`, which the
 * provider's `getItem` answers as `null`, so without the package neither app
 * could open its action. The double below answers as the server does: the
 * package's own item for `?package=`, nothing for the bare read of a shared
 * name.
 */
describe('useNavActionDispatch — an action name two packages hold', () => {
  const held: Record<string, Record<string, unknown>> = {
    'com.acme.alpha': { name: 'approve', type: 'url', target: '/alpha/approve', _packageId: 'com.acme.alpha' },
    'com.acme.beta': { name: 'approve', type: 'url', target: '/beta/approve', _packageId: 'com.acme.beta' },
  };

  async function dispatchFrom(packageId: string | undefined, item: unknown) {
    const { result } = renderHook(() => useNavActionDispatch(packageId));
    await act(async () => {
      result.current(item as never);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  beforeEach(() => {
    getItem.mockImplementation((_type: string, _name: string, options?: { packageId?: string }) =>
      Promise.resolve(options?.packageId ? (held[options.packageId] ?? null) : null),
    );
  });

  it("each app's nav item opens the action its own package holds", async () => {
    const item = navItem({ id: 'nav_approve', actionDef: { actionName: 'approve' } });

    await dispatchFrom('com.acme.alpha', item);
    await dispatchFrom('com.acme.beta', item);

    expect(getItem.mock.calls).toEqual([
      ['action', 'approve', { packageId: 'com.acme.alpha' }],
      ['action', 'approve', { packageId: 'com.acme.beta' }],
    ]);
    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute.mock.calls[0][0]).toMatchObject({ target: '/alpha/approve', _packageId: 'com.acme.alpha' });
    expect(execute.mock.calls[1][0]).toMatchObject({ target: '/beta/approve', _packageId: 'com.acme.beta' });
    expect(toastError).not.toHaveBeenCalled();
  });

  it('CONTROL: an app with no package keeps the bare read', async () => {
    await dispatchFrom(undefined, navItem());

    expect(getItem.mock.calls).toEqual([['action', 'export_data']]);
  });
});

describe('objectstack#39168 — a second door adds a confirm for an action that declares none', () => {
  const ask = (item: { label?: string }) => `Run "${item.label}" now?`;

  async function dispatchWith(options: Parameters<typeof useNavActionDispatch>[1], item: unknown) {
    const { result } = renderHook(() => useNavActionDispatch(undefined, options));
    await act(async () => {
      result.current(item as never);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  it('an action with no `confirmText` is dispatched with the door\'s question', async () => {
    getItem.mockResolvedValue({ name: 'export_data', type: 'api', target: '/exports' });

    await dispatchWith({ confirmUndeclared: ask as never }, navItem());

    expect(execute.mock.calls[0][0]).toMatchObject({ name: 'export_data', confirmText: 'Run "Export Data" now?' });
  });

  it('an empty `confirmText` counts as none, as the runner reads it', async () => {
    getItem.mockResolvedValue({ name: 'export_data', type: 'api', confirmText: '' });

    await dispatchWith({ confirmUndeclared: ask as never }, navItem());

    expect(execute.mock.calls[0][0].confirmText).toBe('Run "Export Data" now?');
  });

  it('a declared `confirmText` is kept, unchanged', async () => {
    getItem.mockResolvedValue({ name: 'export_data', type: 'api', confirmText: 'Export every record?' });

    await dispatchWith({ confirmUndeclared: ask as never }, navItem());

    expect(execute.mock.calls[0][0].confirmText).toBe('Export every record?');
  });

  it('CONTROL: the sidebar passes no options, and an undeclared confirm stays absent', async () => {
    getItem.mockResolvedValue({ name: 'export_data', type: 'api', target: '/exports' });

    await dispatch(navItem());

    expect(execute.mock.calls[0][0]).not.toHaveProperty('confirmText');
  });
});
