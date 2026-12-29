/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The record save's one toast, at its own seam: the channel's park door and
 * the toast a surface raises. The full chain (adapter → write-warning channel
 * → claim) is pinned in `app-shell`'s `writeWarningToast.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';
import { claimAnswerWarnings, parkAnswerWarnings, toastRecordSave } from './record-save-feedback';

const ev = (over: Record<string, unknown> = {}) => ({
  operation: 'update' as const,
  resource: 'quote',
  id: 'r1',
  warnings: [{ message: 'Discount above 30%' }, { message: 'Discount above 30%' }],
  ...over,
});

describe('parkAnswerWarnings', () => {
  it('parks on the open claim that names the write, and the claim hands back distinct lines', () => {
    const adapter = {};
    const claim = claimAnswerWarnings(adapter, { operation: 'update', resource: 'quote', id: 'r1' });
    const show = vi.fn();

    expect(parkAnswerWarnings(adapter, ev(), show)).toBe(true);
    expect(claim.take({ id: 'r1' })).toEqual({ warnings: ['Discount above 30%'] });
    claim.release();
    expect(show).not.toHaveBeenCalled();
  });

  it('CONTROL: refuses when no claim names the write — another adapter, record or object', () => {
    const adapter = {};
    const claim = claimAnswerWarnings(adapter, { operation: 'update', resource: 'quote', id: 'r1' });

    expect(parkAnswerWarnings({}, ev(), vi.fn())).toBe(false);
    expect(parkAnswerWarnings(adapter, ev({ id: 'r2' }), vi.fn())).toBe(false);
    expect(parkAnswerWarnings(adapter, ev({ resource: 'order' }), vi.fn())).toBe(false);
    claim.release();
    expect(parkAnswerWarnings(adapter, ev(), vi.fn())).toBe(false);
  });
});

describe('a wrapped adapter is the adapter it forwards to (objectstack-ai/objectstack#45421)', () => {
  /** A wrapper that re-routes one read and forwards the rest, as the console's and a form's do. */
  const wrap = <T extends object>(source: T): T =>
    new Proxy(source, {
      get(target, prop) {
        if (prop === 'find') return () => 'routed';
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });

  it('a claim on the wrapper takes what the channel parks on the adapter itself', () => {
    const adapter = { find: () => 'host' };
    const claim = claimAnswerWarnings(wrap(wrap(adapter)), { operation: 'update', resource: 'quote', id: 'r1' });
    const show = vi.fn();

    expect(parkAnswerWarnings(adapter, ev({ notice: 'Sent for approval' }), show)).toBe(true);
    expect(claim.take({ id: 'r1' })).toEqual({ warnings: ['Discount above 30%'], notice: 'Sent for approval' });
    claim.release();
    expect(show).not.toHaveBeenCalled();
    expect(parkAnswerWarnings(adapter, ev(), show)).toBe(false);
  });

  it('CONTROL: wrappers of two adapters stay two, and the adapter shows no new key', () => {
    const adapter = { find: () => 'host' };
    const other = { find: () => 'host' };
    const claim = claimAnswerWarnings(wrap(adapter), { operation: 'update', resource: 'quote', id: 'r1' });

    expect(parkAnswerWarnings(wrap(other), ev(), vi.fn())).toBe(false);
    expect(Object.keys(adapter)).toEqual(['find']);
    expect(Object.getOwnPropertySymbols({ ...adapter })).toEqual([]);
    claim.release();
  });

  it('an adapter that takes no new property still holds its own claims', () => {
    const adapter = Object.freeze({});
    const claim = claimAnswerWarnings(adapter, { operation: 'update', resource: 'quote', id: 'r1' });

    expect(parkAnswerWarnings(adapter, ev(), vi.fn())).toBe(true);
    claim.take({ id: 'r1' });
    claim.release();
  });
});

describe('the answer notice (objectstack-ai/objectstack#28252)', () => {
  it('rides the claim beside the warnings; the last notice parked for the write wins', () => {
    const adapter = {};
    const claim = claimAnswerWarnings(adapter, { operation: 'update', resource: 'deal', id: 'r1' });
    const show = vi.fn();

    expect(parkAnswerWarnings(adapter, ev({ resource: 'deal', warnings: undefined, notice: 'First' }), show)).toBe(true);
    expect(parkAnswerWarnings(adapter, ev({ resource: 'deal', notice: 'Sent for approval' }), show)).toBe(true);
    expect(claim.take({ id: 'r1' })).toEqual({ warnings: ['Discount above 30%'], notice: 'Sent for approval' });
    claim.release();
    expect(show).not.toHaveBeenCalled();
  });

  it("CONTROL: a create's notice is its own only when the answer's record is the saved one", () => {
    const adapter = {};
    const claim = claimAnswerWarnings(adapter, { operation: 'create', resource: 'deal' });
    const other = vi.fn();
    parkAnswerWarnings(adapter, ev({ operation: 'create', resource: 'deal', id: 'r9', warnings: undefined, notice: 'Not mine' }), other);

    expect(claim.take({ id: 'r1' })).toEqual({ warnings: [] });
    expect(other).toHaveBeenCalledTimes(1);
    claim.release();
  });

  it('the toast keeps the record-named title and carries the notice; a notice alone stays a success', () => {
    const sink = { success: vi.fn(), warning: vi.fn() };
    toastRecordSave(sink, 'Deal "Acme" updated', { warnings: [], notice: 'Sent for approval' });
    toastRecordSave(sink, 'Deal "Acme" updated', { warnings: ['Discount above 30%'], notice: 'Sent for approval' });

    expect(sink.success).toHaveBeenCalledTimes(1);
    expect(sink.success).toHaveBeenCalledWith('Deal "Acme" updated', { description: 'Sent for approval' });
    expect(sink.warning).toHaveBeenCalledTimes(1);
    expect(sink.warning).toHaveBeenCalledWith('Deal "Acme" updated', {
      description: 'Sent for approval\nDiscount above 30%',
    });
  });
});

describe('toastRecordSave', () => {
  it('the success variant without warnings, the warning variant carrying them one per line', () => {
    const sink = { success: vi.fn(), warning: vi.fn() };
    toastRecordSave(sink, 'Quote "Q-1" updated');
    toastRecordSave(sink, 'Quote "Q-1" updated', { warnings: ['a', 'b'] });

    expect(sink.success).toHaveBeenCalledWith('Quote "Q-1" updated');
    expect(sink.warning).toHaveBeenCalledWith('Quote "Q-1" updated', { description: 'a\nb' });
    expect(sink.success).toHaveBeenCalledTimes(1);
  });

  it('an action rides the toast on either variant (a list cell save\'s Undo, objectstack#35685)', () => {
    const sink = { success: vi.fn(), warning: vi.fn() };
    const action = { label: 'Undo', onClick: vi.fn() };
    toastRecordSave(sink, '1 row saved', {}, action);
    toastRecordSave(sink, '1 row saved', { warnings: ['a'], notice: 'n' }, action);

    expect(sink.success).toHaveBeenCalledWith('1 row saved', { action });
    expect(sink.warning).toHaveBeenCalledWith('1 row saved', { description: 'n\na', action });
  });
});
