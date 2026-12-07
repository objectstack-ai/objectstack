// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39472 — an app of a read-only package, opened on the generic item
 * page under Studio's area, reads 可定制 Customizable in its header while the
 * page saves nothing. The app's menu and layout are customized in the
 * console's design mode, so the page says so and links there: the app's
 * address, with the Studio page as the way back (`?studio=`), and the arrival
 * that enters the mode on landing (`designModeSelectArrival`).
 *
 * CONTROLs: a translation on the same package keeps the read-only package
 * banner; a walled customization door, or an app the console does not serve,
 * gets no link and keeps that banner.
 */

import '@testing-library/jest-dom/vitest';
// The source under test reaches a dynamic import of this module: its first load is paid here, at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/lint';
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { MetadataAreaHostContext, type MetadataAreaHost } from './metadataAreaHost';

const APP = { name: 'crm_enterprise', label: 'CRM Enterprise', navigation: [] };
const TRANSLATION = { name: 'ui_en', locale: 'en', messages: { hello: 'Hello' } };

const client = {
  list: vi.fn(async () => []),
  listDrafts: vi.fn(async () => []),
  get: vi.fn(async () => null),
  getDraft: vi.fn(async () => null),
  references: vi.fn(async () => []),
  history: vi.fn(async () => ({ events: [] })),
  layered: vi.fn(async (type: string) =>
    type === 'app'
      ? {
          code: { ...APP, _packageId: 'com.vendor.crm', _provenance: 'package' },
          overlay: null,
          overlayScope: null,
          effective: APP,
          provenance: 'package',
          packageId: 'com.vendor.crm',
          lock: 'no-overlay',
          editable: false,
          deletable: false,
        }
      : {
          code: { ...TRANSLATION, _packageId: 'com.vendor.crm', _provenance: 'package' },
          overlay: null,
          overlayScope: null,
          effective: TRANSLATION,
          provenance: 'package',
          packageId: 'com.vendor.crm',
          editable: true,
          deletable: true,
        },
  ),
  save: vi.fn(async () => ({})),
};

const served = vi.hoisted(() => ({ apps: [] as Array<Record<string, unknown>>, walled: false }));

vi.mock('./useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => client,
  useMetadataTypes: () => ({
    loading: false,
    error: null,
    entries: [
      { type: 'app', label: 'App', domain: 'ui', allowEnvironmentOverlay: false, allowRuntimeCreate: true },
      { type: 'translation', label: 'Translation', domain: 'ui', allowEnvironmentOverlay: true, allowRuntimeCreate: true },
    ],
  }),
}));
vi.mock('./i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => 'en-US',
}));
vi.mock('../../hooks/useCanAuthorMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCanAuthorMetadata: () => true,
  useCanReadAuthoringTrail: () => true,
}));
vi.mock('../studio-design/CustomizationMark', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePackageCustomizations: () => ({ status: 'off' }),
}));
vi.mock('../studio-design/customizeOverride', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCustomizeDoorWalled: () => served.walled,
}));
vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useMetadata: () => ({ apps: served.apps }) };
});

import { MetadataResourceEditPage } from './ResourceEditPage';
import { t } from './i18n';
import { readDesignModeSelectArrival } from '../../layout/designModeSelectArrival';
import { readStudioReturn } from '../studio-design/studioAddress';

const HOST: MetadataAreaHost = { packageId: 'com.vendor.crm', readOnly: true, basePath: '/studio/com.vendor.crm/metadata' };
const APP_ADDRESS = `${HOST.basePath}/app/crm_enterprise`;

/** Where the link landed: the path, and what the arrival and the address carry. */
function Landed() {
  const location = useLocation();
  return (
    <div data-testid="landed" data-path={location.pathname} data-return={readStudioReturn(location.search) ?? ''}>
      {JSON.stringify(readDesignModeSelectArrival(location.state))}
    </div>
  );
}

function openItem(type: 'app' | 'translation', name: string) {
  render(
    <MetadataAreaHostContext.Provider value={HOST}>
      <MemoryRouter initialEntries={[`${HOST.basePath}/${type}/${name}`]}>
        <Routes>
          <Route path="/studio/:pkg/metadata/:type/:name" element={<MetadataResourceEditPage type={type} name={name} />} />
          <Route path="/apps/:app" element={<Landed />} />
        </Routes>
      </MemoryRouter>
    </MetadataAreaHostContext.Provider>,
  );
}

beforeEach(() => {
  served.apps = [{ name: 'crm_enterprise', _packageId: 'com.vendor.crm', active: true, label: 'CRM Enterprise' }];
  served.walled = false;
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('an app of a read-only package links to its design mode (objectstack#39472)', () => {
  it('says the app is customized in its design mode, in place of the switch-packages banner', async () => {
    openItem('app', 'crm_enterprise');
    const banner = await screen.findByTestId('app-design-mode-banner');
    expect(banner).toHaveTextContent(t('engine.edit.appDesignModeHint', 'en-US'));
    expect(screen.queryByTestId('package-readonly-banner')).toBeNull();
  });

  it('the link opens the app in its design mode, with the Studio page as the way back', async () => {
    openItem('app', 'crm_enterprise');
    const link = await screen.findByRole('link', { name: t('engine.edit.appDesignModeOpen', 'en-US') });
    fireEvent.click(link);
    const landed = await screen.findByTestId('landed');
    expect(landed).toHaveAttribute('data-path', '/apps/com.vendor.crm');
    expect(landed).toHaveAttribute('data-return', APP_ADDRESS);
    expect(JSON.parse(landed.textContent ?? 'null')).toEqual({ type: 'app', name: 'crm_enterprise' });
  });

  it('CONTROL: a translation of the same package keeps the read-only package banner and no link', async () => {
    openItem('translation', 'ui_en');
    expect(await screen.findByTestId('package-readonly-banner')).toHaveTextContent(t('engine.studio.pkg.readonlyHint', 'en-US'));
    expect(screen.queryByTestId('app-design-mode-banner')).toBeNull();
  });

  it('CONTROL: a walled customization door: no link, the read-only package banner stays', async () => {
    served.walled = true;
    openItem('app', 'crm_enterprise');
    expect(await screen.findByTestId('package-readonly-banner')).toBeInTheDocument();
    expect(screen.queryByTestId('app-design-mode-link')).toBeNull();
  });

  it('CONTROL: an app the console does not serve: no link, the read-only package banner stays', async () => {
    served.apps = [];
    openItem('app', 'crm_enterprise');
    await waitFor(() => expect(client.layered).toHaveBeenCalled());
    expect(await screen.findByTestId('package-readonly-banner')).toBeInTheDocument();
    expect(screen.queryByTestId('app-design-mode-link')).toBeNull();
  });
});
