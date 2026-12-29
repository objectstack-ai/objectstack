/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A record-header highlight whose cell names what the stored value points at
 * put the stored id on its own tooltip: hovering the submitter's name on an
 * approval request read `usr_…` (objectstack#45396). CONTROL: a plain text
 * value keeps its tooltip, so a strip that dropped every tooltip would fail.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { HeaderHighlight } from '../HeaderHighlight';

const ID = 'usr_phone_demo';
/** The strip's own hover text, on the box it clips the cell with; the cell may carry one of its own. */
const stripTitle = (root: HTMLElement) => root.querySelector('span.block.min-w-0.truncate')!.getAttribute('title');

function strip(def: Record<string, unknown>) {
  return render(
    <HeaderHighlight
      fields={[{ name: 'who', label: 'Who' }] as any}
      data={{ who: ID }}
      objectSchema={{ fields: { who: def } }}
    />,
  ).container;
}

afterEach(() => cleanup());

describe('HeaderHighlight: a value drawn by its name has no stored id on its tooltip (objectstack#45396)', () => {
  it.each([
    ['a lookup', { type: 'lookup', reference: 'sys_user' }],
    ['a user reference', { type: 'user' }],
    ['a text field with a naming widget', { type: 'text', widget: 'recipient-picker' }],
  ])('%s', (_name, def) => {
    const container = strip(def);
    expect(container.textContent, 'CONTROL: the highlight drew its label').toContain('Who');
    expect(stripTitle(container)).toBeNull();
  });

  it('CONTROL: a plain text value keeps its tooltip', () => {
    expect(stripTitle(strip({ type: 'text' }))).toBe(ID);
  });
});
