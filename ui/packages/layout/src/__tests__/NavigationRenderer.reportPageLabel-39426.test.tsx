/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39426 — an unlabelled `report` or `page` navigation entry shows
 * its target's CURRENT label, the same rung a view, an object and a dashboard
 * entry walk (the September navigation-label ruling, widened to report and
 * page by ruling 7405877675 on that card).
 *
 * The host answers through `resolveTargetLabel` with the `report` and `page`
 * target kinds; the machine name stays the last rung. The controls: a present
 * label stays verbatim and the resolver is not asked; a rename is a new answer
 * on the same nav tree, with nothing stored.
 */

import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { NavigationItem } from '@object-ui/types';
import { SidebarProvider } from '@object-ui/components';
import {
  NavigationRenderer,
  resolveNavItemLabel,
  type NavLabelTarget,
  type NavTargetLabelResolver,
} from '../NavigationRenderer';

/** A host that knows a report's and a page's label by name. */
function host(labels: { reports?: Record<string, string>; pages?: Record<string, string> }): NavTargetLabelResolver {
  return (target: NavLabelTarget) => {
    switch (target.kind) {
      case 'report':
        return labels.reports?.[target.reportName];
      case 'page':
        return labels.pages?.[target.pageName];
      default:
        return undefined;
    }
  };
}

const REPORT_ENTRY: NavigationItem = { id: 'nav_item_1', type: 'report', reportName: 'ge_jinji_chengdu_yu_gu_feiyong' };
const PAGE_ENTRY: NavigationItem = { id: 'nav_page', type: 'page', pageName: 'home' };
const KNOWN = host({
  reports: { ge_jinji_chengdu_yu_gu_feiyong: '各紧急程度预估费用' },
  pages: { home: 'Home' },
});

const label = (item: NavigationItem, target?: NavTargetLabelResolver) =>
  resolveNavItemLabel(item, undefined, target);

describe('objectstack#39426 — an absent label inherits a report’s and a page’s label', () => {
  it('a report entry shows the report’s label, asked by name', () => {
    const spy = vi.fn(KNOWN);
    expect(label(REPORT_ENTRY, spy)).toBe('各紧急程度预估费用');
    expect(spy).toHaveBeenCalledWith({ kind: 'report', reportName: 'ge_jinji_chengdu_yu_gu_feiyong' });
  });

  it('a page entry shows the page’s label, asked by name', () => {
    const spy = vi.fn(KNOWN);
    expect(label(PAGE_ENTRY, spy)).toBe('Home');
    expect(spy).toHaveBeenCalledWith({ kind: 'page', pageName: 'home' });
  });

  it('falls to the machine name when the host has no label (or no resolver is wired)', () => {
    expect(label(REPORT_ENTRY, host({}))).toBe('ge_jinji_chengdu_yu_gu_feiyong');
    expect(label(PAGE_ENTRY, host({}))).toBe('home');
    expect(label(REPORT_ENTRY)).toBe('ge_jinji_chengdu_yu_gu_feiyong');
    expect(label(PAGE_ENTRY)).toBe('home');
  });

  it('a blank answer is no label: the machine name shows, never empty text', () => {
    const blank: NavTargetLabelResolver = () => '  ';
    expect(label(REPORT_ENTRY, blank)).toBe('ge_jinji_chengdu_yu_gu_feiyong');
    expect(label(PAGE_ENTRY, blank)).toBe('home');
  });

  it('control: a PRESENT label renders verbatim and the resolver is not asked', () => {
    const spy = vi.fn(KNOWN);
    expect(label({ ...REPORT_ENTRY, label: 'Costs' }, spy)).toBe('Costs');
    expect(label({ ...PAGE_ENTRY, label: 'home' }, spy)).toBe('home');
    expect(spy).not.toHaveBeenCalled();
  });

  it('the report index (a report entry with no reportName) still answers its own wording', () => {
    const resolver: NavTargetLabelResolver = (t) => (t.kind === 'reportIndex' ? 'All reports' : undefined);
    expect(label({ id: 'nav_reports', type: 'report' }, resolver)).toBe('All reports');
  });
});

describe('objectstack#39426 — NavigationRenderer draws the inherited report and page labels', () => {
  const tree = (resolveTargetLabel?: NavTargetLabelResolver) => (
    <MemoryRouter initialEntries={['/apps/repair']}>
      <SidebarProvider defaultOpen>
        <NavigationRenderer items={[REPORT_ENTRY, PAGE_ENTRY]} basePath="/apps/repair" resolveTargetLabel={resolveTargetLabel} />
      </SidebarProvider>
    </MemoryRouter>
  );

  it('shows each target’s label and follows a rename on the next render, with nothing stored', () => {
    const { rerender } = render(tree(KNOWN));
    expect(screen.getByRole('link', { name: '各紧急程度预估费用' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Home' })).toBeTruthy();
    expect(screen.queryByText('ge_jinji_chengdu_yu_gu_feiyong')).toBeNull();

    rerender(tree(host({ reports: { ge_jinji_chengdu_yu_gu_feiyong: 'Estimated cost by urgency' }, pages: { home: 'Start' } })));
    expect(screen.getByRole('link', { name: 'Estimated cost by urgency' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Start' })).toBeTruthy();
    expect(screen.queryByText('各紧急程度预估费用')).toBeNull();
    expect(REPORT_ENTRY).not.toHaveProperty('label');
    expect(PAGE_ENTRY).not.toHaveProperty('label');
  });
});
