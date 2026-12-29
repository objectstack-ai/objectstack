/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectui#13029 — the layout half of a navigation entry's API `dataSource`.
 *
 * The spec lets an entry declare `dataSource: { provider: 'api', read: { url },
 * path? }`, whose selected value its `visible` reads as `data`. Reading the
 * binding is the host's job (the console's is `useNavVisibility` in
 * `@object-ui/app-shell`), so this layer does two things, both pinned here:
 *
 *  - the item guard hands the evaluator the ENTRY beside its `visible`, on
 *    every path that shares the guard (the rows, the derived area visibility,
 *    the Favorites section), so a host evaluator can read the entry's binding;
 *  - the default evaluator, which reads no binding, hides an entry that
 *    declares one (an unknown navigation gate is closed). An entry without the
 *    key is drawn exactly as before.
 *
 * objectstack#43556 — `AppSchemaRenderer` answers the same in the three places
 * it judges an entry (area list, sidebar, mobile tab bar): it used to build a
 * default of its own, which ignored the binding and drew the entry.
 */

import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { NavigationItem } from '@object-ui/types';
import { SidebarProvider } from '@object-ui/components';
import { AppSchemaRenderer, type AppSchemaRendererProps } from '../AppSchemaRenderer';
import { NavigationRenderer, hasVisibleNavigationItems } from '../NavigationRenderer';

const APP = '/apps/crm';

const BOUND: NavigationItem = {
  id: 'nav_onboarding',
  type: 'page',
  label: 'Onboarding',
  pageName: 'onboarding',
  visible: 'data.total == 1',
  dataSource: { provider: 'api', read: { url: '/api/v1/cloud/home' }, path: 'summary' },
};
const PLAIN: NavigationItem = { id: 'nav_home', type: 'page', label: 'Home', pageName: 'home', visible: true };

function renderNav(items: NavigationItem[], props: Record<string, unknown> = {}) {
  return render(
    <MemoryRouter initialEntries={[APP]}>
      <SidebarProvider defaultOpen>
        <NavigationRenderer items={items} basePath={APP} {...props} />
      </SidebarProvider>
    </MemoryRouter>,
  );
}

describe('objectui#13029 — the item guard hands a host evaluator the entry it judges', () => {
  it('the evaluator receives each entry beside its `visible`, and its verdict decides the row', () => {
    const evaluateVisibility = vi.fn((_expr: unknown, entry?: NavigationItem) => entry?.id !== 'nav_home');
    renderNav([BOUND, PLAIN], { evaluateVisibility });
    expect(evaluateVisibility).toHaveBeenCalledWith('data.total == 1', BOUND);
    expect(evaluateVisibility).toHaveBeenCalledWith(true, PLAIN);
    expect(screen.getByRole('link', { name: 'Onboarding' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Home' })).toBeNull();
  });

  it('the derived area visibility asks the same evaluator with the entry', () => {
    const evaluateVisibility = vi.fn((_expr: unknown, entry?: NavigationItem) => entry === BOUND);
    expect(hasVisibleNavigationItems([BOUND], { evaluateVisibility })).toBe(true);
    expect(evaluateVisibility).toHaveBeenCalledWith('data.total == 1', BOUND);
  });
});

describe('objectui#13029 — the default evaluator reads no binding, so it hides an entry that declares one', () => {
  it('a bound entry is not drawn, and an entry without the key is drawn on first paint', () => {
    renderNav([BOUND, PLAIN]);
    expect(screen.queryByRole('link', { name: 'Onboarding' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Home' })).toBeInTheDocument();
  });

  it('an area holding only a bound entry derives hidden; one with a plain entry derives shown', () => {
    expect(hasVisibleNavigationItems([BOUND])).toBe(false);
    expect(hasVisibleNavigationItems([PLAIN])).toBe(true);
  });
});

describe('objectstack#43556 — `AppSchemaRenderer` judges a bound entry as `NavigationRenderer` does, in all three places', () => {
  const area = (id: string, label: string, navigation: NavigationItem[]) => ({ id, label, navigation });

  function renderShell(schema: Partial<AppSchemaRendererProps['schema']>, props: Partial<AppSchemaRendererProps> = {}) {
    const { container } = render(
      <MemoryRouter initialEntries={[APP]}>
        <AppSchemaRenderer
          schema={{ type: 'app', name: 'crm', title: 'CRM', ...schema }}
          basePath={APP}
          mobileNavMode="bottom_nav"
          {...props}
        >
          <div />
        </AppSchemaRenderer>
      </MemoryRouter>,
    );
    const bar = container.querySelector('[aria-label="Mobile navigation"]');
    const texts = (els: Element[]) => els.map((el) => el.textContent);
    return {
      tabs: texts(Array.from(bar?.querySelectorAll('a') ?? [])),
      sidebar: texts(Array.from(container.querySelectorAll('a')).filter((el) => !bar?.contains(el))),
      areas: texts(Array.from(container.querySelectorAll('button'))).filter((t) => t === 'Sales' || t === 'Setup'),
    };
  }

  const AREAS = {
    areas: [area('a_setup', 'Setup', [BOUND]), area('a_sales', 'Sales', [PLAIN]), area('a_sales2', 'Sales', [PLAIN])],
  };

  it('no evaluator: the bound entry is on neither the sidebar nor the tab bar; the plain entry is on both', () => {
    const { sidebar, tabs } = renderShell({ navigation: [BOUND, PLAIN] });
    expect(sidebar).toEqual(['Home']);
    expect(tabs).toEqual(['Home']);
  });

  it('no evaluator: an area holding only the bound entry is not listed and never the one opened', () => {
    const { areas, sidebar, tabs } = renderShell(AREAS);
    expect(areas).toEqual(['Sales', 'Sales']);
    expect(sidebar).toEqual(['Home']);
    expect(tabs).toEqual(['Home']);
  });

  it('an evaluator is handed the entry beside its `visible`, and its yes draws the entry in all three', () => {
    const evaluateVisibility = vi.fn(() => true);
    const { areas, sidebar, tabs } = renderShell(AREAS, { evaluateVisibility });
    expect(evaluateVisibility).toHaveBeenCalledWith('data.total == 1', BOUND);
    expect(areas).toEqual(['Setup', 'Sales', 'Sales']);
    expect(sidebar).toEqual(['Onboarding']);
    expect(tabs).toEqual(['Onboarding']);
  });

  it('an evaluator\'s no hides the entry in all three', () => {
    const evaluateVisibility = vi.fn((_expr: unknown, entry?: NavigationItem) => entry?.id !== BOUND.id);
    const { areas, sidebar, tabs } = renderShell(AREAS, { evaluateVisibility });
    expect(areas).toEqual(['Sales', 'Sales']);
    expect(sidebar).toEqual(['Home']);
    expect(tabs).toEqual(['Home']);
  });
});
