// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46438 — the console shell holds the actions of its pages while
 * the app is in Design mode, and lets them go when it is left: a page's own
 * runner and the one the shell itself gives a page with none.
 *
 * Real subjects: `ConsoleLayout` with its real design-mode controller, and the
 * real action runner. The chrome is stubbed, as in
 * `ConsoleLayout.stagedPins-36820.test.tsx`.
 */

import '@testing-library/jest-dom/vitest';
// First loads of the source's dynamic imports, paid at collection.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@object-ui/plugin-grid';
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { createI18n, I18nProvider } from '@object-ui/i18n';
import { ActionProvider, useAction } from '@object-ui/react';

vi.mock('../../hooks/useAiSurface', () => ({
  useAiSurfaceEnabled: () => ({ enabled: false, isLoading: false }),
}));
vi.mock('../UnifiedSidebar', () => ({ UnifiedSidebar: () => <nav /> }));
vi.mock('../AppHeader', () => ({ AppHeader: () => null }));
vi.mock('../ConsoleNotificationBanners', () => ({ ConsoleNotificationBanners: () => null }));
vi.mock('../../preview/DraftPreviewBar', () => ({ DraftPreviewBar: () => null }));
vi.mock('../../preview/UnpublishedAppBar', () => ({ UnpublishedAppBar: () => null }));

import { ConsoleLayout } from '../ConsoleLayout';
import { NavigationProvider } from '../../context/NavigationContext';
import { useDesignMode } from '../designMode';

const APP = { name: 'crm', label: 'CRM', active: true, navigation: [] };
const sent = vi.fn(async () => ({ success: true }));
const said = vi.fn();
const went = vi.fn();

function Send() {
  const { execute } = useAction();
  return (
    <>
      <button type="button" onClick={() => { void execute({ name: 'send', type: 'api', target: '/x' }); }}>send</button>
      <button type="button" onClick={() => { void execute({ name: 'open', type: 'url', target: '/docs' }); }}>open</button>
    </>
  );
}
function Mode() {
  const mode = useDesignMode();
  return (
    <>
      <button type="button" onClick={() => mode?.enter()}>enter</button>
      <button type="button" onClick={() => mode?.cancel()}>leave</button>
    </>
  );
}
const Runner = ({ children }: { children: React.ReactNode }) => (
  <ActionProvider onToast={said} onNavigate={went} handlers={{ api: sent }}>{children}</ActionProvider>
);

function mountConsole(page: React.ReactNode) {
  Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true, writable: true });
  render(
    <I18nProvider instance={createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false })} persistLanguage={false}>
      <MemoryRouter initialEntries={['/apps/crm/crm_lead']}>
        <NavigationProvider>
          <Runner>
            <ConsoleLayout activeAppName="crm" activeApp={APP} onAppChange={vi.fn()} objects={[]}>
              <Mode />
              {page}
            </ConsoleLayout>
          </Runner>
        </NavigationProvider>
      </MemoryRouter>
    </I18nProvider>,
  );
}
const press = (name: string) => act(async () => { fireEvent.click(screen.getByText(name)); });

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  Object.defineProperty(window, 'innerWidth', { value: 1024, configurable: true, writable: true });
});

describe.each([
  ['with a runner of its own', <Runner key="r"><Send /></Runner>],
  ['on the shell\'s runner', <Send key="s" />],
])('an action on a page %s (objectstack#46438)', (_name, page) => {
  it('is held in Design mode, an address still opens, and both run once it is left', async () => {
    mountConsole(page);
    await press('send');
    expect(sent).toHaveBeenCalledTimes(1);

    await press('enter');
    await press('send');
    expect(sent).toHaveBeenCalledTimes(1);
    expect(said).toHaveBeenLastCalledWith('This action doesn’t run in Design mode.', { type: 'info' });
    await press('open');
    expect(went.mock.calls[0]?.[0]).toBe('/docs');

    await press('leave');
    await press('send');
    expect(sent).toHaveBeenCalledTimes(2);
  });
});
