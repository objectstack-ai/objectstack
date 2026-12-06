// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39927 — the route skeletons' shapes and their one animation.
 *
 * Every grey block of every route skeleton, of the boot frame's chrome and of
 * the list's loader is the shared `Skeleton` primitive, so each pulses with
 * the one keyframe, duration and opacity range that primitive carries; none
 * adds an animation, an opacity of its own or a translucent grey.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { Skeleton } from '@object-ui/components';
import { ListView } from '@object-ui/plugin-list';
import { SchemaRendererProvider } from '@object-ui/react';
import type { DataSource, ListViewSchema } from '@object-ui/types';
import { RouteMetadataSkeleton } from '../console/ConsoleBootShell.js';
import { SkeletonDashboard, SkeletonDetail, SkeletonGrid, SkeletonHome, SkeletonPage } from './index.js';

afterEach(cleanup);

/** The class string the shared primitive draws, read off the primitive itself. */
function sharedPulseTokens(): string[] {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(<Skeleton />);
  // The corner radius is a shape a block may set; the pulse and the grey are not.
  return (host.firstElementChild as HTMLElement).className.split(/\s+/).filter((c) => c && !c.startsWith('rounded'));
}

/** Every pulsing element under `root` carries the primitive's classes and nothing that changes its pulse. */
function expectOnePulse(root: Element, where: string) {
  const shared = sharedPulseTokens();
  expect(shared, 'the primitive pulses').toContain('animate-pulse');
  const animated = Array.from(root.querySelectorAll('[class*="animate-"]'));
  expect(animated.length, `${where}: draws grey blocks`).toBeGreaterThan(0);
  for (const el of animated) {
    const cls = el.className.split(/\s+/);
    for (const token of shared) expect(cls, `${where}: "${el.className}"`).toContain(token);
    expect(cls.filter((c) => c.startsWith('animate-')), `${where}: one animation`).toEqual(['animate-pulse']);
    expect(cls.some((c) => /^opacity-|^bg-muted\//.test(c)), `${where}: own opacity in "${el.className}"`).toBe(false);
    expect((el as HTMLElement).style.opacity, `${where}: inline opacity`).toBe('');
  }
}

describe('route skeletons share one pulse (objectstack#39927)', () => {
  it.each([
    ['grid', <SkeletonGrid key="g" />],
    ['detail', <SkeletonDetail key="d" />],
    ['dashboard', <SkeletonDashboard key="b" />],
    ['page', <SkeletonPage key="p" />],
    ['home', <SkeletonHome key="h" />],
  ])('the %s skeleton', (name, node) => {
    const { container } = render(node);
    expectOnePulse(container, name);
  });

  it("the list's loader, on its first load and on a later one", async () => {
    const ds = {
      find: vi.fn(() => new Promise(() => {})),
      findOne: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(),
      getObjectSchema: async (name: string) => ({ name, fields: { name: { type: 'text' } } }),
    } as unknown as DataSource;
    for (const viewType of ['grid', 'kanban'] as const) {
      const schema = { type: 'list-view', objectName: 'contacts', viewType, fields: ['name'] } as ListViewSchema;
      const { findByTestId, unmount } = render(
        <SchemaRendererProvider dataSource={ds}>
          <ListView schema={schema} dataSource={ds} />
        </SchemaRendererProvider>,
      );
      expectOnePulse(await findByTestId('list-loading'), `list loader (${viewType})`);
      unmount();
    }
  });
});

describe('the page and home skeletons (objectstack#39927)', () => {
  it('a page route draws the page skeleton: a header over one wide column of two cards', () => {
    const { getByTestId } = render(
      <MemoryRouter>
        <RouteMetadataSkeleton kind="page" />
      </MemoryRouter>,
    );
    const shape = getByTestId('route-metadata-skeleton').querySelector('[data-skeleton-shape]')!;
    expect(shape.getAttribute('data-skeleton-shape')).toBe('page');
    const [header, column] = Array.from(shape.children);
    expect(header.className).toContain('border-b');
    expect(column.children.length).toBe(2);
    for (const card of Array.from(column.children)) expect(card.className).toContain('rounded-lg border');
  });

  it('the other kinds keep their shapes; an app root keeps the grid one', () => {
    const shapeOf = (kind: 'grid' | 'detail' | 'dashboard' | 'home') => {
      const { getByTestId, unmount } = render(<RouteMetadataSkeleton kind={kind} />);
      const el = getByTestId('route-metadata-skeleton');
      const shape = el.querySelector('[data-skeleton-shape]')?.getAttribute('data-skeleton-shape') ?? 'unmarked';
      unmount();
      return shape;
    };
    expect(shapeOf('grid')).toBe('grid');
    expect(shapeOf('home')).toBe('grid');
    expect(shapeOf('detail')).toBe('unmarked');
    expect(shapeOf('dashboard')).toBe('unmarked');
  });

  it('the home skeleton is a greeting, a row of app tiles and two list cards', () => {
    const { container } = render(<SkeletonHome />);
    const inner = container.querySelector('[data-skeleton-shape="home"]')!.firstElementChild!;
    const [greeting, tiles, lists] = Array.from(inner.children);
    expect(greeting.children.length).toBe(2);
    expect(tiles.children.length).toBe(4);
    expect(lists.children.length).toBe(2);
  });
});
