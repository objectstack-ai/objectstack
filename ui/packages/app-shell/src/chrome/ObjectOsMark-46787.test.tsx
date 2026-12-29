// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46787 — the product's own mark: the full drawing from 30 px up,
 * the simplified one below, in the brand's own colors; and the two shell heads
 * that draw it show a deployment's logo instead where one is set. The sign-in
 * page's case is `AuthLayout.brand-logo.test.tsx`, the loading screen's
 * `LoadingScreen.bootFrame-39928.test.tsx`.
 */

import '@testing-library/jest-dom/vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/spec/kernel';
import { HomeMenuHead } from '../layout/WorkbenchHomeMenu';
import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../runtime-config';
import { ObjectOsMark } from './ObjectOsMark';

const PUBLIC = join(__dirname, '../../../../apps/console/public');
const ringOf = (svg: string) => /d="(M10\.28[^"]+)"/.exec(svg)?.[1];

afterEach(() => {
  cleanup();
  resetRuntimeConfigForTesting();
  vi.unstubAllGlobals();
});

async function bootWithLogo(logoUrl: string) {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ branding: { logoUrl } }) })));
  await initRuntimeConfig();
}

describe('the product mark (objectstack#46787)', () => {
  it.each([
    { variant: 'full' as const, file: 'app-icon.svg' },
    { variant: 'small' as const, file: 'favicon.svg' },
  ])('$variant is the drawing of $file', ({ variant, file }) => {
    const { container } = render(<ObjectOsMark variant={variant} />);
    expect(container.querySelector('path')).toHaveAttribute('d', ringOf(readFileSync(join(PUBLIC, file), 'utf8')));
  });

  it('keeps the brand’s colors whatever the theme’s, and only its face follows light and dark', () => {
    const { container } = render(<ObjectOsMark variant="full" />);
    const svg = container.querySelector('svg')!;
    expect(svg.outerHTML).not.toMatch(/primary/);
    expect(svg).toHaveClass('text-[#1C1C22]', 'dark:text-white');
    expect([...svg.querySelectorAll('path')].map((path) => path.getAttribute('fill') ?? path.getAttribute('stroke'))).toEqual([
      '#FF6B4A',
      '#FFB627',
      'currentColor',
      'currentColor',
    ]);
  });

  it.each(['full', 'small'] as const)('in one tone the %s mark takes the text color around it and no other', (variant) => {
    const { container } = render(<ObjectOsMark variant={variant} tone="mono" />);
    const svg = container.querySelector('svg')!;
    expect(svg.outerHTML).not.toMatch(/#[0-9a-f]{6}|dark:/i);
    const ink = [...svg.querySelectorAll('path, ellipse')].map((shape) => shape.getAttribute('fill') ?? shape.getAttribute('stroke'));
    expect(new Set(ink)).toEqual(new Set(['currentColor']));
  });
});

describe('the head of the home’s menu', () => {
  it('draws the simplified mark at 22 px where the deployment set no logo', () => {
    render(<HomeMenuHead />);
    expect(screen.getByTestId('sidebar-home-head').querySelector('[data-objectos-mark="small"]')).toHaveClass('size-[22px]');
  });

  it('draws the deployment’s logo alone where it set one', async () => {
    await bootWithLogo('/acme.svg');
    render(<HomeMenuHead />);
    const head = screen.getByTestId('sidebar-home-head');
    expect(head.querySelector('img')).toHaveAttribute('src', '/acme.svg');
    expect(head.querySelector('[data-objectos-mark]')).toBeNull();
  });
});
