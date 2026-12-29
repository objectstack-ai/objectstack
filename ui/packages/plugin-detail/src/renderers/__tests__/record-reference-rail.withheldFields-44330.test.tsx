/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44330 — a `record:reference_rail` entry whose relationship field
 * a DISABLED package withholds. The child object's served read names the field
 * under `_withheldFields`, and the data door refuses any read naming it. The
 * relationship is what the card is BUILT AROUND, so a withheld relationship
 * field has nothing to read: the card shows the shared withheld-fields notice
 * sentence in place of its list, and the rail never issues the read that would
 * 400.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { RecordContextProvider } from '@object-ui/react';
import { RecordReferenceRailRenderer } from '../record-reference-rail';

class ImmediateIO {
  constructor(private cb: (records: { isIntersecting: boolean }[]) => void) {}
  observe() { this.cb([{ isIntersecting: true }]); }
  disconnect() {}
  unobserve() {}
}

const APP = 'demo';
const PARENT = 'account';
const CHILD = 'crm_expense';
const RECORD_ID = 'A1';
const WITHHELD = 'crm_project';

function childSchema(packageOff: boolean) {
  const fields: Record<string, unknown> = {
    id: { type: 'text', label: 'Id' },
    name: { type: 'text', label: 'Name' },
    account_id: { type: 'lookup', reference: PARENT, label: 'Account' },
  };
  if (!packageOff) fields[WITHHELD] = { type: 'lookup', reference: PARENT, label: 'Project' };
  const def: Record<string, unknown> = { name: CHILD, label: 'Expense', fields };
  if (packageOff) def._withheldFields = { [WITHHELD]: { packageId: 'com.example.projects' } };
  return def;
}

function makeDataSource(packageOff: boolean) {
  const find = vi.fn(async (_objectName: string, params: any) => {
    if (packageOff && JSON.stringify(params ?? {}).includes(WITHHELD)) {
      throw Object.assign(new Error(`Unknown field '${WITHHELD}'`), { httpStatus: 400, code: 'INVALID_FIELD' });
    }
    return { data: [{ id: 'c1', name: 'Taxi' }], total: 1 };
  });
  return {
    find,
    getObjectSchema: vi.fn(async () => childSchema(packageOff)),
  } as any;
}

function renderRail(dataSource: any, relationshipField: string) {
  return render(
    <MemoryRouter initialEntries={[`/apps/${APP}/${PARENT}/record/${RECORD_ID}`]}>
      <Routes>
        <Route
          path="/apps/:appName/*"
          element={
            <RecordContextProvider objectName={PARENT} recordId={RECORD_ID} dataSource={dataSource}>
              <RecordReferenceRailRenderer
                schema={{ hideEmpty: false, entries: [{ objectName: CHILD, relationshipField, title: 'Projects' }] }}
              />
            </RecordContextProvider>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}

const notice = () => document.querySelector('[data-testid="view-withheld-fields-notice"]');

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', ImmediateIO as unknown as typeof IntersectionObserver);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  cleanup();
});

describe('record:reference_rail entry whose relationship field a disabled package withholds (objectstack#44330)', () => {
  it('shows the notice sentence in place of the list and never issues the read', async () => {
    const ds = makeDataSource(true);
    renderRail(ds, WITHHELD);
    await waitFor(() => expect(ds.getObjectSchema).toHaveBeenCalled());
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(notice()!.getAttribute('role')).toBe('status');
    expect(notice()!.textContent).toContain(WITHHELD);
    expect(notice()!.textContent).toContain('the package that adds it is disabled');
    // The rail never reads rows for an entry it cannot scope.
    expect(ds.find).not.toHaveBeenCalled();
  });

  it('control: with the package on, the entry reads its rows and draws no notice', async () => {
    const ds = makeDataSource(false);
    renderRail(ds, WITHHELD);
    await waitFor(() => expect(ds.find).toHaveBeenCalled());
    expect(JSON.stringify(ds.find.mock.calls)).toContain(WITHHELD);
    expect(notice()).toBeNull();
  });
});
