/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The five product-page blocks (objectui#12197) — `hero`, `stat`, `usage-bar`,
 * `checklist`, `tile-grid` — each rendered through the real `SchemaRenderer`
 * from a fixture node, once with its props authored and once with them read
 * from the spec's API binding (`dataSource: { provider: 'api', … }`) through
 * the host fetch on `SchemaRendererContext.apiFetch`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { launcherTileColorClasses } from '../../home/launcherTile';
// The basic renderers, for the `element:button` nodes a hero and a checklist
// step carry as their actions.
import '@object-ui/components';
import { ComponentRegistry } from '@object-ui/core';
import { I18nProvider } from '@object-ui/i18n';
import { PreviewModeProvider, SchemaRenderer, SchemaRendererContext } from '@object-ui/react';
import type { ChecklistBlockItem, DeclaredNode } from '@object-ui/types';
import '../productBlocks';
import { avatarStackCounts, firstLetterOf, tileGridColumnClasses, usageBarPercent } from '../productBlocks';

const HOME = {
  success: true,
  data: {
    environments: [{ hostname: 'acme.objectos.app', status: 'active' }],
    members: { count: 3 },
    storage: { usedMb: 256, limitMb: 1024 },
    checklist: { environment: true, firstApp: false, teammate: true },
    apps: [
      { label: 'CRM', href: '/apps/crm', icon: 'briefcase' },
      { label: 'Helpdesk', href: '/apps/helpdesk', caption: 'Support' },
    ],
    noApps: [],
    organization: { name: 'acme corp', logo: '' },
    team: {
      first: [{ name: 'Ada Lovelace' }, { name: 'Alan Turing' }, { name: '张三' }],
      count: 12,
    },
  },
};

const BINDING = { provider: 'api', read: { url: '/api/v1/cloud/home' }, path: 'data' } as const;

function renderBlock(schema: DeclaredNode, apiFetch = vi.fn(async () => new Response(JSON.stringify(HOME), { status: 200 }))) {
  const utils = render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <MemoryRouter>
        <SchemaRendererContext.Provider value={{ dataSource: null, apiFetch }}>
          <SchemaRenderer schema={schema} />
        </SchemaRendererContext.Provider>
      </MemoryRouter>
    </I18nProvider>,
  );
  return { ...utils, apiFetch };
}

afterEach(() => cleanup());

describe('product-page blocks are registered under product-neutral names (objectui#12197)', () => {
  it('registers the five blocks, each with declared inputs and the API binding input', () => {
    for (const type of ['hero', 'stat', 'usage-bar', 'checklist', 'tile-grid', 'avatar-stack']) {
      const config = ComponentRegistry.getConfig(type);
      expect(config, type).toBeTruthy();
      const names = (config?.inputs ?? []).map((input) => input.name);
      expect(names, type).toContain('dataSource');
      expect(names.length, type).toBeGreaterThan(1);
      for (const input of config?.inputs ?? []) expect(input.description, `${type}.${input.name}`).toBeTruthy();
    }
  });
});

describe('hero', () => {
  it('draws its heading, line, status chip, copyable value and actions from `properties`', () => {
    renderBlock({
      type: 'hero',
      properties: {
        title: { en: 'Your workspace', 'zh-CN': '你的工作区' },
        subtitle: 'Production environment',
        meta: 'acme.objectos.app',
        status: 'Active',
        statusTone: 'success',
        primary: { type: 'element:button', properties: { label: 'Open' } },
        secondary: { type: 'element:button', properties: { label: 'Install app', variant: 'secondary' } },
      },
    });
    expect(screen.getByRole('heading', { name: 'Your workspace' })).toBeInTheDocument();
    expect(screen.getByText('Production environment')).toBeInTheDocument();
    expect(screen.getByTestId('hero-status').textContent).toBe('Active');
    expect(screen.getByTestId('hero-meta').textContent).toBe('acme.objectos.app');
    expect(screen.getByRole('button', { name: 'Copy to clipboard' })).toBeInTheDocument();
    const actions = screen.getByTestId('hero-actions');
    expect(within(actions).getByRole('button', { name: 'Open' })).toBeInTheDocument();
    expect(within(actions).getByRole('button', { name: 'Install app' })).toBeInTheDocument();
  });

  it('reads its copyable value from the bound response', async () => {
    renderBlock({
      type: 'hero',
      dataSource: BINDING,
      properties: { title: 'Your workspace', meta: '${data.environments[0].hostname}' },
    });
    expect(await screen.findByTestId('hero-meta')).toHaveTextContent('acme.objectos.app');
  });
});

describe('hero status tone', () => {
  it.each(['neutral', 'info', 'success', 'warning', 'danger'] as const)('draws statusTone %s as the badge tone pair', (tone) => {
    renderBlock({ type: 'hero', properties: { title: 'Your workspace', status: 'Active', statusTone: tone } });
    const chip = screen.getByTestId('hero-status');
    expect(chip.className).toContain(`bg-${tone}-subtle`);
    expect(chip.className).toContain(`text-${tone}-subtle-foreground`);
    expect(chip.className).not.toContain('bg-primary');
  });

  it('draws neutral when statusTone is unset', () => {
    renderBlock({ type: 'hero', properties: { title: 'Your workspace', status: 'Active' } });
    expect(screen.getByTestId('hero-status').className).toContain('bg-neutral-subtle');
  });
});

describe('stat', () => {
  it('draws a number in the viewer\'s locale, its label and hint', () => {
    renderBlock({ type: 'stat', properties: { label: 'Seats', value: 12500, hint: 'this month' } });
    expect(screen.getByText('Seats')).toBeInTheDocument();
    expect(screen.getByTestId('stat-value').textContent).toBe('12,500');
    expect(screen.getByText('this month')).toBeInTheDocument();
  });

  it('reads its value from the bound response', async () => {
    renderBlock({ type: 'stat', dataSource: BINDING, properties: { label: 'Members', value: '${data.members.count}' } });
    expect(await screen.findByTestId('stat-value')).toHaveTextContent('3');
  });
});

describe('stat with a quiet binding keeps its label and hint (objectstack#41762)', () => {
  // Each case reads its own URL: a read that never answers stays in the
  // binding's in-flight table, and a shared URL would hand it to the next case.
  const quiet = (url: string) => ({ provider: 'api', read: { url }, path: 'data', face: 'quiet' }) as const;
  const pending = () => new Promise<Response>(() => {});

  it('draws its label and hint while the read is in flight, and only its value as the dash', () => {
    renderBlock(
      { type: 'stat', dataSource: quiet('/api/v1/cloud/stat-quiet-loading'), properties: { label: 'Seats', value: '${data.members.count}', hint: 'this month' } },
      vi.fn(pending),
    );
    expect(screen.getByTestId('stat-block')).toBeInTheDocument();
    expect(screen.getByText('Seats')).toBeInTheDocument();
    expect(screen.getByText('this month')).toBeInTheDocument();
    const value = screen.getByTestId('stat-value');
    const face = within(value).getByTestId('stat-datasource-quiet');
    expect(face).toHaveAttribute('data-state', 'loading');
    expect(face.querySelector('[aria-hidden="true"]')?.textContent).toBe('\u2014');
    expect(value.textContent).not.toContain('${');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps its label and hint on a failed read; the failure is the dash\'s title and screen-reader text', async () => {
    renderBlock(
      { type: 'stat', dataSource: quiet('/api/v1/cloud/stat-quiet-503'), properties: { label: 'Seats', value: '${data.members.count}', hint: 'this month' } },
      vi.fn(async () => new Response('{}', { status: 503 })),
    );
    const face = await screen.findByTestId('stat-datasource-quiet');
    await waitFor(() => expect(face).toHaveAttribute('data-state', 'error'));
    expect(screen.getByText('Seats')).toBeInTheDocument();
    expect(screen.getByText('this month')).toBeInTheDocument();
    expect(screen.getByTestId('stat-value')).toContainElement(face);
    expect(face.getAttribute('title')).toContain('can’t be reached right now');
    expect(face.querySelector('.sr-only')?.textContent).toContain('can’t be reached right now');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('titles the failure in the page\'s language', async () => {
    render(
      <I18nProvider persistLanguage={false} config={{ defaultLanguage: 'zh-CN', detectBrowserLanguage: false }}>
        <MemoryRouter>
          <SchemaRendererContext.Provider
            value={{ dataSource: null, apiFetch: vi.fn(async () => new Response('{}', { status: 503 })) }}
          >
            <SchemaRenderer
              schema={{ type: 'stat', dataSource: quiet('/api/v1/cloud/stat-quiet-zh-503'), properties: { label: { en: 'Seats', 'zh-CN': '席位' }, value: '${data.members.count}' } }}
            />
          </SchemaRendererContext.Provider>
        </MemoryRouter>
      </I18nProvider>,
    );
    const face = await screen.findByTestId('stat-datasource-quiet');
    await waitFor(() => expect(face).toHaveAttribute('data-state', 'error'));
    expect(screen.getByText('席位')).toBeInTheDocument();
    expect(face.getAttribute('title')).toMatch(/^无法读取此组件的 API 数据源/);
    expect(face.querySelector('.sr-only')?.textContent).toMatch(/^无法读取此组件的 API 数据源/);
  });

  it('draws no hint that reads the binding before the binding answers', () => {
    renderBlock(
      { type: 'stat', dataSource: quiet('/api/v1/cloud/stat-quiet-hint'), properties: { label: 'Seats', value: '${data.members.count}', hint: 'of ${data.storage.limitMb}' } },
      vi.fn(pending),
    );
    expect(screen.getByText('Seats')).toBeInTheDocument();
    expect(screen.getByTestId('stat-block').textContent).not.toContain('${');
  });

  it('draws its bound value once the read answers', async () => {
    renderBlock({ type: 'stat', dataSource: quiet('/api/v1/cloud/stat-quiet-ready'), properties: { label: 'Members', value: '${data.members.count}', hint: 'active' } });
    await waitFor(() => expect(screen.getByTestId('stat-value')).toHaveTextContent('3'));
    expect(screen.queryByTestId('stat-datasource-quiet')).toBeNull();
    expect(screen.getByText('active')).toBeInTheDocument();
  });

  it('CONTROL: the default panel face still draws the loading block in the stat\'s place', () => {
    renderBlock(
      { type: 'stat', dataSource: { provider: 'api', read: { url: '/api/v1/cloud/stat-panel-loading' }, path: 'data' }, properties: { label: 'Seats', value: '${data.members.count}', hint: 'this month' } },
      vi.fn(pending),
    );
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.queryByTestId('stat-block')).toBeNull();
    expect(screen.queryByText('Seats')).toBeNull();
  });

  it('CONTROL: a block that does not declare it still gets the whole-block dash', () => {
    renderBlock(
      { type: 'usage-bar', dataSource: quiet('/api/v1/cloud/usage-bar-quiet-loading'), properties: { label: 'Storage', used: '${data.storage.usedMb}' } },
      vi.fn(pending),
    );
    expect(screen.getByTestId('usage-bar-datasource-quiet')).toBeInTheDocument();
    expect(screen.queryByText('Storage')).toBeNull();
  });
});

describe('usage-bar', () => {
  it('computes the bar from used / limit', () => {
    renderBlock({ type: 'usage-bar', properties: { label: 'Storage', used: 256, limit: 1024, unit: 'MB' } });
    expect(screen.getByTestId('usage-bar-amount').textContent).toBe('256 MB / 1,024 MB');
    expect(screen.getByTestId('usage-bar-progress')).toHaveAttribute('aria-valuenow', '25');
  });

  it('draws no bar for an unlimited (0 or absent) limit', () => {
    renderBlock({ type: 'usage-bar', properties: { label: 'Storage', used: 256, limit: 0, unit: 'MB' } });
    expect(screen.getByTestId('usage-bar-amount').textContent).toBe('256 MB');
    expect(screen.queryByTestId('usage-bar-progress')).toBeNull();
  });

  it('reads used and limit from the bound response', async () => {
    renderBlock({
      type: 'usage-bar',
      dataSource: BINDING,
      properties: { label: 'Storage', used: '${data.storage.usedMb}', limit: '${data.storage.limitMb}', unit: 'MB' },
    });
    expect(await screen.findByTestId('usage-bar-progress')).toHaveAttribute('aria-valuenow', '25');
  });

  it('states its width rule: unlimited, unreported, clamped', () => {
    expect(usageBarPercent(5, undefined)).toBeUndefined();
    expect(usageBarPercent(5, 0)).toBeUndefined();
    expect(usageBarPercent(undefined, 10)).toBe(0);
    expect(usageBarPercent(5, 10)).toBe(50);
    expect(usageBarPercent(50, 10)).toBe(100);
  });
});

describe('checklist', () => {
  const ITEMS: ChecklistBlockItem[] = [
    { label: 'Create an environment', done: true },
    { label: 'Invite a teammate', done: false, action: { type: 'element:button', properties: { label: 'Invite' } } },
  ];

  it('ticks done steps and offers an open step\'s action', () => {
    renderBlock({ type: 'checklist', properties: { items: ITEMS } });
    expect(screen.getByTestId('checklist-item-0')).toHaveAttribute('data-done', 'true');
    expect(screen.getByTestId('checklist-item-1')).toHaveAttribute('data-done', 'false');
    expect(within(screen.getByTestId('checklist-item-1')).getByRole('button', { name: 'Invite' })).toBeInTheDocument();
  });

  it('reads each step\'s `done` from the bound response', async () => {
    renderBlock({
      type: 'checklist',
      dataSource: BINDING,
      properties: {
        items: [
          { label: 'Environment', done: '${data.checklist.environment}' },
          { label: 'First app', done: '${data.checklist.firstApp}' },
        ],
      },
    });
    expect(await screen.findByTestId('checklist-item-0')).toHaveAttribute('data-done', 'true');
    expect(screen.getByTestId('checklist-item-1')).toHaveAttribute('data-done', 'false');
  });

  it('collapsedWhenDone draws nothing once every step is done', () => {
    const { container } = renderBlock({
      type: 'checklist',
      properties: { collapsedWhenDone: true, items: [{ label: 'A', done: true }, { label: 'B', done: true }] },
    });
    expect(screen.queryByTestId('checklist-block')).toBeNull();
    expect(container.textContent).toBe('');
  });

  it('collapsedWhenDone keeps the list while a step is open', () => {
    renderBlock({ type: 'checklist', properties: { collapsedWhenDone: true, items: ITEMS } });
    expect(screen.getByTestId('checklist-block')).toBeInTheDocument();
  });

  it('keeps a finished list without collapsedWhenDone', () => {
    renderBlock({ type: 'checklist', properties: { items: [{ label: 'A', done: true }] } });
    expect(screen.getByTestId('checklist-block')).toBeInTheDocument();
  });
});

describe('tile-grid', () => {
  it('draws the launcher tile for each item, as a link, and the add tile', () => {
    renderBlock({
      type: 'tile-grid',
      properties: {
        items: [{ label: 'CRM', href: '/apps/crm', icon: 'briefcase', caption: 'Sales' }],
        addTile: { label: 'Add app', href: '/marketplace' },
      },
    });
    const tile = screen.getByTestId('tile-grid-tile-0');
    expect(tile.tagName).toBe('A');
    expect(tile).toHaveAttribute('href', '/apps/crm');
    expect(tile.textContent).toContain('CRM');
    expect(tile.textContent).toContain('Sales');
    expect(tile.className).toContain('w-28');
    expect(screen.getByTestId('tile-grid-add')).toHaveAttribute('href', '/marketplace');
  });

  it('draws each tile\'s icon on a solid palette colour keyed by its href, never a gradient (objectstack#36157)', () => {
    renderBlock({ type: 'tile-grid', properties: { items: [{ label: 'CRM', href: '/apps/crm', icon: 'briefcase' }] } });
    const square = screen.getByTestId('tile-grid-tile-0').firstElementChild!;
    expect(square.className).toContain(launcherTileColorClasses('/apps/crm'));
    expect(square.className).toContain('text-white');
    expect(square.className).not.toMatch(/gradient|from-|to-/);
  });

  it('reads its tiles from the bound response', async () => {
    renderBlock({ type: 'tile-grid', dataSource: BINDING, properties: { items: '${data.apps}' } });
    await waitFor(() => expect(screen.getByTestId('tile-grid-tile-1')).toHaveAttribute('href', '/apps/helpdesk'));
    expect(screen.getByTestId('tile-grid-tile-0').textContent).toContain('CRM');
  });
});

describe('tile-grid columns, letter fallback and empty slot', () => {
  const APPS = [
    { label: 'CRM', href: '/apps/crm', icon: 'briefcase' },
    { label: 'helpdesk', href: '/apps/helpdesk' },
    { label: 'Projects', href: '/apps/projects' },
    { label: 'Inventory', href: '/apps/inventory' },
    { label: 'Payroll', href: '/apps/payroll' },
  ];

  it('draws N tiles for a bound list of N items', async () => {
    renderBlock({ type: 'tile-grid', dataSource: BINDING, properties: { items: '${data.apps}', columns: { xs: 3, md: 4 } } });
    await waitFor(() => expect(screen.getByTestId('tile-grid-tile-1')).toBeInTheDocument());
    expect(screen.getByTestId('tile-grid-block').querySelectorAll('[data-testid^="tile-grid-tile-"]')).toHaveLength(2);
  });

  it('lays the tiles out in the authored columns, each tile filling its cell', () => {
    renderBlock({ type: 'tile-grid', properties: { items: APPS, columns: { xs: 3, md: 4 }, addTile: { label: 'Add', href: '/marketplace' } } });
    const grid = screen.getByTestId('tile-grid-block');
    expect(grid.className.split(' ')).toEqual(expect.arrayContaining(['grid', 'grid-cols-3', 'md:grid-cols-4']));
    expect(grid.className).not.toContain('flex-wrap');
    for (const tile of [screen.getByTestId('tile-grid-tile-0'), screen.getByTestId('tile-grid-add')]) {
      expect(tile.className).toContain('w-full');
      expect(tile.className).not.toContain('w-28');
    }
  });

  it('keeps the wrapping strip of 112 px tiles when columns is omitted', () => {
    renderBlock({ type: 'tile-grid', properties: { items: APPS } });
    expect(screen.getByTestId('tile-grid-block').className).toContain('flex-wrap');
    expect(screen.getByTestId('tile-grid-tile-0').className).toContain('w-28');
  });

  it('maps every accepted count at every breakpoint to a column class, and one column below a first breakpoint with no xs', () => {
    for (const n of [1, 2, 3, 4, 5, 6]) {
      expect(tileGridColumnClasses(n)).toBe(`grid grid-cols-${n}`);
      for (const bp of ['sm', 'md', 'lg', 'xl', '2xl']) {
        expect(tileGridColumnClasses({ [bp]: n })).toBe(`grid grid-cols-1 ${bp}:grid-cols-${n}`);
      }
    }
    expect(tileGridColumnClasses(undefined)).toBeUndefined();
    expect(tileGridColumnClasses({})).toBeUndefined();
  });

  it('draws the first letter of a tile with no icon when fallback is letter, and the icon when it has one', () => {
    renderBlock({ type: 'tile-grid', properties: { items: APPS.slice(0, 2), fallback: 'letter' } });
    expect(screen.queryByTestId('tile-grid-letter-0')).toBeNull();
    expect(screen.getByTestId('tile-grid-tile-0').querySelector('svg')).not.toBeNull();
    expect(screen.getByTestId('tile-grid-letter-1').textContent).toBe('H');
  });

  it('draws the generic icon for a tile with no icon by default', () => {
    renderBlock({ type: 'tile-grid', properties: { items: APPS.slice(1, 2) } });
    expect(screen.queryByTestId('tile-grid-letter-0')).toBeNull();
    expect(screen.getByTestId('tile-grid-tile-0').querySelector('svg')).not.toBeNull();
  });

  it('draws the empty slot, and no add tile, for a bound list of 0 items', async () => {
    renderBlock({
      type: 'tile-grid',
      dataSource: BINDING,
      properties: {
        items: '${data.noApps}',
        addTile: { label: 'Add', href: '/marketplace' },
        empty: { type: 'element:button', properties: { label: 'Install your first app' } },
      },
    });
    const empty = await screen.findByTestId('tile-grid-empty');
    expect(empty.textContent).toContain('Install your first app');
    expect(screen.queryByTestId('tile-grid-add')).toBeNull();
    expect(screen.queryByTestId('tile-grid-block')).toBeNull();
  });

  it('draws a plain-string empty slot as one line', () => {
    renderBlock({ type: 'tile-grid', properties: { items: [], empty: 'No apps yet' } });
    expect(screen.getByTestId('tile-grid-empty').textContent).toBe('No apps yet');
  });

  it('draws the add tile alone for an empty list with no empty slot', () => {
    renderBlock({ type: 'tile-grid', properties: { items: [], addTile: { label: 'Add', href: '/marketplace' } } });
    expect(screen.getByTestId('tile-grid-add')).toBeInTheDocument();
    expect(screen.queryByTestId('tile-grid-empty')).toBeNull();
  });

  it('draws the binding\'s error face, never the empty slot, when items resolves to something other than a list', async () => {
    renderBlock({ type: 'tile-grid', dataSource: BINDING, properties: { items: '${data.members}', empty: 'No apps yet' } });
    const panel = await screen.findByTestId('tile-grid-datasource-error');
    expect(panel.getAttribute('role')).toBe('alert');
    expect(screen.queryByTestId('tile-grid-empty')).toBeNull();
  });
});

describe('avatar-stack', () => {
  it('draws up to maxVisible avatars as initials, then the rest as +N of the bound total', async () => {
    renderBlock({
      type: 'avatar-stack',
      dataSource: BINDING,
      properties: { items: '${data.team.first}', total: '${data.team.count}', maxVisible: 2, label: { en: 'Members' } },
    });
    const stack = await screen.findByTestId('avatar-stack-block');
    expect(stack.getAttribute('role')).toBe('group');
    expect(stack.getAttribute('aria-label')).toBe('Members');
    expect(screen.getByTestId('avatar-stack-avatar-0').textContent).toBe('AL');
    expect(screen.getByTestId('avatar-stack-avatar-0').getAttribute('title')).toBe('Ada Lovelace');
    expect(screen.getByTestId('avatar-stack-avatar-1').textContent).toBe('AT');
    expect(screen.queryByTestId('avatar-stack-avatar-2')).toBeNull();
    expect(screen.getByTestId('avatar-stack-more').textContent).toBe('+10');
  });

  it('counts the list itself when total is omitted, and draws no count when all fit', () => {
    renderBlock({ type: 'avatar-stack', properties: { items: [{ name: 'Ada Lovelace' }, { name: '张三' }] } });
    expect(screen.getByTestId('avatar-stack-avatar-1').textContent).toBe('张三');
    expect(screen.queryByTestId('avatar-stack-more')).toBeNull();
  });

  it('evaluates holes inside literal avatars against the bound data', async () => {
    renderBlock({ type: 'avatar-stack', dataSource: BINDING, properties: { items: [{ name: '${data.organization.name}' }] } });
    await waitFor(() => expect(screen.getByTestId('avatar-stack-avatar-0').textContent).toBe('AC'));
  });

  it('keys each avatar\'s colour by its name, as the launcher tiles do', () => {
    renderBlock({ type: 'avatar-stack', properties: { items: [{ name: 'Ada Lovelace' }] } });
    const fallback = screen.getByTestId('avatar-stack-avatar-0').firstElementChild!;
    expect(fallback.className).toContain(launcherTileColorClasses('Ada Lovelace'));
  });

  it('draws the binding\'s error face when items resolves to something other than a list', async () => {
    renderBlock({ type: 'avatar-stack', dataSource: BINDING, properties: { items: '${data.team.count}' } });
    await screen.findByTestId('avatar-stack-datasource-error');
    expect(screen.queryByTestId('avatar-stack-block')).toBeNull();
  });

  it('computes the drawn avatars and the count', () => {
    expect(avatarStackCounts(3, undefined, undefined)).toEqual({ shown: 3, more: 0 });
    expect(avatarStackCounts(8, undefined, undefined)).toEqual({ shown: 5, more: 3 });
    expect(avatarStackCounts(3, 2, 12)).toEqual({ shown: 2, more: 10 });
    expect(avatarStackCounts(3, 5, 1)).toEqual({ shown: 3, more: 0 });
    expect(avatarStackCounts(0, 5, 4)).toEqual({ shown: 0, more: 4 });
  });
});

describe('hero avatar', () => {
  it('draws the first letter of the bound name before the heading', async () => {
    renderBlock({
      type: 'hero',
      dataSource: BINDING,
      properties: { title: '${data.organization.name}', avatar: { name: '${data.organization.name}', src: '${data.organization.logo}' } },
    });
    await waitFor(() => expect(screen.getByTestId('hero-avatar').textContent).toBe('A'));
    expect(screen.getByTestId('hero-avatar').firstElementChild!.className).toContain(launcherTileColorClasses('acme corp'));
  });

  it('is a circle by default, and a rounded square, letters included, when the shape is square', () => {
    const corners = (avatar: Record<string, unknown>) => {
      const { unmount } = renderBlock({ type: 'hero', properties: { title: 'Acme', avatar: { name: 'Acme', ...avatar } } });
      const root = screen.getByTestId('hero-avatar');
      const drawn = [root, root.firstElementChild!].map((el) => el.className.split(' ').filter((c) => c.startsWith('rounded')));
      unmount();
      return drawn;
    };
    expect(corners({})).toEqual([['rounded-full'], ['rounded-full']]);
    expect(corners({ shape: 'circle' })).toEqual([['rounded-full'], ['rounded-full']]);
    expect(corners({ shape: 'square' })).toEqual([['rounded-md'], ['rounded-md']]);
  });

  it('draws no avatar when none is authored', () => {
    renderBlock({ type: 'hero', properties: { title: 'Acme' } });
    expect(screen.queryByTestId('hero-avatar')).toBeNull();
  });

  it('takes the first letter or digit of a name, upper-cased, and ? when there is none', () => {
    expect(firstLetterOf('acme')).toBe('A');
    expect(firstLetterOf('  (beta) labs')).toBe('B');
    expect(firstLetterOf('42 Ltd')).toBe('4');
    expect(firstLetterOf('张三科技')).toBe('张');
    expect(firstLetterOf('—')).toBe('?');
  });
});

describe('a list block whose bound value is not a list (objectstack#45445)', () => {
  const CASES = [
    {
      type: 'tile-grid',
      properties: { items: '${data.members}' },
      line: 'tile-grid: items resolved to an object, not a list of tiles.',
    },
    {
      type: 'row-table',
      properties: { rows: '${data.members}', columns: [{ path: 'name', label: 'Name' }] },
      line: 'row-table: rows resolved to an object, not a list of rows.',
    },
    {
      type: 'avatar-stack',
      properties: { items: '${data.team.count}' },
      line: 'avatar-stack: items resolved to a number, not a list of avatars.',
    },
  ];

  async function drawPanel({ type, properties, line }: (typeof CASES)[number], designing: boolean) {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const apiFetch = vi.fn(async () => new Response(JSON.stringify(HOME), { status: 200 }));
    render(
      <I18nProvider config={{ defaultLanguage: 'zh-CN', detectBrowserLanguage: false }}>
        <MemoryRouter>
          <SchemaRendererContext.Provider value={{ dataSource: null, apiFetch }}>
            <PreviewModeProvider value={designing}>
              <SchemaRenderer schema={{ type, dataSource: BINDING, properties } as unknown as DeclaredNode} />
            </PreviewModeProvider>
          </SchemaRendererContext.Provider>
        </MemoryRouter>
      </I18nProvider>,
    );
    const panel = await screen.findByTestId(`${type}-datasource-error`);
    const said = () => warn.mock.calls.map((call) => String(call[0]));
    // The block writes its line in an effect, which can run after the panel is on the page.
    await waitFor(() => expect(said()).toContainEqual(expect.stringContaining(line)));
    const warned = said();
    warn.mockRestore();
    return { text: panel.textContent, warned };
  }

  it.each(CASES)('$type tells the person in the page\'s language, and the console carries the line', async (block) => {
    const { text, warned } = await drawPanel(block, false);
    expect(text).toBe('无法读取此组件的 API 数据源');
    expect(warned.filter((said) => said.includes(block.line))).toHaveLength(1);
  });

  it.each(CASES)('$type draws the line after the sentence on a design surface', async (block) => {
    const { text } = await drawPanel(block, true);
    expect(text).toBe(`无法读取此组件的 API 数据源${block.line}`);
  });
});
