/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45222: a related list showing an amount in each row's own
 * currency (ADR-0144 D2) asks for the field that holds the currency, whether
 * or not a column shows it. The data source here answers what `$select` and
 * `$expand` ask for and nothing else, so a sign on screen proves the read.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import * as React from 'react';
import { LocalizationProvider } from '@object-ui/i18n';
import { PermissionProvider } from '@object-ui/permissions';
import type { ObjectPermissionConfig, RoleDefinition } from '@object-ui/types';
import { RelatedList } from '../RelatedList';

beforeAll(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
});

const OBJECT = 'inv';
const FIELDS: Record<string, Record<string, unknown>> = {
  name: { type: 'text', label: 'Name' },
  account: { type: 'lookup', reference: 'account', label: 'Account' },
  total: { type: 'currency', label: 'Total', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' } },
  budget: { type: 'currency', label: 'Budget' },
  currency_code: { type: 'text', valueDomain: 'iso_4217_currency', label: 'Currency' },
  // Another parent than the record the list hangs under, whose code the fee follows.
  contract: { type: 'master_detail', reference: 'contract', label: 'Contract' },
  fee: { type: 'currency', label: 'Fee', currencyConfig: { currencyMode: 'record', currencyField: 'contract.currency_code' } },
  // Follows the record the list hangs under, by the key the list never draws.
  share: { type: 'currency', label: 'Share', currencyConfig: { currencyMode: 'record', currencyField: 'account.currency_code' } },
};
const ROW: Record<string, unknown> = {
  id: 'i1', name: 'INV-1', account: 'a1', total: 276, budget: 50, currency_code: 'EUR', contract: 'c1', fee: 30, share: 7,
};
const CONTRACT = { id: 'c1', name: 'C-1', currency_code: 'GBP' };

type Read = { $select?: string[]; $expand?: string[] };

function source(fields: unknown = FIELDS) {
  const reads: Read[] = [];
  return {
    reads,
    getObjectSchema: vi.fn(async () => ({ name: OBJECT, fields })),
    find: vi.fn(async (object: string, params: Read) => {
      if (object !== OBJECT) return { data: [], total: 0 };
      reads.push(params);
      const row = Object.fromEntries(Object.entries(ROW).filter(([key]) => !params.$select || params.$select.includes(key)));
      if (row.contract && params.$expand?.includes('contract')) row.contract = CONTRACT;
      return { data: [row], total: 1 };
    }),
  };
}

const roles: RoleDefinition[] = [{ name: 'staff', label: 'Staff' }];
const denying = (...fields: string[]): ObjectPermissionConfig[] => [{
  object: OBJECT,
  roles: { staff: { actions: ['read'], fieldPermissions: fields.map((field) => ({ field, read: false })) } },
}];

function renderList(ds: ReturnType<typeof source>, columns: string[], denied: string[] = [], redactFields?: string[]) {
  return render(
    <LocalizationProvider value={{ locale: 'en-US', currency: 'USD' }}>
      <PermissionProvider roles={roles} permissions={denying(...denied)} userRoles={['staff']}>
        <RelatedList
          title="Invoices"
          type="table"
          api={OBJECT}
          objectName={OBJECT}
          referenceField="account"
          parentId="a1"
          columns={columns as never}
          redactFields={redactFields}
          dataSource={ds as never}
        />
      </PermissionProvider>
    </LocalizationProvider>,
  );
}

const cells = () => Array.from(document.querySelectorAll('tbody td')).map((td) => (td.textContent ?? '').replace(/\u00a0/g, ' ').trim());
const lastRead = (ds: ReturnType<typeof source>) => ds.reads[ds.reads.length - 1];

describe('related list: the currency of an amount it shows (objectstack#45222)', () => {
  it('asks for the currency field no column shows, and draws the sign', async () => {
    const ds = source();
    renderList(ds, ['name', 'total']);
    await waitFor(() => expect(cells()).toContain('€276.00'));
    expect(lastRead(ds).$select).toContain('currency_code');
  });

  it('asks for it too when the object lists its fields as an array', async () => {
    const ds = source(Object.entries(FIELDS).map(([name, def]) => ({ name, ...def })));
    renderList(ds, ['name', 'total']);
    await waitFor(() => expect(cells()).toContain('INV-1'));
    expect(lastRead(ds).$select).toContain('currency_code');
  });

  it('asks for no currency field when no shown amount reads one', async () => {
    const ds = source();
    renderList(ds, ['name', 'budget']);
    await waitFor(() => expect(cells()).toContain('$50.00'));
    expect(lastRead(ds).$select).not.toContain('currency_code');
    expect(lastRead(ds).$expand ?? []).not.toContain('contract');
  });

  it('a reader who may not read the currency field: never asked for, the amount without a sign', async () => {
    const ds = source();
    renderList(ds, ['name', 'total'], ['currency_code']);
    await waitFor(() => expect(cells()).toContain('276.00'));
    for (const read of ds.reads) expect(read.$select).not.toContain('currency_code');
  });

  it('a reader who may not read the amount: its currency field is not asked for', async () => {
    const ds = source();
    renderList(ds, ['name', 'total', 'fee'], ['total', 'fee']);
    await waitFor(() => expect(cells()).toContain('INV-1'));
    for (const read of ds.reads) {
      expect(read.$select).not.toContain('currency_code');
      expect(read.$expand ?? []).not.toContain('contract');
    }
  });

  it('a currency field the block redacts is not asked for', async () => {
    const ds = source();
    renderList(ds, ['name', 'total'], [], ['currency_code']);
    await waitFor(() => expect(cells()).toContain('276.00'));
    for (const read of ds.reads) expect(read.$select).not.toContain('currency_code');
  });

  it('an amount that follows another parent: that parent is asked for expanded', async () => {
    const ds = source();
    renderList(ds, ['name', 'fee']);
    await waitFor(() => expect(cells()).toContain('£30.00'));
    expect(lastRead(ds).$select).toContain('contract');
    expect(lastRead(ds).$expand).toContain('contract');
  });

  it('an amount that follows the record of the page: its key is still not asked for', async () => {
    const ds = source();
    renderList(ds, ['name', 'share']);
    await waitFor(() => expect(cells()).toContain('INV-1'));
    for (const read of ds.reads) {
      expect(read.$select).not.toContain('account');
      expect(read.$expand ?? []).not.toContain('account');
    }
  });
});
