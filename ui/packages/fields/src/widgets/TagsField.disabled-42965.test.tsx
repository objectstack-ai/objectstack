/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A disabled tags field does not change (objectstack#42965). Every way this
 * widget writes a value is tried: a tag's remove button, Backspace, Enter, a
 * comma, and the draft that a blur commits.
 *
 * A form disables its fields while it saves, so a field can turn disabled with
 * a draft in it. The draft then stays in the box for when it is enabled again.
 */

import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { TagsField } from './TagsField';

afterEach(cleanup);

const face = (onChange: (v: string[]) => void, disabled: boolean, inCell = false) => (
  <TagsField
    {...({ name: 'labels', disabled, inCell } as any)}
    field={{ name: 'labels', type: 'tags' } as any}
    value={['a', 'b']}
    onChange={onChange}
  />
);

describe('a disabled TagsField keeps its value (objectstack#42965)', () => {
  it.each([['in a form', false], ['in a grid cell', true]])('%s: the remove button removes nothing', async (_where, inCell) => {
    const onChange = vi.fn();
    render(face(onChange, true, inCell));
    const remove = screen.getByRole('button', { name: 'Remove a' });
    // `fireEvent` too: it reaches the handler past the CSS that stops a pointer.
    await userEvent.setup({ pointerEventsCheck: 0 }).click(remove);
    fireEvent.click(remove);
    expect(onChange).not.toHaveBeenCalled();
    expect(remove).toBeDisabled();
  });

  it('Backspace, Enter, a comma and a blur change nothing, and the draft stays', () => {
    const onChange = vi.fn();
    const { rerender } = render(face(onChange, false));
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'c' } });
    rerender(face(onChange, true));
    expect(input).toBeDisabled();
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: ',' });
    fireEvent.blur(input);
    expect(onChange).not.toHaveBeenCalled();
    expect(input).toHaveValue('c');

    fireEvent.change(input, { target: { value: '' } });
    fireEvent.keyDown(input, { key: 'Backspace' });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('control: the same field, enabled, takes each of them', () => {
    const onChange = vi.fn();
    render(face(onChange, false));
    const input = screen.getByRole('textbox');
    fireEvent.click(screen.getByRole('button', { name: 'Remove a' }));
    expect(onChange).toHaveBeenLastCalledWith(['b']);
    fireEvent.keyDown(input, { key: 'Backspace' });
    expect(onChange).toHaveBeenLastCalledWith(['a']);
    for (const commit of [
      () => fireEvent.keyDown(input, { key: 'Enter' }),
      () => fireEvent.keyDown(input, { key: ',' }),
      () => fireEvent.blur(input),
    ]) {
      onChange.mockClear();
      fireEvent.change(input, { target: { value: 'c' } });
      commit();
      expect(onChange).toHaveBeenCalledWith(['a', 'b', 'c']);
    }
  });
});
