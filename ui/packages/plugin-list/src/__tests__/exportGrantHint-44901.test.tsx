/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44901 — a list whose Export is closed by nothing but the caller's
 * missing grant draws the entry disabled, with the reason and the host's link,
 * where the host hands one. Every other closed export draws nothing, as before.
 *
 * objectstack#46212 — the entry stands once: in View settings, or, where a host
 * draws the bar's end (`toolbarTrailing`), in the door that host is handed.
 */

import type React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { SchemaRendererProvider } from '@object-ui/react';
import { MePermissionsProvider, type MePermissionsResponse } from '@object-ui/permissions';
import { ListView, type ListExportDoor, type ListToolbarTrailingState } from '../ListView';
import { useListPhonePanels } from '../phone/PhoneListPanels';

const LINK = { href: '/setup/permission-sets', onClick: vi.fn((event: React.MouseEvent) => event.preventDefault()) };

/** `export` derives from `list` and the grant, so this is a served set that lacks the grant alone. */
const NO_GRANT = { allowRead: true, apiOperations: ['get', 'list', 'create', 'update', 'delete', 'aggregate', 'search'] };
const GRANTED = { allowRead: true, allowExport: true };

interface Case {
  entry?: Record<string, unknown>;
  /** `null`: the host hands none. */
  link?: typeof LINK | null;
  schema?: Record<string, unknown>;
  objectDef?: Record<string, unknown>;
  /** A host draws the bar's end, and is handed the export door. */
  hostEnd?: boolean;
}

async function mount({ entry = NO_GRANT, link = LINK, schema = {}, objectDef = {}, hostEnd = false }: Case) {
  const exportDownload = vi.fn(async () => new Blob(['x'], { type: 'text/csv' }));
  const dataSource = {
    find: vi.fn(async () => ({ data: [{ id: '1', name: 'Acme' }], total: 1 })),
    findOne: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(),
    getObjectSchema: vi.fn(async (name: string) => ({ name, fields: { name: { type: 'text', label: 'Name' } }, ...objectDef })),
    exportDownload,
  } as any;
  const permissions = {
    authenticated: true, userId: 'u1', positions: [], permissionSets: [], systemPermissions: [], fields: {},
    objects: { crm_account: entry },
  } as unknown as MePermissionsResponse;
  let door: ListExportDoor | undefined;
  render(
    <MePermissionsProvider initialPermissions={permissions}>
      <SchemaRendererProvider dataSource={dataSource}>
        <ListView
          schema={{ type: 'list-view', objectName: 'crm_account', viewType: 'grid', columns: ['name'], ...schema } as any}
          dataSource={dataSource}
          exportGrantLink={link ?? undefined}
          toolbarTrailing={hostEnd ? (tools, state: ListToolbarTrailingState) => { door = state.export; return <>{tools}<OpenSettings /></>; } : undefined}
        />
      </SchemaRendererProvider>
    </MePermissionsProvider>,
  );
  await waitFor(() => expect(dataSource.find).toHaveBeenCalled());
  await waitFor(() => expect(dataSource.getObjectSchema).toHaveBeenCalled());
  // Most cases prove that no entry follows, so the verdict gets time to appear.
  // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that nothing is drawn; a case that expects an entry waits for it
  await new Promise((resolve) => setTimeout(resolve, 50));
  return { door: () => door, exportDownload };
}

const openSettings = async () => fireEvent.click(await screen.findByTestId('toolbar-display-trigger'));

/** View settings, open, holds no export: no format, no disabled entry with its reason and link. */
async function expectNoExportInSettings() {
  await openSettings();
  await screen.findByTestId('view-settings-content');
  expect(screen.queryByTestId('export-grant-notice')).toBeNull();
  expect(screen.queryByTestId('display-export-group')).toBeNull();
}

/** A phone's host opens the view settings itself, from its own row. */
function OpenSettings() {
  const panels = useListPhonePanels();
  return <button type="button" data-testid="open-settings" onClick={() => panels?.openViewSettings?.()} />;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('objectstack#44901 — only the export grant is missing', () => {
  it('the settings footer draws Export disabled, the reason as text, and the host\'s link', async () => {
    const { exportDownload } = await mount({});
    await openSettings();
    const notice = await screen.findByTestId('export-grant-notice');
    expect(within(notice).getByTestId('export-grant-entry')).toBeDisabled();
    const reason = within(notice).getByTestId('export-grant-reason');
    expect(reason.textContent).not.toBe('');
    // The disabled entry and the link both name the reason: a keyboard only reaches the link.
    const link = within(notice).getByRole('link');
    expect(within(notice).getByTestId('export-grant-entry')).toHaveAttribute('aria-describedby', reason.id);
    expect(link).toHaveAttribute('aria-describedby', reason.id);
    expect(link).toHaveAttribute('href', LINK.href);
    fireEvent.click(link);
    expect(LINK.onClick).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('display-export-group')).toBeNull();
    expect(exportDownload).not.toHaveBeenCalled();
  });

  it('a host that draws the export itself is handed the link, no format, and a door that exports nothing; View settings repeats none of it', async () => {
    const { door, exportDownload } = await mount({ hostEnd: true });
    await waitFor(() => expect(door()?.grantLink).toBe(LINK));
    expect(door()?.formats).toEqual([]);
    door()?.run('csv');
    expect(exportDownload).not.toHaveBeenCalled();
    await expectNoExportInSettings();
  });

  it('the wide toolbar\'s Export opens the same notice', async () => {
    await mount({ schema: { compactToolbar: false } });
    fireEvent.click(await screen.findByRole('button', { name: 'Export' }));
    await waitFor(() => expect(screen.getByTestId('export-grant-link')).toHaveAttribute('href', LINK.href));
    expect(screen.queryByRole('button', { name: /export as/i })).toBeNull();
  });
});

describe('objectstack#44901 — everyone and everything else is as before', () => {
  it('with the grant a host that draws the bar\'s end is handed the formats, and View settings repeats none', async () => {
    const { door } = await mount({ entry: GRANTED, hostEnd: true });
    await waitFor(() => expect(door()?.formats).toEqual(['csv', 'json']));
    expect(door()?.grantLink).toBeUndefined();
    await expectNoExportInSettings();
  });

  it('with the grant the entry in View settings works, and no notice is drawn', async () => {
    const { exportDownload } = await mount({ entry: GRANTED });
    await openSettings();
    fireEvent.click(await screen.findByTestId('display-export-csv'));
    await waitFor(() => expect(exportDownload).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('export-grant-notice')).toBeNull();
  });

  const CLOSED: Array<[string, Case]> = [
    ['no link from the host (a reader who may not edit permission sets)', { link: null }],
    ['the object\'s `userActions.exportCsv: false`', { objectDef: { userActions: { exportCsv: false } } }],
    ['a view with no format', { schema: { exportOptions: { formats: [] } } }],
    ['a view\'s `allowExport: false`', { schema: { allowExport: false } }],
    ['a view\'s `operations.export: false`', { schema: { operations: { export: false } } }],
    ['an object whose API serves no list, so no export to anyone', { entry: { allowRead: true, apiOperations: ['get'] } }],
    ['an object whose API is closed', { entry: { allowRead: true, apiOperations: [] } }],
    ['an object this caller may not read', { entry: { allowRead: false, apiOperations: ['get', 'list'] } }],
  ];
  it.each(CLOSED)('%s: no entry in View settings', async (_name, testCase) => {
    await mount(testCase);
    await expectNoExportInSettings();
  });
  it.each(CLOSED)('%s: no door for a host that draws the bar\'s end', async (_name, testCase) => {
    const { door } = await mount({ ...testCase, hostEnd: true });
    expect(door()).toBeUndefined();
  });
});

describe('objectstack#46212 — a phone\'s row hands its host no export door, so View settings keeps the entry', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
      matches: query === '(max-width: 639.98px)', media: query,
      addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(),
    })));
  });

  it('without the grant: Export disabled, with its link', async () => {
    const { door } = await mount({ hostEnd: true });
    fireEvent.click(await screen.findByTestId('open-settings'));
    await waitFor(() => expect(screen.getByTestId('export-grant-link')).toHaveAttribute('href', LINK.href));
    expect(screen.getByTestId('export-grant-entry')).toBeDisabled();
    expect(door()).toBeUndefined();
  });

  it('with the grant: one entry per format', async () => {
    await mount({ entry: GRANTED, hostEnd: true });
    fireEvent.click(await screen.findByTestId('open-settings'));
    expect(await screen.findByTestId('display-export-csv')).toBeInTheDocument();
    expect(screen.getByTestId('display-export-json')).toBeInTheDocument();
  });
});
