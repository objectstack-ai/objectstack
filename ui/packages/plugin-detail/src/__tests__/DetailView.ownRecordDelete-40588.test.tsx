/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40588 (ADR-0148 D2) — a `detail-view` whose host shows Delete
 * offers it, to a caller with `allowDeleteOwn` and no `allowDelete`, on a
 * record they own and the server admits, and on no other.
 */
import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import { DetailView } from '../DetailView';
import { __clearRecordEditableCache } from '../useRecordEditable';

const OBJECT = 'crm_visit';
let deleteAdmitted = true;

async function offersDelete(owner: string, grants: Record<string, unknown>, object: Record<string, unknown> = {}): Promise<boolean> {
  const dataSource: any = {
    findOne: vi.fn(async () => ({ id: 'v1', title: 'Visit', owner_id: owner })),
    getObjectSchema: vi.fn(async () => ({ name: OBJECT, fields: { title: { type: 'text' }, owner_id: { type: 'lookup' } }, ...object })),
  };
  const permissions: MePermissionsAuthenticatedResponse = {
    authenticated: true, userId: 'u1', tenantId: null, positions: [], hasAnyQueue: false,
    objectsUsingQueues: [], permissionSets: [], objects: { [OBJECT]: grants as never }, fields: {},
  };
  render(
    <MePermissionsProvider initialPermissions={permissions}>
      <DetailView
        dataSource={dataSource}
        schema={{ type: 'detail-view', title: 'Visit', objectName: OBJECT, resourceId: 'v1', fields: [{ name: 'title', label: 'Title' }], showBack: false, showEdit: true, showDelete: true }}
      />
    </MePermissionsProvider>,
  );
  await act(async () => {
    for (let i = 0; i < 10; i++) {
      // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- yields macrotasks so a verdict that would hide Delete has landed
      await new Promise((r) => setTimeout(r, 0));
    }
  });
  fireEvent.pointerDown(screen.getByRole('button', { name: /more actions/i }), { button: 0, ctrlKey: false, pointerType: 'mouse' });
  await waitFor(() => expect(screen.getByRole('menu')).toBeInTheDocument());
  return screen.getAllByRole('menuitem').some((item) => item.textContent?.trim() === 'Delete');
}

beforeEach(() => {
  __clearRecordEditableCache();
  deleteAdmitted = true;
  vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init?: { body?: unknown }) => {
    const { operation } = JSON.parse(String(init?.body ?? '{}')) as { operation?: string };
    return { ok: true, json: async () => ({ record: { visible: operation !== 'delete' || deleteAdmitted } }) };
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const OWN = { allowRead: true, allowEdit: true, allowDeleteOwn: true };

describe('DetailView Delete on the allowDeleteOwn grant (objectstack#40588)', () => {
  it("is offered on the caller's own record", async () => {
    expect(await offersDelete('u1', OWN)).toBe(true);
  });

  it("is not on another person's, on a detail its master controls, nor where the server refuses", async () => {
    expect(await offersDelete('u2', OWN)).toBe(false);
    cleanup();
    expect(await offersDelete('u1', OWN, { sharingModel: 'controlled_by_parent' })).toBe(false);
    cleanup();
    __clearRecordEditableCache();
    deleteAdmitted = false;
    expect(await offersDelete('u1', OWN)).toBe(false);
  });

  it("CONTROL: allowDelete offers it on another person's record, as before", async () => {
    expect(await offersDelete('u2', { ...OWN, allowDelete: true })).toBe(true);
  });
});
