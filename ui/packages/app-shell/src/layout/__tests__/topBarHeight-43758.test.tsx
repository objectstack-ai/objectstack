// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43758 — one height for every bar at the top of a console page,
 * from 768 px up: `PAGE_BAR_HEIGHT` in `@object-ui/components`.
 *
 * Drawn here with the real components: a list page's, a column page's and
 * every other console page's header (objectstack#43766), both forms of the
 * record bar, the two comments panels and the list skeleton. Each carries the
 * constant and no other height for that width, so a bar that goes its own way
 * again fails by name. The sidebar's first row is held to it in `UnifiedSidebar.footerSlot-36739.test.tsx`, which mounts the
 * real sidebar; the pixels are `e2e/list-frame-geometry-35548.spec.ts`'s and
 * the boot frame's `e2e/console-boot-frame-geometry.spec.ts`.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PAGE_BAR_HEIGHT, RecordTopBar } from '@object-ui/components';
import { DiscussionContextProvider } from '@object-ui/react';
import { CommentsPanel, ViewCommentsPanel } from '@object-ui/plugin-detail';
import { PageHeader } from '../PageHeader';
import { SkeletonGrid } from '../../skeletons/SkeletonGrid.js';

afterEach(() => cleanup());

const noop = () => {};

const BARS: Array<{ name: string; draw: React.ReactElement; bar: string; phone: string | null }> = [
  { name: 'a list page\'s header', draw: <PageHeader posture="list" title="Tasks" />, bar: '[data-testid="page-header"]', phone: 'h-11' },
  { name: 'a column page\'s header', draw: <PageHeader posture="column" title="Settings" />, bar: '[data-testid="page-header"]', phone: 'h-11' },
  { name: 'a dashboard\'s, a report\'s and the approvals inbox\'s header', draw: <PageHeader title="Sales" />, bar: '[data-testid="page-header"]', phone: null },
  { name: 'a record page\'s first row', draw: <RecordTopBar record={<span>Acme</span>} />, bar: '[data-record-top-bar-nav]', phone: 'min-h-10' },
  { name: 'the one-row record bar', draw: <RecordTopBar />, bar: '[data-record-top-bar]', phone: 'min-h-11' },
  {
    name: 'a record\'s comments panel',
    draw: (
      <DiscussionContextProvider items={[]}>
        <CommentsPanel onClose={noop} />
      </DiscussionContextProvider>
    ),
    bar: '[data-comments-panel] > header',
    phone: 'h-11',
  },
  {
    name: 'a list\'s comments panel',
    draw: (
      <ViewCommentsPanel
        threads={[]}
        state="ready"
        filter={{ showResolved: false, onlyMine: false }}
        onFilterChange={vi.fn()}
        onClose={noop}
        expandedIds={new Set<string>()}
        onExpand={noop}
        renderExpanded={() => null}
      />
    ),
    bar: '[data-view-comments-panel] > header',
    phone: 'h-11',
  },
  { name: 'the list skeleton\'s page bar', draw: <SkeletonGrid />, bar: '[data-skeleton-shape="grid"] > :first-child', phone: 'h-11' },
];

describe('one page bar height from 768 px up (objectstack#43758)', () => {
  it('is 48 px, and says nothing about a narrower window', () => {
    expect(PAGE_BAR_HEIGHT).toBe('md:h-12');
  });

  it.each(BARS)('$name reads it, and keeps its own height below', ({ draw, bar, phone }) => {
    const { container } = render(<MemoryRouter>{draw}</MemoryRouter>);
    const el = container.querySelector(bar)!;
    expect(el, `no element at ${bar}`).not.toBeNull();
    const classes = el.className.split(/\s+/);
    // `null`: as tall as what it holds, with no height of its own.
    if (phone) expect(classes).toContain(phone);
    expect(classes.filter((c) => /^(md|lg|xl):(min-|max-)?h-/.test(c))).toEqual([PAGE_BAR_HEIGHT]);
  });
});
