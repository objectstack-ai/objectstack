// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate meta --from 19.0` lists each line grid that loses the total 19.0
 * guessed (#42738). Held through the chain the command replays: the list
 * exists exactly when the run carries the semantic notice, it is read off the
 * migrated stack (so a total 19.0 declared on the child is no loss), and the
 * report prints it before the notices.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
// The source reach pays its first loads during collection, never inside a
// case's clocked window (check-test-source-alias, "The source reach").
import '@objectstack/metadata-protocol';
import '@objectstack/service-datasource';
import '@objectstack/driver-turso';
import '@objectstack/driver-sql';
import '@objectstack/platform-objects/plugin';
import '@objectstack/service-automation';
import '@objectstack/service-storage';
import '@objectstack/plugin-security';
import '@objectstack/rest';
import '@objectstack/metadata';
import '@objectstack/plugin-hono-server';
import '@objectstack/service-settings';
import '@objectstack/cloud-connection';

import { lostGridTotals } from '../../utils/lost-grid-totals.js';
import { applyMetaMigrationsToPackages, printMigrationReport } from './meta.js';

const ENTRY = 'inline-grid-total-only-where-declared';
const FROM_19_0 = { major: 19, minor: 0, patch: 0 };

/** The 19.0.0 invoice app; `fk` is what the child's relationship field declares beside the reference. */
const invoiceApp = (fk: Record<string, unknown> = {}): Record<string, unknown> => ({
  objects: [
    {
      name: 'invoice',
      label: 'Invoice',
      sharingModel: 'private',
      fields: { name: { type: 'text', label: 'Name' }, tax_rate: { type: 'percent', label: 'Tax rate' } },
      fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'invoice_line' }],
    },
    {
      name: 'invoice_line',
      label: 'Invoice line',
      sharingModel: 'controlled_by_parent',
      fields: {
        invoice: { type: 'master_detail', label: 'Invoice', reference: 'invoice', ...fk },
        quantity: { type: 'number', label: 'Quantity' },
        amount: { type: 'currency', label: 'Amount' },
      },
    },
  ],
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the grids a run lists', () => {
  it('lists a guessed total from 19.0, and from 18', () => {
    for (const from of [FROM_19_0, 18] as const) {
      const result = applyMetaMigrationsToPackages(invoiceApp(), from, 19);
      expect(result.todos.map((todo) => todo.id)).toContain(ENTRY);
      expect(lostGridTotals(result).map(({ at, formColumn, recordPageColumn, taxBlock }) => [at, formColumn, recordPageColumn, taxBlock])).toEqual([
        ['objects[0].fieldGroups[0]', 'amount', 'amount', true],
      ]);
    }
  });

  it('lists nothing where 19.0 declared the total on the child: the chain moves it to the group', () => {
    expect(lostGridTotals(applyMetaMigrationsToPackages(invoiceApp({ inlineAmountField: 'amount' }), FROM_19_0, 19))).toEqual([]);
  });

  it('lists nothing on a run that does not reach the change', () => {
    expect(lostGridTotals(applyMetaMigrationsToPackages(invoiceApp(), 17, 18))).toEqual([]);
    expect(lostGridTotals(applyMetaMigrationsToPackages(invoiceApp(), 19, 19))).toEqual([]);
  });
});

describe('the human report', () => {
  it('prints the grids before the semantic notices', () => {
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => { lines.push(args.map(String).join(' ')); });
    const normalized = invoiceApp();
    const result = applyMetaMigrationsToPackages(normalized, FROM_19_0, 19);
    printMigrationReport({
      result,
      normalized,
      schemaValid: true,
      refusals: [],
      dataMigrations: [],
      step: false,
      all: false,
      elapsed: '0ms',
      lostGridTotals: lostGridTotals(result),
    });
    const text = lines.join('\n');
    const list = text.indexOf('1 line grid(s) that lose their total');
    const notices = text.indexOf('manual change(s) require your judgment');
    expect(list).toBeGreaterThan(-1);
    expect(notices).toBeGreaterThan(list);
    // The notice itself, which says what a kept total is written as.
    expect(text.slice(notices)).toContain('To keep the total, write `amountField` on that field group');
  });
});
