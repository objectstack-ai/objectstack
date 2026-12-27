// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39413 — the new-report page hands the builder its New dataset
 * door, and one package pick serves both writes: a dataset made with the
 * builder's New dataset lands in the package the report is then saved in,
 * and an author is not asked twice. A refused pick is said in the report's
 * words and kept for no later write.
 *
 * Real subjects: `ReportNewPage`, `pickRuntimeCreatePackage` and the save
 * door. The builder host is a stub that drives the door and Save; the
 * package doors and the metadata client are fakes.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/metadata-core';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';

const DRAFT = vi.hoisted(() => ({
  name: '',
  label: 'Repair cost',
  type: 'summary',
  dataset: 'repair_orders',
  values: ['count'],
  chart: { type: 'metric', xAxis: '', yAxis: 'count' },
}));

/** What the stubbed host's door answered. */
const picks = vi.hoisted(() => ({ answers: [] as Array<string | null>, refusals: [] as string[] }));

vi.mock('./ReportBuilderHost.js', () => ({
  ReportBuilderHost: (props: {
    onSave: (draft: Record<string, unknown>) => Promise<boolean>;
    newDataset?: { appPackageId: string | null; pickPackage: () => Promise<string | null> };
  }) => (
    <div data-testid="builder">
      <output data-testid="door-app-package">{props.newDataset ? String(props.newDataset.appPackageId) : 'none'}</output>
      <button
        type="button"
        onClick={() =>
          void props.newDataset?.pickPackage().then(
            (id) => picks.answers.push(id),
            (err: Error) => picks.refusals.push(err.message),
          )
        }
      >
        new dataset
      </button>
      <button type="button" onClick={() => void props.onSave(DRAFT)}>
        save
      </button>
    </div>
  ),
}));

const client = vi.hoisted(() => ({
  get: vi.fn(async () => null),
  save: vi.fn(async (_type: string, _name: string, _body: unknown, _options: Record<string, unknown>) => ({ success: true })),
  publish: vi.fn(async () => ({ success: true })),
  reset: vi.fn(async () => ({ success: true })),
  // objectstack#39530 — the package holds no app, so the saved report joins
  // no menu here (that join is `ReportNewPage.joinsAppMenu-39530`'s subject).
  list: vi.fn(async () => []),
}));
vi.mock('./metadata-admin/useMetadata.js', () => ({ useMetadataClient: () => client }));

const APP_PKG = 'com.example.repairs';
vi.mock('../providers/MetadataProvider.js', () => ({
  useMetadata: () => ({ reports: [], apps: [{ name: 'repairs', _packageId: 'com.example.repairs' }], loading: false, refresh: async () => {} }),
}));

const doors = vi.hoisted(() => ({
  listed: new Map<string, { writable: boolean; manifest?: Record<string, unknown> }>(),
  ensure: vi.fn(async (_base: string): Promise<{ packageId: string; writable: boolean }> => {
    throw new Error('not asked');
  }),
}));
vi.mock('./studio-design/packages-io.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ensureCustomizationPackage: (base: string) => doors.ensure(base),
}));
vi.mock('./studio-design/packageSummaryRead.js', () => ({
  fetchListedPackageSummaries: async () => doors.listed,
  fetchPackageSummaries: async () => [],
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
}));
vi.mock('../hooks/useCanAuthorMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCanAuthorMetadata: () => true,
}));

const toastError = vi.hoisted(() => vi.fn());
vi.mock('sonner', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  toast: { error: toastError, info: vi.fn(), success: vi.fn(), warning: vi.fn() },
}));

// The source under test reaches dynamic imports of `@objectstack/lint` (through the
// draft bar's package rule): their first load is paid here, at collection, never
// inside a case's clock (`check:test-source-alias`).
import '@objectstack/lint';
import { ReportNewPage } from './ReportNewPage';
import { DesignModeProvider, useDesignModeController } from '../layout/designMode';
import { loadHanRomanizer } from './metadata-admin/romanizeHan';
import { t } from './metadata-admin/i18n';

beforeAll(async () => {
  await loadHanRomanizer();
});

function Shell({ children }: { children: React.ReactNode }) {
  const mode = useDesignModeController({ appName: 'repairs', appBasePath: '/apps/repairs', enabled: true });
  return <DesignModeProvider value={mode}>{children}</DesignModeProvider>;
}

function mount() {
  render(
    <MemoryRouter initialEntries={['/apps/repairs/reports/new']}>
      <Shell>
        <Routes>
          <Route path="/apps/:appName/reports/new" element={<ReportNewPage />} />
          <Route path="*" element={null} />
        </Routes>
      </Shell>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  picks.answers = [];
  picks.refusals = [];
  client.save.mockClear();
  client.publish.mockClear();
  toastError.mockReset();
  doors.ensure.mockReset();
});
afterEach(cleanup);

describe('the new-report page\'s New dataset door (objectstack#39413)', () => {
  it('names the app\'s package, and the dataset and the report land in one package picked once', async () => {
    // The app's package is not writable: its customization package is asked of the ensure door.
    doors.listed = new Map([[APP_PKG, { writable: false }]]);
    doors.ensure.mockImplementation(async () => ({ packageId: `${APP_PKG}.custom`, writable: true }));
    mount();
    expect(screen.getByTestId('door-app-package')).toHaveTextContent(APP_PKG);

    await act(async () => {
      fireEvent.click(screen.getByText('new dataset'));
    });
    await waitFor(() => expect(picks.answers).toEqual([`${APP_PKG}.custom`]));

    fireEvent.click(screen.getByText('save'));
    await waitFor(() => expect(client.save).toHaveBeenCalledTimes(1));
    expect(client.save.mock.calls[0][0]).toBe('report');
    expect(client.save.mock.calls[0][3]).toEqual(expect.objectContaining({ packageId: `${APP_PKG}.custom` }));
    // Picked once for both writes.
    expect(doors.ensure).toHaveBeenCalledTimes(1);
  });

  it('a refused pick is said in the report\'s words, writes nothing, and is asked again next time', async () => {
    // A system app: no package of it can hold a report, nor the dataset made for one.
    doors.listed = new Map([[APP_PKG, { writable: false, manifest: { scope: 'system' } }]]);
    mount();
    await act(async () => {
      fireEvent.click(screen.getByText('new dataset'));
    });
    await waitFor(() => expect(picks.refusals).toEqual([t('engine.packageAsk.systemApp.report', 'en-US')]));
    expect(picks.answers).toEqual([]);
    expect(client.save).not.toHaveBeenCalled();

    // Not kept: once the package is writable the next write is picked afresh.
    doors.listed = new Map([[APP_PKG, { writable: true }]]);
    await act(async () => {
      fireEvent.click(screen.getByText('new dataset'));
    });
    await waitFor(() => expect(picks.answers).toEqual([APP_PKG]));
  });
});
