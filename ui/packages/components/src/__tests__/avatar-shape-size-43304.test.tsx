/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/** The `avatar` node draws its declared `shape` and `size` (objectstack#43304). */

import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ComponentRegistry } from '@object-ui/core';
import { SchemaRenderer } from '@object-ui/react';

import '../renderers/data-display/avatar';

afterEach(() => cleanup());

/** The avatar's box and its letters, each as its sorted class list. */
function draw(extra: Record<string, unknown> = {}) {
  const { container } = render(<SchemaRenderer schema={{ type: 'avatar', fallback: 'AC', ...extra } as never} />);
  const letters = [...container.querySelectorAll('span')].find((el) => el.children.length === 0 && el.textContent === 'AC')!;
  const box = letters.parentElement!;
  return { box, boxClasses: [...box.classList], letterClasses: [...letters.classList] };
}

describe('avatar shape and size', () => {
  it('draws the 40 px circle when neither is declared, and for the declared defaults', () => {
    const plain = draw();
    expect(plain.boxClasses).toEqual(expect.arrayContaining(['h-10', 'w-10', 'rounded-full']));
    expect(plain.letterClasses).toContain('rounded-full');
    const declared = draw({ size: 'default', shape: 'circle' });
    expect(declared.boxClasses).toEqual(plain.boxClasses);
    expect(declared.letterClasses).toEqual(plain.letterClasses);
  });

  it('rounds a square avatar, its letters included, by the box\'s own corners', () => {
    const { boxClasses, letterClasses } = draw({ shape: 'square' });
    expect(boxClasses).toEqual(expect.arrayContaining(['rounded-md', 'overflow-hidden', 'h-10', 'w-10']));
    expect(boxClasses).not.toContain('rounded-full');
    expect(letterClasses).toContain('rounded-[inherit]');
    expect(letterClasses).not.toContain('rounded-full');
  });

  it.each([['sm', '8'], ['lg', '12'], ['xl', '16']])('draws size %s in its own box', (size, step) => {
    const { boxClasses } = draw({ size });
    expect(boxClasses).toEqual(expect.arrayContaining([`h-${step}`, `w-${step}`, 'rounded-full']));
    expect(boxClasses).not.toContain('h-10');
    expect(boxClasses).not.toContain('w-10');
  });

  it('lets the author\'s className win over both', () => {
    const { boxClasses } = draw({ size: 'xl', shape: 'square', className: 'h-9 w-9 rounded-xl' });
    expect(boxClasses).toEqual(expect.arrayContaining(['h-9', 'w-9', 'rounded-xl']));
    for (const lost of ['h-16', 'w-16', 'rounded-md']) expect(boxClasses).not.toContain(lost);
  });

  it('puts neither key on the DOM node', () => {
    const { box } = draw({ size: 'xl', shape: 'square' });
    expect(box.hasAttribute('size')).toBe(false);
    expect(box.hasAttribute('shape')).toBe(false);
  });

  it('offers both as inputs', () => {
    const inputs = ComponentRegistry.getConfig('ui:avatar')?.inputs ?? [];
    expect(inputs.find((i) => i.name === 'size')?.enum).toEqual(['sm', 'default', 'lg', 'xl']);
    expect(inputs.find((i) => i.name === 'shape')?.enum).toEqual(['circle', 'square']);
  });
});
