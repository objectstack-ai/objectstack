// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46911 — after a Save that went live, the Records grid heads its
 * columns with the labels just saved, with no reload.
 *
 * The real grid is drawn. It reads the object through the data source, which
 * keeps an answer until the live-metadata pulse drops it, as the console's
 * adapter does. The grid itself stays mounted through the Save, so what the
 * reader did in it (scroll, sort, a cell open for editing) stays too; a Save
 * the server refused leaves it as it was.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const BASE = 'com.example.shop';
const PAIR = 'com.example.shop.custom';
const OBJECT = 'repair_ticket';

type Body = Record<string, unknown>;
type Fields = Record<string, Body>;

const srv = vi.hoisted(() => ({
  live: {} as Record<string, unknown>,
  /** The pair's live extension of the object, `null` when it has none. */
  extension: null as Record<string, unknown> | null,
  drafts: new Map<string, Record<string, unknown>>(),
  refusePublish: false,
  /** What the data source keeps per object, dropped by the pulse. */
  kept: new Map<string, unknown>(),
  reads: 0,
}));

const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const asRecord = (fields: unknown): Fields =>
  Array.isArray(fields)
    ? Object.fromEntries((fields as Body[]).map(({ name, ...def }) => [String(name), def]))
    : ((fields ?? {}) as Fields);
const served = (): Body => ({
  ...copy(srv.live),
  fields: { ...asRecord(copy(srv.live.fields)), ...asRecord(copy(srv.extension?.fields ?? {})) },
});

const mockClient = {
  withPreviewDrafts: vi.fn((): unknown => mockClient),
  list: vi.fn(async (_type: string, opts?: { packageId?: string }) =>
    opts?.packageId === PAIR ? [] : [{ name: OBJECT, label: 'Repair ticket' }]),
  listDrafts: vi.fn(async () => []),
  layered: vi.fn(async (type: string) =>
    type === 'object'
      ? { effective: served(), code: served() }
      : { code: null, overlay: copy(srv.extension), overlayScope: null, effective: copy(srv.extension) }),
  getDraft: vi.fn(async () => null),
  get: vi.fn(async (type: string) => (type === 'object' ? served() : copy(srv.extension))),
  save: vi.fn(async (type: string, _name: string, body: Body) => {
    srv.drafts.set(type, copy(body));
    return { success: true, version: 'v1', state: 'draft' };
  }),
  publish: vi.fn(async (type: string) => {
    if (srv.refusePublish) throw Object.assign(new Error('The object is not valid.'), { status: 422, code: 'INVALID_METADATA' });
    if (type === 'object') srv.live = srv.drafts.get(type)!;
    else srv.extension = srv.drafts.get(type)!;
    return { success: true, version: 'v2' };
  }),
  reset: vi.fn(async () => ({})),
};

vi.mock('../metadata-admin/useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../metadata-admin/useMetadata')>();
  return { ...mod, useMetadataClient: () => mockClient, useMetadataTypes: () => ({ entries: [] }) };
});
vi.mock('./packages-io', async (importOriginal) => {
  const mod = await importOriginal<typeof import('./packages-io')>();
  return { ...mod, fetchPackages: vi.fn(async () => []) };
});
vi.mock('@object-ui/react', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@object-ui/react')>();
  return { ...mod, useAdapter: () => dataSource };
});

// The source reaches a dynamic import of these: their first load is paid at collection (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@object-ui/components';
import '@object-ui/plugin-detail';
import { DataPillar, type StudioBaseCustomization } from './StudioDesignSurface';
import { addFieldFromGrid } from './__tests__/dataPillarAddField';
import { createEmptyDataSource, failOnAbsorbedFetchError } from './__tests__/emptyDataSource';
import { StudioSaveHarness, pressStudioSave } from './__tests__/studioSaveHarness';
import { subscribeMetadataRefresh } from '../../assistant/assistantBus';
import { registerBuiltinInspectors } from '../metadata-admin/inspectors';

const dataSource = {
  ...createEmptyDataSource(),
  find: async () => ({ data: [{ id: 'r1', title: 'Printer jams', device: 'Front desk printer' }], total: 1 }),
  getObjectSchema: async (name: string) => {
    if (!srv.kept.has(name)) {
      srv.reads += 1;
      srv.kept.set(name, served());
    }
    return srv.kept.get(name);
  },
};
failOnAbsorbedFetchError();
registerBuiltinInspectors();

let stopPulse = () => {};
beforeEach(() => {
  srv.live = {
    name: OBJECT,
    label: 'Repair ticket',
    nameField: 'title',
    fields: { title: { type: 'text', label: 'Title' }, device: { type: 'text', label: 'Device' } },
  };
  srv.extension = null;
  srv.drafts.clear();
  srv.refusePublish = false;
  srv.kept.clear();
  srv.reads = 0;
  stopPulse = subscribeMetadataRefresh(() => srv.kept.clear());
});
afterEach(() => {
  cleanup();
  stopPulse();
  vi.clearAllMocks();
});

const customization = (): StudioBaseCustomization => ({
  base: BASE,
  baseLabel: 'Shop',
  basedOn: '1.0.0',
  walled: false,
  pairId: PAIR,
  ensure: async () => PAIR,
  ensurePackage: vi.fn() as unknown as StudioBaseCustomization['ensurePackage'],
  marks: { status: 'off' },
});

const header = (name: string) => screen.findByRole('columnheader', { name: new RegExp(`^${name}`) }, { timeout: 4000 });
const noHeader = (name: string) => screen.queryByRole('columnheader', { name: new RegExp(`^${name}`) });

/** The Records tab with its grid drawn; answers the grid's scroll box. */
async function openRecords(installed = false): Promise<HTMLElement> {
  render(
    <MemoryRouter initialEntries={[`/studio/${BASE}/data`]}>
      <StudioSaveHarness>
        <DataPillar
          objectName={OBJECT}
          packageId={BASE}
          {...(installed ? { readOnly: true, customization: customization() } : {})}
        />
      </StudioSaveHarness>
    </MemoryRouter>,
  );
  await header('Device');
  await screen.findByText('Front desk printer');
  return screen.getByTestId('data-table-scroll-box');
}

async function renameDevice(label: string): Promise<void> {
  fireEvent.click(screen.getByTestId('grid-edit-column-device'));
  const input = await screen.findByTestId('field-label-input');
  fireEvent.change(input, { target: { value: label } });
  fireEvent.blur(input);
}

describe('Data pillar — the Records grid shows the labels a Save just made live (objectstack#46911)', () => {
  it('heads a field just added with its label', async () => {
    const grid = await openRecords();
    await addFieldFromGrid(undefined, { label: 'Cost (USD)' });
    await pressStudioSave();
    await header('Cost \\(USD\\)');
    expect(noHeader('Cost usd')).toBeNull();
    expect(screen.getByTestId('data-table-scroll-box'), 'the grid is not remounted').toBe(grid);
  });

  it('heads a renamed field with its new label', async () => {
    const grid = await openRecords();
    await renameDevice('Faulty unit');
    await pressStudioSave();
    await header('Faulty unit');
    expect(noHeader('Device')).toBeNull();
    expect(screen.getByTestId('data-table-scroll-box'), 'the grid is not remounted').toBe(grid);
  });

  it('heads a field added to an installed object with its label', async () => {
    await openRecords(true);
    await addFieldFromGrid(undefined, { label: 'Cost (USD)' });
    await pressStudioSave();
    expect(srv.extension, 'saved into the extension').not.toBeNull();
    await header('Cost \\(USD\\)');
  });

  it('keeps the grid as it was when the Save is refused', async () => {
    const grid = await openRecords();
    const reads = srv.reads;
    srv.refusePublish = true;
    await renameDevice('Faulty unit');
    await pressStudioSave();
    // A refused Save sends the live-metadata pulse too (its draft came and went), and the grid
    // asks once on it (objectstack#48074): the object is the same, so nothing in the grid moves.
    await waitFor(() => expect(srv.reads).toBe(reads + 1));
    await header('Device');
    expect(noHeader('Faulty unit')).toBeNull();
    expect(screen.getByTestId('data-table-scroll-box'), 'the grid is not remounted').toBe(grid);
  });
});
