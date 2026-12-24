/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44385 — who is told to read again when the assistant's turn is
 * over, and which rows count as being edited.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, renderHook } from '@testing-library/react';
import React from 'react';
import { announceActionWrite } from '@object-ui/core';
import { OpenRowEdit, OpenRowEditsContext, createOpenRowEdits } from '../openRowEdits';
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

describe('OpenRowEdit', () => {
  it('counts its record as edited until the last editor on it closes', () => {
    const edits = createOpenRowEdits();
    const closed = vi.fn();
    const stop = edits.onClose(closed);
    const draw = (cells: string[]) => (
      <OpenRowEditsContext.Provider value={edits}>
        {cells.map((cell) => <OpenRowEdit key={cell} recordId="r1"><input aria-label={cell} /></OpenRowEdit>)}
      </OpenRowEditsContext.Provider>
    );
    const { rerender } = render(draw(['a', 'b']));
    expect(edits.has('r1')).toBe(true);
    expect(edits.has('r2')).toBe(false);
    rerender(draw(['a']));
    expect(edits.has('r1')).toBe(true);
    rerender(draw([]));
    expect(edits.has('r1')).toBe(false);
    expect(closed).toHaveBeenCalledTimes(2);
    stop();
  });

  it('draws its editor outside a list too', () => {
    expect(render(<OpenRowEdit recordId="r1"><input aria-label="cell" /></OpenRowEdit>).getByLabelText('cell')).toBeTruthy();
  });
});
