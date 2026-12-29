/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#37029 — browser Back to a list entry whose record drawer was
 * open: the list restores the scroll position it kept, and the drawer's open
 * row is not scrolled into view over it. Everywhere else the open row still
 * scrolls into view: a fresh deep link, a row click, a step
 * (`record-list-face.tsx`, objectstack#27545).
 *
 * A list returning to a kept position carries `data-list-kept-position` on
 * its root (`ListView` in @object-ui/plugin-list writes it).
 */

import * as React from 'react';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { ActiveListRecordProvider, ActiveListRow } from '../custom/record-list-face';

const IDS = ['a', 'b', 'c'];
let scrolled: string[] = [];

beforeEach(() => {
  scrolled = [];
  vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(function (this: HTMLElement) {
    scrolled.push(this.dataset.testid ?? '');
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function Rows({ mounted = IDS }: { mounted?: string[] }) {
  return (
    <>
      {mounted.map((id) => (
        <ActiveListRow<HTMLDivElement> key={id} recordId={id}>
          {(active, ref) => (
            <div ref={ref} data-testid={`row-${id}`} data-active={active ? '' : undefined}>
              {id}
            </div>
          )}
        </ActiveListRow>
      ))}
    </>
  );
}

/** The list root, marked as `ListView` marks a return to a kept position. */
function List({ kept, children }: { kept: boolean; children: React.ReactNode }) {
  return <div {...(kept ? { 'data-list-kept-position': '' } : {})}>{children}</div>;
}

function tree(recordId: string | null, kept: boolean, mounted?: string[]) {
  return (
    <ActiveListRecordProvider recordId={recordId}>
      <List kept={kept}>
        <Rows mounted={mounted} />
      </List>
    </ActiveListRecordProvider>
  );
}

describe('objectstack#37029 — a kept list position wins over the drawer\'s open-row scroll on a return', () => {
  it('Back to a drawer-open entry: the drawer\'s record is not scrolled into view, and a remount of its row is not either', () => {
    // The drawer opens once its record has loaded: no open record, then "b".
    const { rerender } = render(tree(null, true));
    rerender(tree('b', true));
    expect(scrolled).toEqual([]);
    // The rows re-mount as the list's windows land: still the restore's.
    rerender(tree('b', true, ['a', 'c']));
    rerender(tree('b', true));
    expect(scrolled).toEqual([]);
  });

  it('after the return, a step to another record scrolls as before, and so does the way back', () => {
    const { rerender } = render(tree('b', true));
    expect(scrolled).toEqual([]);
    rerender(tree('c', true));
    expect(scrolled).toEqual(['row-c']);
    rerender(tree('b', true));
    expect(scrolled).toEqual(['row-c', 'row-b']);
  });

  it('a fresh deep link (no kept position) still scrolls the drawer\'s record into view', () => {
    const { rerender } = render(tree(null, false));
    rerender(tree('b', false));
    expect(scrolled).toEqual(['row-b']);
  });

  it('a row click on a list with no kept position scrolls the new open row', () => {
    const { rerender } = render(tree('a', false));
    rerender(tree('c', false));
    expect(scrolled).toEqual(['row-a', 'row-c']);
  });
});
