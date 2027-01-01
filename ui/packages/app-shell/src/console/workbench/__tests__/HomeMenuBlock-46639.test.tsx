// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The phone home's menu block (objectstack#46639): the entries the desktop
 * home's menu serves, in their order and through the same gates, without the
 * three the bottom bar has; 「More」 past eight; nothing at all when none is
 * left.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? key),
    language: 'en',
  }),
}));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1' }, activeOrganization: null }),
}));
let unreadable: string[] = [];
vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/permissions')>()),
  usePermissions: () => ({ can: (object: string) => !unreadable.includes(object), hasCapabilities: () => true }),
}));
let apps: unknown[] = [];
vi.mock('../../../providers/MetadataProvider', () => ({ useMetadata: () => ({ apps, objects: [] }) }));
vi.mock('../../../providers/ExpressionProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useExpressionContext: () => ({ evaluator: null }),
  evaluateNavigationVisibility: (expr: unknown) => expr !== false && expr !== 'false',
  useHasExpressionScope: () => true,
}));
const runAction = vi.fn();
vi.mock('../../../hooks/useNavActionDispatch', () => ({ useNavActionDispatch: () => runAction }));
let hidden = false;
let pending = false;
vi.mock('../../../hooks/useLauncherApps', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useServedApps: (list: unknown[]) => (hidden ? [] : list),
  useLauncherApps: (list: unknown[]) => ({ apps: list, pending }),
}));

// The block's reach loads these on first use; pay that at collection.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { HOME_MENU_CELLS, HomeMenuBlock } from '../HomeMenuBlock';

const HOME = { id: 'nav_workbench_home', type: 'component', label: 'Home', componentRef: 'workbench:home' };
const APPROVALS = { id: 'nav_workbench_approvals', type: 'component', label: 'Approvals', componentRef: 'approvals:inbox' };
const TASKS = { id: 'nav_workbench_tasks', type: 'object', label: 'Tasks', objectName: 'sys_task' };
const PEOPLE = { id: 'nav_workbench_people', type: 'component', label: 'People', componentRef: 'workbench:people' };
const link = (n: number) => ({ id: `link_${n}`, type: 'url', label: `Link ${n}`, url: `https://example.com/${n}` });

const draw = (navigation: unknown[], more: Record<string, unknown> = {}) => {
  apps = [{ name: 'workbench', _packageId: 'com.objectstack.workbench', active: true, navigation, ...more }];
  return render(
    <MemoryRouter>
      <HomeMenuBlock />
    </MemoryRouter>,
  );
};
const names = (root: HTMLElement = screen.getByTestId('home-menu-block')) =>
  within(root).getAllByRole('listitem').map((item) => item.textContent);

beforeEach(() => {
  unreadable = [];
  hidden = false;
  pending = false;
  runAction.mockReset();
});
afterEach(cleanup);

describe('the phone home menu block', () => {
  it('draws the served entries in order, without Home and Approvals, each on its own address', () => {
    draw([HOME, APPROVALS, PEOPLE, TASKS]);
    expect(names()).toEqual(['People', 'Tasks']);
    expect(screen.getByRole('link', { name: 'Tasks' })).toHaveAttribute(
      'href',
      expect.stringMatching(/^\/apps\/com\.objectstack\.workbench\/sys_task/),
    );
    expect(screen.getByRole('link', { name: 'People' })).toHaveAttribute(
      'href',
      '/apps/com.objectstack.workbench/component/workbench/people',
    );
  });

  it('a group gives its entries in its place, an area its own', () => {
    draw([{ id: 'grp', type: 'group', label: 'Company', children: [link(1), link(2)] }, TASKS]);
    expect(names()).toEqual(['Link 1', 'Link 2', 'Tasks']);
    cleanup();
    draw([], { areas: [{ id: 'a', label: 'A', navigation: [HOME, TASKS] }, { id: 'b', label: 'B', navigation: [link(3)] }] });
    expect(names()).toEqual(['Tasks', 'Link 3']);
  });

  it('leaves out what this person is not shown: a gated entry, an object they may not read', () => {
    unreadable = ['sys_task'];
    draw([TASKS, { ...PEOPLE, visible: false }, link(1)]);
    expect(names()).toEqual(['Link 1']);
  });

  it('draws nothing when no entry is left, and for whom a permission set hides the workbench', () => {
    expect(draw([HOME, APPROVALS]).container).toBeEmptyDOMElement();
    cleanup();
    hidden = true;
    expect(draw([HOME, TASKS]).container).toBeEmptyDOMElement();
  });

  it('draws nothing until it is known whether a permission set hides the workbench', () => {
    pending = true;
    expect(draw([HOME, TASKS]).container).toBeEmptyDOMElement();
  });

  it('eight entries fill the block; past eight the last place is More, which lists them all', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => link(i + 1));
    draw(many(HOME_MENU_CELLS));
    expect(names()).toHaveLength(HOME_MENU_CELLS);
    expect(screen.queryByTestId('home-menu-more')).not.toBeInTheDocument();
    cleanup();

    draw(many(HOME_MENU_CELLS + 1));
    expect(names()).toEqual([...many(HOME_MENU_CELLS - 1).map((entry) => entry.label), 'More']);
    fireEvent.click(screen.getByTestId('home-menu-more'));
    const sheet = screen.getByTestId('home-menu-sheet');
    expect(names(sheet)).toEqual(many(HOME_MENU_CELLS + 1).map((entry) => entry.label));
    fireEvent.click(within(sheet).getByRole('link', { name: 'Link 9' }));
    expect(screen.queryByTestId('home-menu-sheet')).not.toBeInTheDocument();
  });

  it('an entry to another site opens a new tab, an action entry runs its action', () => {
    const action = { id: 'act', type: 'action', label: 'New request', actionDef: { actionName: 'request' } };
    draw([{ ...link(1), target: '_blank' }, action]);
    expect(screen.getByRole('link', { name: 'Link 1' })).toHaveAttribute('target', '_blank');
    fireEvent.click(screen.getByRole('button', { name: 'New request' }));
    expect(runAction).toHaveBeenCalledWith(expect.objectContaining({ id: 'act' }));
  });
});

describe('an entry that names a value which does not exist (objectstack#47788)', () => {
  it('is a greyed tile that opens nothing, with the reason under the grid', async () => {
    draw([{ ...TASKS, id: 'nav_today', label: 'Due today', filters: { due_date: '{today}' } }, TASKS]);
    const tile = screen.getByRole('button', { name: 'Due today' });
    expect(tile).toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByRole('link', { name: 'Due today' })).toBeNull();
    await waitFor(() => expect(screen.getByText(/This menu item can't be opened/)).toBeVisible());
    expect(tile).toHaveAccessibleDescription(/Due today This menu item can't be opened/);
    expect(screen.getByRole('link', { name: 'Tasks' })).toBeInTheDocument();
  });
});
