// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47584 — the help menu as a row of the phone's app menu
 * (`trigger="row"`): the same entries as the 「?」 button's menu, without the
 * keyboard shortcuts, and the app's docs only for an app that ships some.
 * Where the sidebar places the row: `UnifiedSidebar.phoneAppHome-35881`.
 */

import '@testing-library/jest-dom/vitest';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import { SidebarProvider } from '@object-ui/components';

const getItems = vi.hoisted(() => vi.fn());
const adapter = vi.hoisted(() => ({ getClient: () => ({ meta: { getItems } }) }));
vi.mock('../../providers/AdapterProvider.js', () => ({ useAdapter: () => adapter }));

import { HelpMenu } from '../HelpMenu';

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

async function openMenu(trigger: 'icon' | 'row'): Promise<HTMLElement> {
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <MemoryRouter initialEntries={['/apps/com.acme.sales']}>
        <SidebarProvider>
          <HelpMenu inApp appPackageId="com.acme.sales" trigger={trigger} triggerTestId="help" />
          <Where />
        </SidebarProvider>
      </MemoryRouter>
    </I18nProvider>,
  );
  fireEvent.keyDown(screen.getByTestId('help'), { key: 'Enter' });
  const menu = await screen.findByRole('menu');
  await waitFor(() => expect(getItems).toHaveBeenCalledWith('doc'));
  return menu;
}

const names = (menu: HTMLElement) => within(menu).getAllByRole('menuitem').map((item) => item.textContent);

beforeEach(() => {
  getItems.mockReset();
  getItems.mockResolvedValue({
    type: 'doc',
    items: [
      { name: 'sales_index', _packageId: 'com.acme.sales' },
      { name: 'sales_quotes', _packageId: 'com.acme.sales' },
      { name: 'hr_index', _packageId: 'com.acme.hr' },
    ],
  });
});

describe('the help menu as a row of the phone\'s app menu (objectstack#47584)', () => {
  it('names itself in words and offers the button\'s entries, less the keyboard shortcuts', async () => {
    const menu = await openMenu('row');
    expect(screen.getByTestId('help')).toHaveTextContent('Help & Documentation');
    await within(menu).findByText("This app's docs");
    expect(names(menu)).toEqual(["This app's docs", 'All documentation', 'Online documentation', 'About']);
  });

  it('「This app\'s docs」 opens the docs of the app', async () => {
    const menu = await openMenu('row');
    fireEvent.click(await within(menu).findByText("This app's docs"));
    expect(screen.getByTestId('where')).toHaveTextContent('/apps/com.acme.sales/docs');
  });

  it('an app that ships no docs is offered none of its own', async () => {
    getItems.mockResolvedValue({ type: 'doc', items: [{ name: 'hr_index', _packageId: 'com.acme.hr' }] });
    const menu = await openMenu('row');
    await getItems.mock.results[0].value;
    await waitFor(() => expect(names(menu)).toEqual(['All documentation', 'Online documentation', 'About']));
  });

  it('CONTROL — the 「?」 button is an icon and keeps the keyboard shortcuts', async () => {
    const menu = await openMenu('icon');
    expect(screen.getByTestId('help')).toHaveAccessibleName('Help & Documentation');
    expect(screen.getByTestId('help')).toHaveTextContent('');
    await within(menu).findByText("This app's docs");
    expect(names(menu)).toEqual([
      "This app's docs",
      'All documentation',
      'Keyboard shortcuts',
      'Online documentation',
      'About',
    ]);
  });
});
