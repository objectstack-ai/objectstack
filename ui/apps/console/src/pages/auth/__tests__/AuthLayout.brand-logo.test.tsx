// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The sign-in page's brand mark with an uploaded logo.
 *
 * An uploaded logo is drawn at the product mark's 36 px height with its width
 * following its own aspect ratio, capped at 160 px, so a 4:1 wordmark comes out
 * 144 × 36 instead of a thin strip squeezed into the 36 px square, and a square
 * logo stays a 36 px square. With no logo, the product's own mark is drawn.
 *
 * jsdom lays nothing out and loads no image, so these pins hold the sizing
 * classes and the structure; the rendered result at 4:1 and 1:1 is shown in the
 * PR's screenshots. Branding arrives through a stubbed
 * `GET /api/v1/runtime/config`, exactly as it does at boot.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { initRuntimeConfig } from '@object-ui/app-shell';
import { resetRuntimeConfigForTesting } from '../../../../../../packages/app-shell/src/runtime-config';
import { AuthLayout } from '../AuthLayout';

afterEach(() => {
  cleanup();
  resetRuntimeConfigForTesting();
  vi.unstubAllGlobals();
});

async function bootWithBranding(branding: Record<string, unknown>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, json: async () => ({ branding }) })) as unknown as typeof fetch,
  );
  await initRuntimeConfig();
}

function renderLayout() {
  return render(
    <AuthLayout>
      <p>form</p>
    </AuthLayout>,
  );
}

function classesOf(el: Element): string[] {
  return el.className.split(/\s+/).filter(Boolean);
}

describe('AuthLayout — an uploaded logo keeps the target height at any aspect ratio', () => {
  // Both a 4:1 wordmark and a 1:1 logo go through the same element: the class
  // list cannot depend on the image, so one set of pins covers both ratios.
  it.each([
    ['a 4:1 wordmark', '/acme-wordmark-4x1.png'],
    ['a 1:1 logo', '/acme-square-1x1.png'],
  ])('draws %s at 36 px tall, width by aspect ratio up to 160 px', async (_label, logoUrl) => {
    await bootWithBranding({ productName: 'Acme Studio', logoUrl });
    renderLayout();

    const logo = screen.getByTestId('auth-brand-logo');
    expect(logo.tagName).toBe('IMG');
    expect(logo.getAttribute('src')).toBe(logoUrl);
    expect(logo.getAttribute('alt')).toBe('Acme Studio');

    const logoClasses = classesOf(logo);
    expect(logoClasses).toEqual(expect.arrayContaining(['h-9', 'w-auto', 'max-w-40', 'object-contain']));
    // The pre-fix shape: the image stretched to a square box's width.
    expect(logoClasses).not.toContain('w-full');

    const tile = screen.getByTestId('auth-brand-tile');
    expect(tile.contains(logo)).toBe(true);
    const tileClasses = classesOf(tile);
    // The fixed square is the product mark's, not the logo's.
    expect(tileClasses).not.toContain('size-9');
    expect(tile.querySelector('[data-objectos-mark]')).toBeNull();
    expect(tileClasses).not.toContain('bg-primary');
    expect(tileClasses).not.toContain('overflow-hidden');
  });
});

describe('AuthLayout — no logo draws the product’s own mark', () => {
  it('draws it bare at 36 px, in full', () => {
    renderLayout();

    const tile = screen.getByTestId('auth-brand-tile');
    expect(classesOf(tile)).toContain('size-9');
    expect(classesOf(tile)).not.toContain('bg-primary');
    expect(tile.querySelector('[data-objectos-mark="full"]')).not.toBeNull();
    expect(screen.queryByTestId('auth-brand-logo')).toBeNull();
  });
});
