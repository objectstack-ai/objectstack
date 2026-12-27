/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * objectstack#46129 — the host may ask for another tab on a strip already drawn
 * (a comment notice's link, followed on the record it is about). The address
 * catching up with the reader's own switches is not such a request.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import React from 'react';
import { SchemaRenderer } from '@object-ui/react';
import '../renderers';
import '@object-ui/react-runtime';

const body = (content: string) => [{ type: 'element:text', properties: { content } }];
const strip = (defaultTab: string | undefined, onTabChange: (value: string) => void) => (
  <SchemaRenderer
    schema={{
      type: 'page:tabs',
      id: 'tabs',
      defaultTab,
      onTabChange,
      properties: {
        items: [
          { label: 'Details', value: 'details', children: body('DETAILS BODY') },
          { label: 'Files', value: 'files', children: body('FILES BODY') },
          { label: 'Notes', value: 'notes', children: body('NOTES BODY') },
        ],
      },
    } as never}
  />
);

describe('page:tabs — a tab the host asks for later (objectstack#46129)', () => {
  it('selects it, without reporting it back', () => {
    const onTabChange = vi.fn();
    const { rerender, getByText } = render(strip(undefined, onTabChange));
    expect(getByText('DETAILS BODY')).toBeTruthy();
    rerender(strip('files', onTabChange));
    expect(getByText('FILES BODY')).toBeTruthy();
    expect(onTabChange).not.toHaveBeenCalled();
  });

  it('the address catching up with the reader does not move the strip', () => {
    const onTabChange = vi.fn();
    const { rerender, getByText } = render(strip(undefined, onTabChange));
    fireEvent.mouseDown(getByText('Notes'), { button: 0 });
    expect(onTabChange).toHaveBeenLastCalledWith('notes');
    rerender(strip('notes', onTabChange));
    expect(getByText('NOTES BODY')).toBeTruthy();
    rerender(strip(undefined, onTabChange));
    expect(getByText('NOTES BODY')).toBeTruthy();
  });
});
