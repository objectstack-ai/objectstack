// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { CSSProperties } from 'react';
import { contrastRatio, hexToHSL } from '@object-ui/core';
import { getServedBrandColor } from '../../runtime-config.js';

/** The two foregrounds the console pairs with a brand colour, as `AppShell` does. */
const ON_BRAND_LIGHT = '#ffffff';
const ON_BRAND_DARK = '#0f172a';
const ON_BRAND_LIGHT_HSL = '0 0% 100%';
const ON_BRAND_DARK_HSL = '222 47% 11%';

/**
 * objectstack#40330 — the sign-in, sign-up and password pages (and, since
 * objectstack#40877, the invitation page, which paints its own shell) belong to no
 * app, so they take the deployment's brand colour (Setup › Branding, served as
 * `branding.brandColor`) as their primary: the button, the links, the brand
 * tile and the glow all read `--primary`. Only this shell's subtree is
 * re-coloured; the console's own accent is untouched.
 *
 * Light theme: the colour itself, with whichever brand foreground contrasts
 * more. Dark theme: the same hue lifted to a 65 % lightness floor (a very
 * saturated colour eased back) with the near-black foreground — the rule the
 * app tiles use for a declared colour on dark surfaces (`appTileColors`).
 * The colour reaches the page only as custom properties, so `dark:` stays a
 * real variant (AGENTS.md section 2, the author-declared colour carve-out).
 *
 * `undefined` when the runtime served no brand colour, or not a hex one: the
 * theme's own `--primary` then applies, in both themes, as before.
 */
export function authBrandPrimary(brandColor: string | undefined): CSSProperties | undefined {
  const hex = brandColor?.trim();
  if (!hex || !hex.startsWith('#')) return undefined;
  const parts = /^(\d+) (\d+)% (\d+)%$/.exec(hexToHSL(hex) ?? '');
  if (!parts) return undefined;
  const [h, sat, l] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
  const onLight = contrastRatio(hex, ON_BRAND_LIGHT) ?? 0;
  const onDark = contrastRatio(hex, ON_BRAND_DARK) ?? 0;
  const darkSat = sat > 80 ? Math.max(sat - 10, 70) : sat;
  return {
    '--os-auth-primary': `${h} ${sat}% ${l}%`,
    '--os-auth-primary-fg': onLight >= onDark ? ON_BRAND_LIGHT_HSL : ON_BRAND_DARK_HSL,
    '--os-auth-primary-dark': `${h} ${darkSat}% ${Math.max(l, 65)}%`,
    '--os-auth-primary-fg-dark': ON_BRAND_DARK_HSL,
  } as CSSProperties;
}

/**
 * Literal utilities so Tailwind emits them; the values arrive as custom
 * properties. Both layers are set: the theme's `--primary` triplet, and the
 * `--color-*` tokens the utilities (`bg-primary`, `ring-ring`) read, which the
 * theme resolves once at the root and so do not follow a `--primary` set lower.
 */
export const AUTH_BRAND_PRIMARY_CLASSES = [
  '[--primary:var(--os-auth-primary)] [--primary-foreground:var(--os-auth-primary-fg)] [--ring:var(--os-auth-primary)]',
  '[--color-primary:hsl(var(--os-auth-primary))] [--color-primary-foreground:hsl(var(--os-auth-primary-fg))] [--color-ring:hsl(var(--os-auth-primary))]',
  'dark:[--primary:var(--os-auth-primary-dark)] dark:[--primary-foreground:var(--os-auth-primary-fg-dark)] dark:[--ring:var(--os-auth-primary-dark)]',
  'dark:[--color-primary:hsl(var(--os-auth-primary-dark))] dark:[--color-primary-foreground:hsl(var(--os-auth-primary-fg-dark))] dark:[--color-ring:hsl(var(--os-auth-primary-dark))]',
].join(' ');

/**
 * objectstack#40877 — the served brand colour as the props a page root spreads:
 * `style` carries the custom properties, `className` the utilities that read
 * them, `data-brand-primary` marks the root for tests. All three are absent
 * when no brand colour was served, so the theme's own primary applies.
 */
export function servedAuthBrandPrimaryProps(): {
  style?: CSSProperties;
  className?: string;
  'data-brand-primary'?: '';
} {
  const style = authBrandPrimary(getServedBrandColor());
  return style ? { style, className: AUTH_BRAND_PRIMARY_CLASSES, 'data-brand-primary': '' } : {};
}
