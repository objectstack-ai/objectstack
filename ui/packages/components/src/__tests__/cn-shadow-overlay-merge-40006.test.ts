/**
 * `cn` knows the theme's shadow token (objectstack-ai/objectstack#40006).
 *
 * The menus and popovers draw `shadow-overlay` (`--shadow-overlay` in
 * `src/index.css`), and a call site may pass its own shadow onto one of them
 * (`FieldInPlaceEditor` passes `shadow-lg` to a popover). A stock
 * `tailwind-merge` reads `shadow-overlay` as a shadow COLOUR and keeps both
 * classes, so the stylesheet's rule order would pick the winner. `cn` is told
 * the token is a shadow size, so the caller's class replaces it.
 */
import { describe, expect, it } from 'vitest';
import { twMerge } from 'tailwind-merge';
import { cn } from '../lib/utils';

describe('cn merges a caller shadow over shadow-overlay (#40006)', () => {
  it('a caller shadow-lg replaces shadow-overlay', () => {
    expect(cn('shadow-overlay', 'shadow-lg')).toBe('shadow-lg');
  });

  it('a caller shadow-none replaces shadow-overlay', () => {
    expect(cn('shadow-overlay', 'shadow-none')).toBe('shadow-none');
  });

  it('shadow-overlay replaces an upstream shadow-md given before it', () => {
    expect(cn('shadow-md', 'shadow-overlay')).toBe('shadow-overlay');
  });

  it('CONTROL: a stock tailwind-merge keeps both, which is what cn must not do', () => {
    expect(twMerge('shadow-overlay', 'shadow-lg')).toBe('shadow-overlay shadow-lg');
  });
});
