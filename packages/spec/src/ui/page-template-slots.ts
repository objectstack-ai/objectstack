// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The page layout templates and the regions each places, as plain values; the
 * page shapes and the region placement check that read them are
 * `./page.zod.ts`.
 *
 * Zod-free, so a browser's first load reads the layout vocabulary without the
 * schema graph (`@objectstack/spec/browser-safe`, #40029).
 */

/**
 * The page layout templates the console registers, and the regions each one
 * places — the layout vocabulary, declared here so an author and `os validate`
 * can see it (maintainer ruling A on objectstack#23610, record 6190536588).
 *
 * Measured against the renderer, objectui
 * `packages/components/src/renderers/layout/page.tsx` (`TEMPLATE_REGISTRY` and
 * each template's `findRegion` calls; region names match case-insensitively):
 *
 *  - `default` — header / sidebar / main / aside / footer (sidebar and aside
 *    beside main, header and footer spanning it);
 *  - `header-sidebar-main` — header / sidebar / main;
 *  - `three-column` — the same five as `default`;
 *  - `dashboard` — header / footer, and an OPEN GRID: every other region,
 *    whatever its name, is a grid cell. By design it places any name.
 *
 * A region a template does not place is not dropped by the renderer — it is
 * stacked under `main` at full width with its declared `width` ignored, which
 * is the silent mis-layout this table exists to refuse
 * (`checkPageRegionPlacement`, `./page.zod.ts`). `full-width` is retired: it was a second
 * name for `default` (the same component) — `PAGE_TEMPLATE_RETIRED_GUIDANCE` (`./page.zod.ts`).
 */
export const PAGE_TEMPLATE_SLOTS = {
  default: ['header', 'sidebar', 'main', 'aside', 'footer'],
  'header-sidebar-main': ['header', 'sidebar', 'main'],
  'three-column': ['header', 'sidebar', 'main', 'aside', 'footer'],
  dashboard: ['header', 'footer'],
} as const satisfies Readonly<Record<string, readonly string[]>>;

/** The templates whose every other region is a grid cell — they place any region name. */
export const PAGE_TEMPLATE_OPEN_GRID: readonly PageTemplate[] = ['dashboard'];

/** A page layout template name — a key of {@link PAGE_TEMPLATE_SLOTS}. */
export type PageTemplate = keyof typeof PAGE_TEMPLATE_SLOTS;
