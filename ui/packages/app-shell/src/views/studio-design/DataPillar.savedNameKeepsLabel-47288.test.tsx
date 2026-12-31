// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#47288 — relabelling a saved field in the Data pillar changes the
 * label alone. A select field named `status` is spelled like the placeholder
 * of a new one, so its API name followed the label, and the Save then removed
 * the published field. Here the page asks nothing and sends the same names.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const objectDef = {
  name: 'leave_request',
  label: '请假单',
  fields: {
    title: { label: '标题', type: 'text' },
    status: { label: '状态', type: 'select', options: [{ value: 'open', label: '待审批' }] },
  },
};

const save = vi.fn(async (_type: string, _name: string, _body: { fields: Record<string, { label?: string }> }, _options?: unknown) => ({ success: true }));
const client = {
  list: vi.fn(async () => [{ name: 'leave_request', label: '请假单' }]),
  listDrafts: vi.fn(async () => []),
  layered: vi.fn(async () => ({ effective: objectDef, code: objectDef })),
  getDraft: vi.fn(async () => null),
  publish: vi.fn(async () => ({ success: true })),
  save,
};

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
import { StudioSaveHarness, pressStudioSave } from './__tests__/studioSaveHarness';
import { createEmptyDataSource } from './__tests__/emptyDataSource';
import { registerBuiltinInspectors } from '../metadata-admin/inspectors';
import { loadHanRomanizer } from '../metadata-admin/romanizeHan';
// The source reaches a dynamic import of each: its first load is paid at collection (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@object-ui/plugin-detail';

const dataSource = createEmptyDataSource();
registerBuiltinInspectors();
// The dictionary a Chinese label derives a name through: without it no label derives one, and nothing is tested.
await loadHanRomanizer();

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Data pillar — relabelling a saved field keeps its API name (objectstack#47288)', () => {
  it('状态 (status) becomes 审批状态: the Save asks nothing and still sends `status`', async () => {
    window.confirm = vi.fn(() => true);
    render(
      <StudioSaveHarness><MemoryRouter initialEntries={['/studio/com.example.leave/data']}>
        <DataPillar objectName="leave_request" packageId="com.example.leave" />
      </MemoryRouter></StudioSaveHarness>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Field layout' }));
    fireEvent.click((await screen.findByText('状态')).closest('.cursor-grab') as HTMLElement);
    fireEvent.change(await screen.findByDisplayValue('状态'), { target: { value: '审批状态' } });
    await pressStudioSave();
    await waitFor(() => expect(save).toHaveBeenCalled(), { timeout: 4000 });
    const sent = save.mock.calls[0][2].fields;
    expect(Object.keys(sent)).toEqual(['title', 'status']);
    expect(sent.status.label).toBe('审批状态');
    expect(window.confirm).not.toHaveBeenCalled();
  });
});
