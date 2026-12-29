/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A record-header highlight draws no `title` tooltip carrying a placeholder
 * email (ruling 7828495574). The email face draws
 * `u-<token>@placeholder.invalid` as empty, but the highlight's own tooltip
 * fell back to `String(value)`, so a hover showed the address the face
 * withholds. CONTROL: a real address keeps its tooltip, so a strip that
 * dropped every tooltip would fail.
 */
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { HeaderHighlight } from '../HeaderHighlight';

const PLACEHOLDER = 'u-abcdefghijklmnopqrst@placeholder.invalid';
const REAL = 'ada@example.com';

const objectSchema = { fields: { email: { type: 'email' } } };
const fields = [{ name: 'email', label: 'Email' }] as any;

afterEach(() => cleanup());

describe('HeaderHighlight — a placeholder email draws no tooltip (ruling 7828495574)', () => {
  beforeAll(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  });

  it('CONTROL: a real address keeps its tooltip', () => {
    const { container } = render(
      <HeaderHighlight fields={fields} data={{ email: REAL }} objectSchema={objectSchema} />,
    );
    expect(container.querySelector(`[title="${REAL}"]`), 'the real address is the tooltip').not.toBeNull();
  });

  it('a placeholder address is in no attribute and no text', () => {
    const { container } = render(
      <HeaderHighlight fields={fields} data={{ email: PLACEHOLDER }} objectSchema={objectSchema} />,
    );
    expect(container.textContent, 'CONTROL: the highlight drew its label').toContain('Email');
    expect(container.innerHTML).not.toContain('placeholder.invalid');
  });
});
