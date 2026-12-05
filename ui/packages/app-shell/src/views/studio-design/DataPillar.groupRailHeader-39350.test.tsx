// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39350 — the field layout's group rail draws one header, and it
 * names the group by its label.
 *
 * The rail's aside named the group by its machine key (a label with no ASCII
 * letters, such as 新分组, keys as `group`), and `ObjectGroupInspector` below it
 * drew a second header of its own (kind badge, label, a second close). The
 * group rail now reads as the field rail does: the aside names the group by
 * its label, with no key, and the inspector is hosted, so it draws no header.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MetadataClient } from '@object-ui/data-objectstack';

const PACKAGE = 'com.example.showcase';
const objectDef = {
  name: 'showcase_task',
  label: 'Task',
  fields: [{ name: 'title', label: 'Title', type: 'text' }],
  fieldGroups: [{ key: 'group', label: 'Repair info', fields: ['title'] }],
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) =>
  (init?.method ?? 'GET') === 'GET' ? json(404, null) : json(200, { success: true, version: 'v1' }),
);

const client = new MetadataClient({ baseUrl: 'http://test.local', fetch: fetchImpl as unknown as typeof fetch });
Object.assign(client, {
  list: vi.fn(async () => [{ name: 'showcase_task', label: 'Task' }]),
  listDrafts: vi.fn(async () => []),
  layered: vi.fn(async () => ({ effective: objectDef, code: objectDef })),
  getDraft: vi.fn(async () => null),
});

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(), message: vi.fn(), dismiss: vi.fn() },
  Toaster: () => null,
}));
vi.mock('../metadata-admin/useMetadata', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../metadata-admin/useMetadata')>();
  return { ...mod, useMetadataClient: () => client, useMetadataTypes: () => ({ entries: [] }) };
});
vi.mock('./packages-io', async (importOriginal) => {
  const mod = await importOriginal<typeof import('./packages-io')>();
  return { ...mod, fetchPackages: vi.fn(async () => []) };
});
vi.mock('@object-ui/react', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@object-ui/react')>();
  return { ...mod, useAdapter: () => dataSource };
});

import { DataPillar } from './StudioDesignSurface';
import { createEmptyDataSource } from './__tests__/emptyDataSource';
import { StudioSaveHarness } from './__tests__/studioSaveHarness';
import { t } from '../metadata-admin/i18n';
// The source reaches a dynamic import of it: its first load is paid at collection (`check:test-source-alias`).
import '@objectstack/lint';
import '@object-ui/plugin-detail';

const dataSource = createEmptyDataSource();

afterEach(cleanup);

describe('the group rail draws one header, naming the group by its label (objectstack#39350)', () => {
  it('opening a group shows its label and no key, one close, and no second header', async () => {
    render(
      <MemoryRouter initialEntries={[`/studio/${PACKAGE}/data`]}>
        <StudioSaveHarness>
          <DataPillar objectName="showcase_task" packageId={PACKAGE} />
        </StudioSaveHarness>
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Field layout' }));
    fireEvent.click(await screen.findByRole('button', { name: t('engine.studio.designer.group.settings', 'en') }));

    const rail = await screen.findByTestId('data-field-inspector');
    await waitFor(() => expect(within(rail).getByTestId('group-label')).toBeInTheDocument());
    const header = rail.querySelector('header');
    expect(header).not.toBeNull();
    expect(header!).toHaveTextContent(t('engine.studio.data.groupProps', 'en'));
    expect(header!).toHaveTextContent('Repair info');
    // The machine key is not drawn anywhere in the rail's header.
    expect(Array.from(header!.querySelectorAll('*')).some((el) => el.textContent === 'group')).toBe(false);
    // One close for the rail, and no second header with its kind badge.
    expect(within(rail).getAllByRole('button', { name: t('engine.studio.close', 'en') })).toHaveLength(1);
    expect(within(rail).queryByText(t('engine.studio.designer.group.kind', 'en'))).toBeNull();
  });
});
