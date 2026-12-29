/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44385 — who is told to read again when the assistant's turn is
 * over, and which rows count as being edited.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import { announceActionWrite } from '@object-ui/core';
import { createOpenRowEdits } from '../openRowEdits';
import { useRereadAsked } from '../useRereadAsked';

let visibility: DocumentVisibilityState;
const reread = vi.fn();
beforeEach(() => {
  visibility = 'visible';
  reread.mockClear();
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const look = (state: DocumentVisibilityState) => {
  visibility = state;
  document.dispatchEvent(new Event('visibilitychange'));
};

describe('useRereadAsked', () => {
  it('runs once for each write that asks for it, and for no other', () => {
    renderHook(() => useRereadAsked(reread));
    announceActionWrite();
    expect(reread).not.toHaveBeenCalled();
    announceActionWrite({ reread: true });
    announceActionWrite({ reread: true });
    expect(reread).toHaveBeenCalledTimes(2);
  });

  it('waits in a hidden tab, and then runs once', () => {
    renderHook(() => useRereadAsked(reread));
    look('hidden');
    announceActionWrite({ reread: true });
    announceActionWrite({ reread: true });
    expect(reread).not.toHaveBeenCalled();
    look('visible');
    look('hidden');
    look('visible');
    expect(reread).toHaveBeenCalledTimes(1);
  });

  it('hears nothing while disabled, or once unmounted', () => {
    const { rerender, unmount } = renderHook(({ on }) => useRereadAsked(reread, on), { initialProps: { on: false } });
    announceActionWrite({ reread: true });
    expect(reread).not.toHaveBeenCalled();
    rerender({ on: true });
    unmount();
    announceActionWrite({ reread: true });
    expect(reread).not.toHaveBeenCalled();
  });
});

describe('createOpenRowEdits', () => {
  it('counts a record as edited until the last edit of it is over', () => {
    const edits = createOpenRowEdits();
    const over = vi.fn();
    const stop = edits.onClose(over);
    const first = edits.open('r1');
    const second = edits.open('r1');
    expect(edits.has('r1')).toBe(true);
    expect(edits.has('r2')).toBe(false);
    expect(edits.has()).toBe(true);
    first();
    expect(edits.has('r1')).toBe(true);
    second();
    expect(edits.has('r1')).toBe(false);
    expect(edits.has()).toBe(false);
    expect(over).toHaveBeenCalledTimes(2);
    stop();
    edits.open('r1')();
    expect(over).toHaveBeenCalledTimes(2);
  });
});
