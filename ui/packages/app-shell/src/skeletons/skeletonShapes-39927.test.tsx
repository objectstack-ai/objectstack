// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39927 — the route skeletons' shapes and their one animation.
 *
 * Every grey block of every route skeleton, of the boot frame's chrome and of
 * the list's loader is the shared `Skeleton` primitive, so each pulses with
 * the one keyframe, duration and opacity range that primitive carries; none
 * adds an animation, an opacity of its own or a translucent grey.
 */

// The workbench home's loader case loads `services/builtinComponents.tsx`,
// whose registrations reach these behind dynamic imports (the
// CEL authoring helpers among them): paid here, during collection, so no clocked case
// pays that transform (`scripts/check-test-source-alias.mjs`, "The source
// reach").
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { Skeleton } from '@object-ui/components';
import { ListView } from '@object-ui/plugin-list';
import { SchemaRendererProvider } from '@object-ui/react';
import type { DataSource, ListViewSchema } from '@object-ui/types';
import { ConsoleBootShell, RouteMetadataSkeleton } from '../console/ConsoleBootShell.js';
import { getAppComponent } from '../services/componentRegistry.js';
import '../services/builtinComponents.js';
import { SkeletonDashboard, SkeletonDetail, SkeletonGrid, SkeletonHome, SkeletonPage } from './index.js';

// The workbench home's module, as the lazy registration loads it: a stand-in
// page, so the test sees the loader hand over to it.
vi.mock('../console/workbench/WorkbenchHomePage.js', () => ({
  WorkbenchHomePage: () => <div data-testid="workbench-home-page-stand-in" />,
}));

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

  it('the home skeleton is a greeting, a row of app tiles and two list cards; from 1024 px up no tiles (objectstack#46560)', () => {
    const parts = () => {
      const { container, unmount } = render(<SkeletonHome />);
      const inner = container.querySelector('[data-skeleton-shape="home"]')!.firstElementChild!;
      const counts = Array.from(inner.children, (part) => part.children.length);
      unmount();
      return counts;
    };
    const { happyDOM } = window as unknown as {
      happyDOM: { setViewport: (v: { width: number; height: number }) => void };
    };
    happyDOM.setViewport({ width: 1023, height: 768 });
    expect(parts()).toEqual([2, 4, 2]);
    happyDOM.setViewport({ width: 1024, height: 768 });
    expect(parts()).toEqual([2, 2]);
  });
});

describe('the workbench home draws the home skeleton (objectstack#39927)', () => {
  /** The skeleton shape drawn inside `el`. */
  const shapeIn = (el: Element) => el.querySelector('[data-skeleton-shape]')?.getAttribute('data-skeleton-shape');

  it('the route slot and the boot frame draw it on the workbench home route', () => {
    const slot = render(<RouteMetadataSkeleton kind="workbench-home" />);
    expect(shapeIn(slot.getByTestId('route-metadata-skeleton'))).toBe('home');
    slot.unmount();

    const boot = render(
      <MemoryRouter initialEntries={['/apps/workbench/component/workbench/home']}>
        <ConsoleBootShell />
      </MemoryRouter>,
    );
    const frameSlot = boot.getByTestId('route-metadata-skeleton');
    expect(frameSlot.getAttribute('data-skeleton-kind')).toBe('workbench-home');
    expect(shapeIn(frameSlot)).toBe('home');
  });

  it("while the page's module loads it draws the home skeleton, not a line of text, then the page", async () => {
    const Registered = getAppComponent('workbench:home')!.component;
    const { container, getByTestId, findByTestId } = render(<Registered />);
    const loading = getByTestId('workbench-home-module-loading');
    expect(loading.getAttribute('data-skeleton-kind')).toBe('workbench-home');
    expect(shapeIn(loading)).toBe('home');
    expect(container.textContent).not.toMatch(/Loading/);
    await findByTestId('workbench-home-page-stand-in');
    expect(container.querySelector('[data-testid="workbench-home-module-loading"]')).toBeNull();
  });
});
