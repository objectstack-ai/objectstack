/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39227 — a long link in an assistant answer wraps in place instead of dropping below
 * its list bullet. streamdown draws the link as a `<button>` (link safety), a
 * button is one unbreakable inline-block, so the answer turns that button's
 * box off with `display: contents`.
 *
 * happy-dom applies no Tailwind stylesheet, so this pins the CLASS contract:
 * the answer root carries the utility, and the link is the element its
 * selector names.
 */
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MessageResponse } from '../elements/message';

const LONG_LABEL =
  'Group office: a very long policy title that is far wider than the chat panel it is read in (No. 2025-29)';

describe('a long link in an assistant answer', () => {
  it('flows as inline text: the link button\'s own box is turned off', async () => {
    const { container } = render(
      <MessageResponse>{`**Sources**\n\n- [${LONG_LABEL}](https://example.com/policy/29) No. 2025-29`}</MessageResponse>
    );
    const link = await screen.findByText(LONG_LABEL);
    const button = link.closest('button');
    expect(button).not.toBeNull();
    expect(button).toHaveAttribute('data-streamdown', 'link');
    const root = button!.closest('.\\[\\&_button\\[data-streamdown\\=link\\]\\]\\:contents');
    expect(root).not.toBeNull();
    expect(container.contains(root)).toBe(true);
  });
});
