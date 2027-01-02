// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47735 — the record page's ways back to its list (the ✕ and the
 * list's name share `toList`) and its ↑ ↓ leave from a button, which the
 * shell's link guard does not see. Each asks the registered question while an
 * edit is unsaved, and nothing otherwise.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

import { registerUnsavedEdits, type UnsavedEditsOptions } from '../chrome/unsavedEdits';
import { useRecordPageReturn } from './recordDrawerStack';

const QUESTION = 'You have unsaved changes. Leave?';
const PAGE = '/apps/demo/lead/record/r-2';
const from = { pathname: '/apps/demo/lead?view=all', label: 'All leads', siblings: ['r-1', 'r-2', 'r-3'] };

const confirmSpy = vi.fn((_message?: string) => false);
let release: () => void = () => {};
const edit = (options?: UnsavedEditsOptions) => { release = registerUnsavedEdits(QUESTION, options); };

beforeEach(() => {
  confirmSpy.mockReset();
  confirmSpy.mockReturnValue(false);
  vi.stubGlobal('confirm', confirmSpy);
});
afterEach(() => {
  release();
  cleanup();
  vi.unstubAllGlobals();
});

function mount() {
  const { result } = renderHook(
    () => {
      const location = useLocation();
      return { ways: useRecordPageReturn('r-2'), at: `${location.pathname}${location.search}` };
    },
    {
      wrapper: ({ children }) => (
        <MemoryRouter basename="/_console" initialEntries={[{ pathname: `/_console${PAGE}`, state: { from } }]}>{children}</MemoryRouter>
      ),
    },
  );
  return result;
}

const WAYS = [
  ['the list', 'toList', '/apps/demo/lead?view=all'],
  ['Previous record', 'onPrevious', '/apps/demo/lead/record/r-1'],
  ['Next record', 'onNext', '/apps/demo/lead/record/r-3'],
] as const;

describe.each(WAYS)('%s', (_name, way, target) => {
  const press = (page: ReturnType<typeof mount>) => act(async () => {
    const { ways } = page.current;
    (way === 'toList' ? ways.toList : ways.stepper?.[way])?.();
    // The question waits for the press to end.
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- yields the one macrotask the question waits for
    await new Promise((resolve) => { setTimeout(resolve, 0); });
  });

  it('asks once while an edit is unsaved: Cancel stays, OK leaves', async () => {
    const page = mount();
    edit();
    await press(page);
    expect(confirmSpy.mock.calls).toEqual([[QUESTION]]);
    expect(page.current.at).toBe(PAGE);

    confirmSpy.mockReturnValue(true);
    await press(page);
    expect(confirmSpy).toHaveBeenCalledTimes(2);
    expect(page.current.at).toBe(target);
  });

  it('asks nothing once the edit is saved', async () => {
    const page = mount();
    edit();
    release();
    await press(page);
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(page.current.at).toBe(target);
  });

  it('asks nothing about an edit that the press itself saves', async () => {
    const page = mount();
    edit();
    const leaving = press(page);
    release();
    await leaving;
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(page.current.at).toBe(target);
  });

  it('asks nothing about edits kept at that address, read with the console\'s basename', async () => {
    const page = mount();
    edit({ keeps: (url) => `${url.pathname}${url.search}` === `/_console${target}` });
    await press(page);
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(page.current.at).toBe(target);
  });
});
