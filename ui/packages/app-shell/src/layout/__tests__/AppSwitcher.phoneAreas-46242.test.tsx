// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46242 — a phone's app pill reads "App / Area" and its sheet
 * lists the areas under each app, the open app's in place and another app's
 * from its arrow. The sidebar's areas come through `OpenAppAreasContext`.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { useEffect } from 'react';

vi.mock('@object-ui/i18n', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@object-ui/i18n');
  return {
    ...actual,
    useObjectTranslation: () => ({
      t: (key: string, o?: { defaultValue?: string; app?: string }) => (o?.defaultValue ?? key).replace('{{app}}', o?.app ?? ''),
      language: 'en',
    }),
    useObjectLabel: () => ({ appLabel: ({ name, label }: { name: string; label?: string }) => label ?? name }),
  };
});

let apps: Array<Record<string, unknown>> = [];
vi.mock('../../providers/MetadataProvider', () => ({ useMetadata: () => ({ apps, loading: false }) }));

vi.mock('../../hooks/usePhoneViewport', () => ({ usePhoneViewport: () => true }));

// The switcher's module graph loads these on first use; pay that during
// collection, not inside a case.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { AppSwitcher } from '../AppSwitcher';
import { OpenAppAreasProvider, usePublishOpenAppAreas } from '../OpenAppAreasContext';
import { rememberArea } from '../areaPages';
import type { OpenAppAreas } from '../appAreas';
import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../../runtime-config';

const area = (id: string, label: string, objectName: string) => ({
  id,
  label,
  navigation: [{ id: `nav_${id}`, type: 'object' as const, label: objectName, objectName }],
});
const ERP = { name: 'erp', label: 'Northwind', active: true, areas: [area('sales', 'Sales', 'order'), area('stock', 'Stock', 'movement')] };
const SERVICE = { name: 'service', label: 'Customers', active: true, areas: [area('leads', 'Leads', 'lead'), area('tickets', 'Tickets', 'ticket')] };

const OPEN: OpenAppAreas = {
  app: ERP,
  appKey: 'erp',
  basePath: '/apps/erp',
  areas: ERP.areas,
  gates: { can: () => true, evaluateVisibility: () => true, hasActionHandler: true },
  activeAreaId: 'sales',
  showArea: () => {},
};
function Publish() {
  usePublishOpenAppAreas(OPEN);
  return null;
}
const page = { path: '' };
function PathProbe() {
  const { pathname } = useLocation();
  useEffect(() => {
    page.path = pathname;
  });
  return null;
}
const onAppChange = vi.fn();
const draw = () =>
  render(
    <MemoryRouter initialEntries={['/apps/erp']}>
      <OpenAppAreasProvider>
        <Publish />
        <PathProbe />
        <AppSwitcher showNameOnPhone activeAppName="erp" onAppChange={onAppChange} />
      </OpenAppAreasProvider>
    </MemoryRouter>,
  );
const pill = () => screen.getByTestId('app-switcher-trigger');
const sheet = () => screen.getByTestId('app-switcher-sheet');
const inSheet = (name: string) => within(sheet()).getByRole('button', { name });

beforeEach(() => {
  apps = [ERP, SERVICE];
  localStorage.clear();
  onAppChange.mockReset();
});
afterEach(() => {
  cleanup();
  resetRuntimeConfigForTesting();
  vi.unstubAllGlobals();
});

describe("a phone's app switcher over apps with areas (objectstack#46242)", () => {
  it('names the area, lists the open app areas, and closes on a pick', async () => {
    draw();
    expect(pill()).toHaveTextContent('Northwind/Sales');
    fireEvent.click(pill());
    expect(inSheet('Sales')).toHaveAttribute('aria-current', 'true');
    expect(within(sheet()).queryByRole('button', { name: 'Tickets' })).not.toBeInTheDocument();
    await act(async () => void fireEvent.click(inSheet('Stock')));
    expect(page.path).toBe('/apps/erp/movement');
    expect(screen.queryByTestId('app-switcher-sheet')).not.toBeInTheDocument();
  });

  it("opens another app's areas from its arrow, and the area last used from its row", async () => {
    draw();
    fireEvent.click(pill());
    expect(inSheet('Areas of Customers')).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(inSheet('Areas of Customers'));
    expect(inSheet('Areas of Customers')).toHaveAttribute('aria-expanded', 'true');
    expect(inSheet('Tickets')).toBeInTheDocument();
    rememberArea({ userId: null, orgId: null }, 'service', 'tickets', null);
    await act(async () => void fireEvent.click(inSheet('Customers')));
    expect(page.path).toBe('/apps/service/ticket');
    expect(onAppChange).not.toHaveBeenCalled();
  });

  it('keeps the switcher for the only app when it has areas, though the host hides it', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ hideSingleAppSwitcher: true }) })));
    await initRuntimeConfig();
    apps = [ERP];
    draw();
    expect(screen.queryByTestId('app-switcher-single-app')).not.toBeInTheDocument();
    fireEvent.click(pill());
    expect(inSheet('Stock')).toBeInTheDocument();
  });
});
