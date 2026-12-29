/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45685: the `style` of a node reaches the element that an
 * `element:*` block draws, as it does on a `page:*` block. It was accepted and
 * dropped, so a text that asked for a font size kept the size of its variant.
 */

import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SchemaRenderer } from '@object-ui/react';
import '../elements';

const draw = (node: Record<string, unknown>) => render(<SchemaRenderer schema={node as never} />);

describe('element:* blocks draw the style of their node (objectstack#45685)', () => {
  it('sizes the text of element:text', () => {
    draw({ type: 'element:text', style: { fontSize: '5.5rem' }, properties: { content: 'A-01-03', variant: 'h1' } });
    expect(screen.getByRole('heading', { name: 'A-01-03' }).style.fontSize).toBe('5.5rem');
  });

  it('writes no style attribute on a text that asks for none', () => {
    draw({ type: 'element:text', properties: { content: 'plain' } });
    expect(screen.getByText('plain')).not.toHaveAttribute('style');
  });

  it('keeps the class of responsiveStyles beside it', () => {
    draw({
      type: 'element:text',
      id: 'both',
      style: { fontSize: '5.5rem' },
      responsiveStyles: { large: { color: 'red' } },
      properties: { content: 'both' },
    });
    const text = screen.getByText('both');
    expect(text.style.fontSize).toBe('5.5rem');
    expect(text).toHaveClass('os-s-both');
  });

  it('styles the line of element:divider', () => {
    const { container } = draw({ type: 'element:divider', style: { marginTop: '40px' } });
    expect(container.querySelector('[data-orientation]')).toHaveStyle({ marginTop: '40px' });
  });

  it('styles element:image and keeps its height prop unless the style names one', () => {
    draw({ type: 'element:image', style: { maxWidth: '50px' }, properties: { src: '/a.png', alt: 'one', height: 80 } });
    expect(screen.getByAltText('one')).toHaveStyle({ maxWidth: '50px', height: '80px' });
    draw({ type: 'element:image', style: { height: '30px' }, properties: { src: '/a.png', alt: 'two', height: 80 } });
    expect(screen.getByAltText('two')).toHaveStyle({ height: '30px' });
    draw({ type: 'element:image', style: { maxWidth: '50px' }, properties: { src: '/a.png', alt: 'three' } });
    expect(screen.getByAltText('three')).toHaveStyle({ maxWidth: '50px' });
  });

  it('styles the empty box of an element:image with no source', () => {
    draw({ type: 'element:image', style: { maxWidth: '50px' }, properties: {} });
    expect(screen.getByTestId('element-image-no-source')).toHaveStyle({ maxWidth: '50px', height: '120px' });
  });

  it('styles the button of element:button', () => {
    draw({ type: 'element:button', style: { marginTop: '40px' }, properties: { label: 'Go' } });
    expect(screen.getByRole('button', { name: 'Go' })).toHaveStyle({ marginTop: '40px' });
  });

  it('styles the box of element:number', () => {
    draw({ type: 'element:number', style: { marginTop: '40px' }, properties: { aggregate: 'count' } });
    expect(screen.getByTestId('element-number-no-object')).toHaveStyle({ marginTop: '40px' });
  });
});
