/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40588 (ADR-0148 D2) — a related list whose caller holds
 * `allowDeleteOwn` on the child and no `allowDelete` offers the row Delete it
 * was handed on the caller's own rows alone, and fetches the owner they are
 * told by. The table is the real `data-table`: the row menu a reader opens is
 * what is read. Which children hand over a Delete at all is the bridge's
 * (`RelatedRecordActionsBridge.effectiveOps.test.tsx`).
 */
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import * as React from 'react';
import '@object-ui/components';
import { registerAllFields } from '@object-ui/fields';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import { SchemaRendererProvider } from '@object-ui/react';
import { RelatedList } from '../RelatedList';

registerAllFields();
beforeAll(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
});
afterEach(cleanup);

const CHILD = 'crm_visit';
const ROWS = [
  { id: 'v1', title: 'My visit', owner_id: 'u1' },
  { id: 'v2', title: 'Their visit', owner_id: 'u2' },
];
const OWN = { allowRead: true, allowEdit: true, allowDeleteOwn: true };

async function mount(grants: Record<string, unknown>, object: Record<string, unknown> = {}) {
  const dataSource: any = {
    getObjectSchema: vi.fn(async () => ({
      name: CHILD, label: 'Visit', nameField: 'title',
      fields: { title: { type: 'text', label: 'Title' }, account: { type: 'lookup', reference: 'account' }, owner_id: { type: 'lookup', reference: 'sys_user' } },
      ...object,
    })),
    find: vi.fn(async () => ({ data: ROWS.map((row) => ({ ...row })), total: ROWS.length })),
  };
  const permissions: MePermissionsAuthenticatedResponse = {
    authenticated: true, userId: 'u1', tenantId: null, positions: [], hasAnyQueue: false,
    objectsUsingQueues: [], permissionSets: [], objects: { [CHILD]: grants as never }, fields: {},
  };
  render(
    <MePermissionsProvider initialPermissions={permissions}>
      <SchemaRendererProvider dataSource={dataSource}>
        <RelatedList title="Visits" type="table" api={CHILD} objectName={CHILD} referenceField="account" parentId="a1"
          columns={['title']} dataSource={dataSource} onRowDelete={vi.fn()} />
      </SchemaRendererProvider>
    </MePermissionsProvider>,
  );
  await waitFor(() => expect(screen.getByText('Their visit')).toBeInTheDocument());
  return dataSource;
}

function offersDelete(title: string): boolean {
  const trigger = screen.getByText(title).closest('tr')!.querySelector('[data-testid="data-table-row-actions"]');
  if (!trigger) return false;
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' });
  const offered = screen.queryAllByRole('menuitem').some((item) => item.textContent?.trim() === 'Delete');
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
  return offered;
}
const select = (dataSource: any): string[] => dataSource.find.mock.calls.find((c: any[]) => c[0] === CHILD)[1].$select;

describe('related list row Delete on the allowDeleteOwn grant (objectstack#40588)', () => {
  it("is offered on the caller's own row alone, told by an owner no column shows", async () => {
    const dataSource = await mount(OWN);
    expect(offersDelete('My visit')).toBe(true);
    expect(offersDelete('Their visit')).toBe(false);
    expect(select(dataSource)).toContain('owner_id');
  });

  it('on a detail its master controls no row offers it, though a host handed one over', async () => {
    await mount(OWN, { sharingModel: 'controlled_by_parent' });
    expect(offersDelete('My visit')).toBe(false);
    expect(offersDelete('Their visit')).toBe(false);
  });

  it('CONTROL: allowDelete keeps it on every row and asks for no owner', async () => {
    const dataSource = await mount({ ...OWN, allowDelete: true });
    expect(offersDelete('My visit')).toBe(true);
    expect(offersDelete('Their visit')).toBe(true);
    expect(select(dataSource)).not.toContain('owner_id');
  });
});
