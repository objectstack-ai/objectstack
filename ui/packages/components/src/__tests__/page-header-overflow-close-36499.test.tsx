/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `page:header` — a `⋯` entry closes the menu when it finished on the click
 * (objectstack#36499). The record page's 「Configure tabs」 changes the page
 * in place; the menu, kept open, stayed over the page it had just changed. An
 * entry still running (it returned a pending promise) keeps the menu open with
 * its row busy until it settles, as before — unless it opens a dialog
 * (objectstack#42907): then the menu closes, which kept open stayed behind it.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react';
import { ComponentRegistry } from '@object-ui/core';
import { ActionProvider, RecordContextProvider } from '@object-ui/react';
import { I18nProvider } from '@object-ui/i18n';
// Registers `page:header` at module scope (object-ui/no-dynamic-import-in-test-hook).
import '../renderers';
// The renderers reach `@object-ui/react-runtime` through a dynamic import in a
// function body; its first load is paid here, at collection, not in a clocked case.
import '@object-ui/react-runtime';

function PageHeader({ schema }: { schema: any }) {
  const Component = ComponentRegistry.get('page:header');
  if (!Component) throw new Error('page:header not registered');
  // eslint-disable-next-line react-hooks/static-components -- ComponentRegistry.get returns a registered component (stable), not one created during render
  return <Component schema={schema} />;
}

function renderHeader(actions: any[], headerSystemActions?: any[]) {
  return render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <ActionProvider>
        <RecordContextProvider
          objectName="mes_work_order"
          recordId="WO-1"
          data={{ id: 'WO-1', name: 'WO-0001' }}
          objectSchema={{ name: 'mes_work_order', label: 'Work Order' }}
          refresh={vi.fn()}
          headerSystemActions={headerSystemActions}
        >
          <PageHeader schema={{ type: 'page:header', title: 'Work Order', actions }} />
        </RecordContextProvider>
      </ActionProvider>
    </I18nProvider>,
  );
}

async function openMore(): Promise<void> {
  const trigger = screen.getByRole('button', { name: 'More actions' });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
  await waitFor(() => expect(screen.getByRole('menu')).toBeTruthy());
}

afterEach(() => {
  cleanup();
});

describe('page:header — a ⋯ entry that finished on the click closes the menu (objectstack#36499)', () => {
  it('an in-place entry runs once and the menu closes', async () => {
    const enter = vi.fn();
    renderHeader([{ name: 'configure', label: 'Configure tabs', locations: ['record_page'], component: 'action:menu', onClick: enter }]);
    await openMore();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Configure tabs' }));
    expect(enter).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });

  it('an entry still running keeps the menu open, its row busy, until it settles', async () => {
    let settle: () => void = () => {};
    const run = vi.fn(() => new Promise<void>((resolve) => { settle = resolve; }));
    renderHeader([{ name: 'recompute', label: 'Recompute', locations: ['record_page'], component: 'action:menu', onClick: run }]);
    await openMore();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Recompute' }));
    expect(run).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('menu')).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Recompute' })).toHaveAttribute('aria-busy', 'true'));
    await act(async () => settle());
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Recompute' })).not.toHaveAttribute('aria-busy'));
  });
});

describe('page:header — a ⋯ entry that opens a dialog closes the menu before it (objectstack#42907)', () => {
  // Each run is still pending when the menu is read: its dialog waits on the
  // person. Kept open, the menu stayed behind that dialog.
  const pending = () => vi.fn(() => new Promise<void>(() => {}));

  it.each([
    ['a flow launch', { type: 'flow', target: 'escalate_case' }],
    ['a modal launch', { type: 'modal', target: 'case_close_form' }],
    ['a confirmation', { confirmText: 'Close this case?' }],
    ['a param dialog', { params: [{ name: 'reason', label: 'Reason', type: 'text' }] }],
    ['a result dialog', { resultDialog: { title: 'Token' } }],
  ])('%s: the entry runs once and the menu closes', async (_kind, extra) => {
    const run = pending();
    renderHeader([{ name: 'escalate', label: 'Escalate', locations: ['record_page'], component: 'action:menu', onClick: run, ...extra }]);
    await openMore();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Escalate' }));
    expect(run).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });

  it('CONTROL: the same pending run with no dialog keeps the menu open, its row busy', async () => {
    const run = pending();
    renderHeader([{ name: 'escalate', label: 'Escalate', locations: ['record_page'], component: 'action:menu', onClick: run }]);
    await openMore();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Escalate' }));
    expect(screen.getByRole('menu')).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Escalate' })).toHaveAttribute('aria-busy', 'true'));
  });
});

describe('page:header — a host entry declaring leadsMenu opens the ⋯, ahead of Refresh (objectstack#36499)', () => {
  const host = (name: string, label: string, extra: Record<string, unknown> = {}) => ({
    name,
    label,
    locations: ['record_page'],
    component: 'action:menu',
    onClick: vi.fn(),
    ...extra,
  });

  it('the host entry is the first item; Refresh and the other entries follow in their bands', async () => {
    renderHeader([], [host('sys_share', 'Share'), host('sys_configure_tabs', 'Configure tabs', { leadsMenu: true }), host('sys_delete', 'Delete')]);
    await openMore();
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Configure tabs', 'Refresh', 'Share', 'Delete']);
  });

  it('an authored action cannot claim the place: it stays in its band, after Refresh', async () => {
    renderHeader([{ name: 'approve', label: 'Approve', locations: ['record_page'], component: 'action:menu', leadsMenu: true }], [host('sys_share', 'Share')]);
    await openMore();
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Refresh', 'Approve', 'Share']);
  });
});
