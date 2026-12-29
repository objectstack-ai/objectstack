/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44855 — the record page's one answer to "is anything here not
 * saved, or being saved?", and the hold every record action reads from it.
 */

import * as React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import {
  RecordChangesProvider,
  useDroppableRecordChanges,
  useRecordChangesHold,
  useReportRecordChanges,
  type RecordChangesReport,
} from '../RecordChangesContext';
import { InlineEditProvider, useInlineEdit } from '../InlineEditContext';
import { RecordContextProvider } from '../RecordContext';
import { useRecordActionHold } from '../../hooks/useRecordActionHold';

const SUBMIT = { name: 'submit', type: 'api', target: '/x' };

/** Two parts reporting under one page, and what a reader of that page is told. */
function setup(first: RecordChangesReport, second: RecordChangesReport = { unsaved: false, saving: false }) {
  return renderHook(
    ({ a, b }) => {
      useReportRecordChanges(a);
      useReportRecordChanges(b);
      return { hold: useRecordChangesHold(), ...useDroppableRecordChanges(), held: useRecordActionHold() };
    },
    { initialProps: { a: first, b: second }, wrapper: RecordChangesProvider },
  );
}
const NONE: RecordChangesReport = { unsaved: false, saving: false };

describe('RecordChangesProvider — what the page holds (objectstack#44855)', () => {
  it('unsaved holds, saving holds, and nothing left lets go', () => {
    const { result, rerender } = setup(NONE);
    expect(result.current.hold).toBeNull();
    rerender({ a: { unsaved: true, saving: false }, b: NONE });
    expect(result.current.hold).toBe('unsaved');
    // Its save starts: the changes are on their way.
    rerender({ a: { unsaved: true, saving: true }, b: NONE });
    expect(result.current.hold).toBe('saving');
    // Another part still holds changes nobody is saving: that one is said.
    rerender({ a: { unsaved: true, saving: true }, b: { unsaved: true, saving: false } });
    expect(result.current.hold).toBe('unsaved');
    rerender({ a: NONE, b: NONE });
    expect(result.current.hold).toBeNull();
  });

  it('droppable only for a part that hands a `discard`, and not while it saves; discard drops it', () => {
    const discard = vi.fn();
    const { result, rerender } = setup({ unsaved: true, saving: false });
    expect(result.current.droppable).toBe(false);
    rerender({ a: NONE, b: { unsaved: true, saving: false, discard } });
    expect(result.current.droppable).toBe(true);
    act(() => result.current.discard());
    expect(discard).toHaveBeenCalledTimes(1);
    rerender({ a: NONE, b: { unsaved: true, saving: true, discard } });
    expect(result.current.droppable).toBe(false);
  });

  it('a part that unmounts takes its report along', () => {
    const Part = () => { useReportRecordChanges({ unsaved: true, saving: false }); return null; };
    let shown = true;
    const { result, rerender } = renderHook(() => useRecordChangesHold(), {
      wrapper: ({ children }) => <RecordChangesProvider>{shown ? <Part /> : null}{children}</RecordChangesProvider>,
    });
    expect(result.current).toBe('unsaved');
    shown = false;
    rerender();
    expect(result.current).toBeNull();
  });

  it('a pane inside a page answers for itself, and outside any page nothing is held', () => {
    const Part = () => { useReportRecordChanges({ unsaved: true, saving: false }); return null; };
    const pane = renderHook(() => useRecordChangesHold(), {
      wrapper: ({ children }) => (
        <RecordChangesProvider><Part /><RecordChangesProvider>{children}</RecordChangesProvider></RecordChangesProvider>
      ),
    });
    expect(pane.result.current).toBeNull();
    const bare = renderHook(() => { useReportRecordChanges({ unsaved: true, saving: false }); return useRecordChangesHold(); });
    expect(bare.result.current).toBeNull();
  });

  it('the inline-edit session reports its draft and its save, and an open session with no change holds nothing', () => {
    const { result } = renderHook(() => ({ inline: useInlineEdit()!, hold: useRecordChangesHold() }), {
      wrapper: ({ children }) => <RecordChangesProvider><InlineEditProvider>{children}</InlineEditProvider></RecordChangesProvider>,
    });
    act(() => result.current.inline.enter());
    expect(result.current.hold).toBeNull();
    act(() => result.current.inline.setField('name', 'B'));
    expect(result.current.hold).toBe('unsaved');
    act(() => result.current.inline.setSaving(true));
    expect(result.current.hold).toBe('saving');
    // Refused: the draft stays, and so does the hold.
    act(() => result.current.inline.setSaving(false));
    expect(result.current.hold).toBe('unsaved');
    act(() => result.current.inline.cancel());
    expect(result.current.hold).toBeNull();
  });

  it('a draft typed back to the stored value is no change (objectstack#45197)', () => {
    const { result } = renderHook(() => ({ inline: useInlineEdit()!, hold: useRecordChangesHold() }), {
      wrapper: ({ children }) => (
        <RecordContextProvider objectName="order" recordId="1" data={{ name: 'A', note: null, tags: ['x'] }}>
          <RecordChangesProvider><InlineEditProvider>{children}</InlineEditProvider></RecordChangesProvider>
        </RecordContextProvider>
      ),
    });
    act(() => result.current.inline.enter());
    act(() => result.current.inline.setField('name', 'B'));
    expect(result.current.hold).toBe('unsaved');
    act(() => {
      result.current.inline.setField('name', 'A');
      result.current.inline.setField('note', '');
      result.current.inline.setField('tags', ['x']);
    });
    expect(result.current.hold).toBeNull();
    // Emptying a field that holds a value is a change.
    act(() => result.current.inline.setField('name', ''));
    expect(result.current.hold).toBe('unsaved');
  });

  it('a session that names its record is compared with that one, not with the page\'s (objectstack#45197)', () => {
    const { result } = renderHook(() => ({ inline: useInlineEdit()!, hold: useRecordChangesHold() }), {
      wrapper: ({ children }) => (
        <RecordContextProvider objectName="order" recordId="1" data={{ status: 'open' }}>
          <RecordChangesProvider>
            <InlineEditProvider record={{ status: 'draft', quantity: 3 }}>{children}</InlineEditProvider>
          </RecordChangesProvider>
        </RecordContextProvider>
      ),
    });
    act(() => result.current.inline.enter());
    act(() => result.current.inline.setField('quantity', ''));
    expect(result.current.hold).toBe('unsaved');
    act(() => {
      result.current.inline.setField('quantity', 3);
      result.current.inline.setField('status', 'draft');
    });
    expect(result.current.hold).toBeNull();
    act(() => result.current.inline.setField('status', 'open'));
    expect(result.current.hold).toBe('unsaved');
  });
});

describe('useRecordActionHold — which actions wait, and what they say (objectstack#44855)', () => {
  it('names the state, and lets an address and a host entry through', () => {
    const { result, rerender } = setup({ unsaved: true, saving: false });
    expect(result.current.held(SUBMIT)).toBe('Unsaved changes');
    expect(result.current.held({ type: 'url', target: '/print' })).toBeUndefined();
    expect(result.current.held({ type: 'navigation', to: '/x' })).toBeUndefined();
    expect(result.current.held({ name: 'sys_edit', type: 'script', onClick: () => {} })).toBeUndefined();
    expect(result.current.held(undefined)).toBeUndefined();
    rerender({ a: { unsaved: false, saving: true }, b: NONE });
    expect(result.current.held(SUBMIT)).toBe('Saving…');
    rerender({ a: NONE, b: NONE });
    expect(result.current.held(SUBMIT)).toBeUndefined();
  });
});
