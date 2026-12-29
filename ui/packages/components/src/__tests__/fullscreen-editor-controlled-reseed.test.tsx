/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `FullscreenEditor` in controlled use (`open` / `onOpenChange`): the draft is
 * seeded from `value` EACH time the dialog opens, as the `open` prop's TSDoc
 * promises — not only once, when the component mounts.
 *
 * A host that mounts the editor only while it is open cannot tell the two
 * apart, because a fresh mount seeds from `value` anyway. So every case here
 * keeps ONE instance mounted across close and reopen; that is the only shape
 * in which a missing reseed shows.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';

import { FullscreenEditor } from '../custom/fullscreen-editor';

afterEach(cleanup);

function editor(props: { value: string; open: boolean; onOpenChange?: (open: boolean) => void }) {
  return (
    <FullscreenEditor
      value={props.value}
      open={props.open}
      onOpenChange={props.onOpenChange ?? vi.fn()}
      onCommit={vi.fn()}
      label="Notes"
      testIdPrefix="probe"
      error={undefined}
    >
      {(draft, setDraft, disabled, aria) => (
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          disabled={disabled}
          data-testid="probe-input"
          {...aria}
        />
      )}
    </FullscreenEditor>
  );
}

const input = () => screen.getByTestId('probe-input') as HTMLTextAreaElement;

describe('FullscreenEditor — controlled open reseeds the draft on every open', () => {
  it('draws no expand button of its own: the host owns the entry point', () => {
    render(editor({ value: 'first', open: false }));
    expect(screen.queryByTestId('probe-fullscreen-toggle')).toBeNull();
    expect(screen.queryByTestId('probe-fullscreen-dialog')).toBeNull();
  });

  it('a value changed while closed is the draft on the next open', () => {
    const { rerender } = render(editor({ value: 'first', open: true }));
    expect(input().value).toBe('first');

    rerender(editor({ value: 'first', open: false }));
    expect(screen.queryByTestId('probe-fullscreen-dialog')).toBeNull();

    rerender(editor({ value: 'second', open: false }));
    rerender(editor({ value: 'second', open: true }));
    expect(input().value).toBe('second');
  });

  it('an edit that was cancelled does not survive into the next open', () => {
    const onOpenChange = vi.fn();
    const { rerender } = render(editor({ value: 'first', open: true, onOpenChange }));
    fireEvent.change(input(), { target: { value: 'first, edited' } });
    expect(input().value).toBe('first, edited');

    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));
    expect(onOpenChange).toHaveBeenLastCalledWith(false);

    rerender(editor({ value: 'first', open: false, onOpenChange }));
    rerender(editor({ value: 'first', open: true, onOpenChange }));
    expect(input().value).toBe('first');
  });
});
