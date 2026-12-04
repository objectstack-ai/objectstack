// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#36820 — the console shell hands the design mode's staged header
 * arrangement to every grid on its pages.
 *
 * `ConsoleLayout` mounts `DesignModeStagedPinsBridge` once, inside the mode's
 * provider and around the page, so a grid anywhere under the route slot reads
 * the arrangement staged for its object (`useStagedActionLayout`) and its row
 * menus preview it. Pinned here through the real layout: a page that stages an
 * arrangement under the mode reads it back through the grid's hook, for its
 * object only; Cancel drops it; and outside the mode nothing is staged.
 *
 * ## Real subjects
 *
 * `ConsoleLayout` with its real design-mode controller, bridge and
 * `@object-ui/plugin-grid/core` provider. The chrome is stubbed, as in
 * `ConsoleLayout.skipToContent-13130.test.tsx`.
 */

import '@testing-library/jest-dom/vitest';
// The layout reaches `import('@objectstack/lint')` (the draft bar's publish
// preflight); pay its first load at collection, never inside a clocked case.
import '@objectstack/lint';
// The layout's chat dock reaches `import('@object-ui/plugin-grid')`; same reason.
import '@object-ui/plugin-grid';
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { createI18n, I18nProvider } from '@object-ui/i18n';
import { useStagedActionLayout } from '@object-ui/plugin-grid/core';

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
import { useDesignMode, useDesignModeChange } from '../designMode';
import { objectChangeKey, type ObjectChange } from '../designModeObjectChange';

const APP = { name: 'crm', label: 'CRM', active: true, navigation: [] };
const STAGED = { record: { pinned: ['mark_won'], more: ['convert'] } };

/** A page under the route slot: it stages through the mode, and reads what a grid of two objects reads. */
function Page() {
  const mode = useDesignMode();
  const lead = useDesignModeChange<ObjectChange>(objectChangeKey('crm_lead'));
  const leadReads = useStagedActionLayout('crm_lead');
  const accountReads = useStagedActionLayout('crm_account');
  return (
    <div>
      <button type="button" onClick={() => mode?.enter()}>enter</button>
      <button type="button" onClick={() => lead.stage({ objectName: 'crm_lead', packageId: 'p', pins: { pins: STAGED, served: {} } }, async () => {})}>stage</button>
      <button type="button" onClick={() => mode?.cancel()}>cancel</button>
      <output data-testid="lead">{leadReads === undefined ? 'none' : JSON.stringify(leadReads)}</output>
      <output data-testid="account">{accountReads === undefined ? 'none' : JSON.stringify(accountReads)}</output>
    </div>
  );
}

function mountConsole() {
  Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true, writable: true });
  return render(
    <I18nProvider instance={createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false })} persistLanguage={false}>
      <MemoryRouter initialEntries={['/apps/crm/crm_lead']}>
        <NavigationProvider>
          <ConsoleLayout activeAppName="crm" activeApp={APP} onAppChange={vi.fn()} objects={[]}>
            <Page />
          </ConsoleLayout>
        </NavigationProvider>
      </MemoryRouter>
    </I18nProvider>,
  );
}

const reads = (id: 'lead' | 'account') => screen.getByTestId(id).textContent;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

afterEach(() => {
  cleanup();
  Object.defineProperty(window, 'innerWidth', { value: 1024, configurable: true, writable: true });
});

describe('the console shell hands a staged header arrangement to its grids (objectstack#36820)', () => {
  it('an arrangement staged under the mode reaches the grid hook on the page, for its object only', async () => {
    mountConsole();
    expect(reads('lead')).toBe('none');
    fireEvent.click(screen.getByText('enter'));
    fireEvent.click(screen.getByText('stage'));
    await flush();
    expect(JSON.parse(reads('lead') ?? '')).toEqual(STAGED);
    expect(reads('account')).toBe('none');
  });

  it('Cancel drops it: the grid hook reads none again', async () => {
    mountConsole();
    fireEvent.click(screen.getByText('enter'));
    fireEvent.click(screen.getByText('stage'));
    await flush();
    expect(reads('lead')).not.toBe('none');
    fireEvent.click(screen.getByText('cancel'));
    await flush();
    expect(reads('lead')).toBe('none');
  });

  it('control: outside the mode a stage writes nothing, and the grid hook reads none', async () => {
    mountConsole();
    fireEvent.click(screen.getByText('stage'));
    await flush();
    expect(reads('lead')).toBe('none');
  });
});
