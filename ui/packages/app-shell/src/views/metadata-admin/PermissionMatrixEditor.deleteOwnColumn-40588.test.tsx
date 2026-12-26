// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40588 — the "delete their own" column of the permission-set
 * editor: a cell of its own, given and withdrawn with its restore, drawn as
 * covered under Delete, and cleared with Read.
 *
 * Every grant assertion reads the SAVED payload.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
// The source under test reaches these through dynamic imports: their first load is paid at collection.
import '@objectstack/formula';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/spec/identity';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

interface FakeServer {
  set: Record<string, any>;
  saved: Record<string, any> | null;
}

function makeClient(server: FakeServer) {
  return {
    layered: async () => ({ effective: server.set, code: null, overlay: null, overlayScope: null }),
    getDraft: async () => null,
    list: async (type: string) =>
      type === 'object' ? Object.keys(server.set.objects).map((name) => ({ item: { name } })) : [],
    get: async (type: string) => (type === 'object' ? { fields: [] } : null),
    save: async (_t: string, _n: string, payload: Record<string, any>) => {
      server.saved = payload;
      return payload;
    },
  } as any;
}

let clientImpl: any;

vi.mock('./useMetadata', () => ({
  useMetadataClient: () => clientImpl,
  useMetadataTypes: () => ({
    loading: false,
    error: null,
    entries: [{ type: 'permission', label: 'Permission', allowEnvironmentOverlay: true }],
  }),
}));
vi.mock('./AssignedUsersSection', () => ({
  AssignedUsersSection: () => <div data-testid="assigned-users-stub" />,
}));
vi.mock('@object-ui/fields', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/fields')>()),
  CapabilityMultiSelectField: () => <div data-testid="cap-picker" />,
  parseCapabilityNames: (v: unknown) => (typeof v === 'string' ? JSON.parse(v) : []),
}));

import { PermissionMatrixEditPage } from './PermissionMatrixEditor';
// Dynamic imports the source under test reaches: their first load is paid here, at
// collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/formula/formula-return';
import '@objectstack/spec/kernel';
import '@objectstack/metadata-core';

afterEach(cleanup);

async function renderSet(
  objects: Record<string, unknown>,
  opts: { search?: string } = {},
): Promise<FakeServer> {
  const server: FakeServer = { set: { name: 'sales_rep', label: 'Sales Rep', objects, fields: {} }, saved: null };
  clientImpl = makeClient(server);
  render(
    <MemoryRouter initialEntries={[`/apps/setup/metadata/permission/sales_rep${opts.search ?? ''}`]}>
      <PermissionMatrixEditPage type="permission" name="sales_rep" />
    </MemoryRouter>,
  );
  await screen.findByText('crm_case');
  return server;
}

/** Click Save and return the payload the client was handed. */
async function save(server: FakeServer) {
  fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
  await waitFor(() => expect(server.saved).not.toBeNull());
  return server.saved!;
}

function row(objectName: string) {
  const found = screen.getAllByRole('row').find((r) => within(r).queryByText(objectName) != null);
  expect(found, `row for ${objectName}`).toBeTruthy();
  return found!;
}

const BOX = 'crm_case Delete records they own';
const COVERED = `${BOX} (Greyed tick: already covered by Delete.)`;
const OWN = { allowRead: true, allowDeleteOwn: true, allowRestoreOwnDeleted: true };

describe('the "delete their own" column (objectstack#40588)', () => {
  it('ticking it saves the key with its restore and read', async () => {
    const server = await renderSet({ crm_case: { allowCreate: true } });
    const box = screen.getByLabelText(BOX);
    expect(box.getAttribute('data-state')).toBe('unchecked');
    expect(box.parentElement?.getAttribute('title')).toMatch(/restore the ones they deleted/);
    fireEvent.click(box);
    expect((await save(server)).objects.crm_case).toEqual({ allowCreate: true, ...OWN });
  });

  it('unticking it withdraws both', async () => {
    const server = await renderSet({ crm_case: OWN });
    fireEvent.click(screen.getByLabelText(BOX));
    expect((await save(server)).objects.crm_case).toEqual({ allowRead: true, allowDeleteOwn: false, allowRestoreOwnDeleted: false });
  });

  it('under Delete it is ticked, closed and says why, and what is stored stays', async () => {
    const server = await renderSet({ crm_case: OWN });
    fireEvent.click(screen.getByLabelText('crm_case Delete'));
    const covered = screen.getByLabelText(COVERED);
    expect(covered.getAttribute('data-state')).toBe('checked');
    expect(covered).toBeDisabled();
    expect(covered.parentElement?.getAttribute('title')).toBe('Greyed tick: already covered by Delete.');
    expect((await save(server)).objects.crm_case).toEqual({ ...OWN, allowDelete: true });
  });

  it('Modify All covers it too', async () => {
    await renderSet({ crm_case: { allowRead: true, viewAllRecords: true, modifyAllRecords: true } });
    expect(screen.getByLabelText(COVERED)).toBeDisabled();
  });

  it('unticking Read clears both keys', async () => {
    const server = await renderSet({ crm_case: OWN });
    fireEvent.click(screen.getByLabelText('crm_case Read'));
    expect((await save(server)).objects.crm_case).toEqual({ allowRead: false, allowDeleteOwn: false, allowRestoreOwnDeleted: false });
  });

  it('the shortcuts: Read & write leaves the stored key, Read only withdraws it', async () => {
    const server = await renderSet({ crm_case: OWN });
    fireEvent.click(within(row('crm_case')).getByRole('button', { name: 'Read & write' }));
    expect(screen.getByLabelText(COVERED)).toBeDisabled();
    fireEvent.click(within(row('crm_case')).getByRole('button', { name: 'Read only' }));
    expect((await save(server)).objects.crm_case).toEqual({ allowRead: true, allowDeleteOwn: false, allowRestoreOwnDeleted: false });
  });

  it('a change to another box keeps both keys as stored', async () => {
    const server = await renderSet({ crm_case: OWN });
    fireEvent.click(screen.getByLabelText('crm_case Export records'));
    expect((await save(server)).objects.crm_case).toEqual({ ...OWN, allowExport: true });
  });
});
