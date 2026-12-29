/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The identity import's result step names what was not saved (objectstack#42798):
 * an added field, a position or the manager refused on a user who was imported,
 * and the columns the endpoint did not take. The wizard's own error list holds
 * failed rows only, so without this a refusal on an imported user was silent.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import React from 'react';
import type { ImportRecordsResult } from '@object-ui/types';
import { IdentityImportResultExtra } from '../IdentityImportPanels';
import { collectNotSaved, mergeIdentityBatchResults } from '../identityImport';

afterEach(() => cleanup());

type Batch = Parameters<typeof mergeIdentityBatchResults>[0][number];

const batch = (rows: Array<Record<string, unknown>>, ignoredColumns?: Array<{ column: string; rows: number }>): Batch => ({
  summary: { total: rows.length, created: rows.length, updated: 0, skipped: 0, errors: 0, dryRun: false, ...(ignoredColumns ? { ignoredColumns } : {}) },
  rows: rows as unknown as Batch['rows'],
});
const merge = (batches: Batch[]) => mergeIdentityBatchResults(
  batches,
  batches.map((b) => b.rows.map((r) => ({ email: `p${r.row}@acme.test` }))),
  { dryRun: false, writeMode: 'upsert' },
);
const created = { ok: true, action: 'created' };

describe('mergeIdentityBatchResults: what was not saved survives the merge', () => {
  it('keeps each row\'s outcomes under its renumbered row, and adds the ignored columns up', () => {
    const merged = merge([
      batch([{ row: 1, ...created, addedFields: [{ field: 'acme_badge', outcome: 'saved' }] }], [{ column: 'bogus', rows: 1 }]),
      batch([{ row: 1, ...created, positions: 'unreadable', manager: 'unresolved' }], [{ column: 'bogus', rows: 1 }, { column: 'banned', rows: 1 }]),
    ]);
    expect(merged.results).toEqual([
      expect.objectContaining({ row: 1, addedFields: [{ field: 'acme_badge', outcome: 'saved' }] }),
      expect.objectContaining({ row: 2, positions: 'unreadable', manager: 'unresolved' }),
    ]);
    expect(merged.ignoredColumns).toEqual([{ column: 'bogus', rows: 2 }, { column: 'banned', rows: 1 }]);
  });

  it('a server that reports none leaves the result without the key', () => {
    expect(merge([batch([{ row: 1, ...created }])])).not.toHaveProperty('ignoredColumns');
  });
});

describe('IdentityImportResultExtra: what the import did not save', () => {
  const result = merge([batch([
    { row: 1, ...created, addedFields: [
      { field: 'acme_badge', outcome: 'saved' },
      { field: 'acme_lock', outcome: 'refused', code: 'PERMISSION_DENIED' },
      { field: 'acme_code', outcome: 'refused', code: 'DUPLICATE_RECORD' },
      { field: 'acme_age', outcome: 'refused', code: 'VALIDATION_FAILED' },
    ] },
    { row: 2, ...created, manager: 'unresolved', positions: [
      { position: 'sales', outcome: 'assigned' },
      { position: 'ghost', outcome: 'unresolved' },
      { position: 'boss', outcome: 'refused', code: 'PERMISSION_DENIED' },
    ] },
    { row: 3, ...created, manager: 'linked', positions: [{ position: 'sales', outcome: 'already_assigned' }] },
    { row: 4, ...created, positions: 'unreadable' },
  ], [{ column: 'zz_stored', rows: 3 }])]);

  it('lists the imported users with a refused field, position or manager, and no other', () => {
    expect(collectNotSaved(result).map((e) => [e.row, e.identity, e.parts.map((p) => p.kind)])).toEqual([
      [1, 'p1@acme.test', ['fields']],
      [2, 'p2@acme.test', ['positions', 'manager']],
      [4, 'p4@acme.test', ['positions']],
    ]);
    render(<IdentityImportResultExtra serverResult={result} objectFields={{ acme_lock: { label: 'Lock' } }} />);
    const text = (row: number) => screen.getByTestId(`identity-import-not-saved-row-${row}`).textContent;
    // The label where the served object has one, and why; never a saved field.
    expect(text(1)).toContain(
      'Fields: Lock (you may not change it), acme_code (the value is already in use), acme_age (VALIDATION_FAILED)',
    );
    expect(text(1)).not.toContain('acme_badge');
    expect(text(2)).toContain('Positions: ghost (not found), boss (you may not change it)');
    expect(text(2)).toContain('Manager');
    expect(screen.queryByTestId('identity-import-not-saved-row-3')).toBeNull();
    expect(text(4)).toContain('Positions: the cell could not be read');
  });

  it('names a business unit that was not assigned, and each position not held in it (objectstack#44077)', () => {
    const east = { id: 'bu-1', code: 'E', name: 'East' };
    const units = merge([batch([
      { row: 1, ...created, businessUnit: { businessUnit: 'Sales', outcome: 'ambiguous' },
        positions: [{ position: 'boss', outcome: 'refused', cause: 'business_unit_not_assigned' }] },
      { row: 2, ...created, businessUnit: { businessUnit: 'Nowhere', outcome: 'unresolved' } },
      { row: 3, ...created, businessUnit: { outcome: 'unreadable' } },
      { row: 4, ...created, businessUnit: { businessUnit: 'E', outcome: 'refused', code: 'PERMISSION_DENIED' } },
      { row: 5, ...created, businessUnit: { businessUnit: 'E', outcome: 'assigned' }, positions: [
        { position: 'sales', outcome: 'assigned', businessUnit: east },
        { position: 'buyer', outcome: 'held_elsewhere', businessUnit: { id: 'bu-2', name: 'South' } },
        { position: 'clerk', outcome: 'already_assigned' },
      ] },
      { row: 6, ...created, businessUnit: { businessUnit: 'OLD', outcome: 'refused', code: 'VALIDATION_FAILED', cause: 'business_unit_switched_off' } },
      { row: 7, ...created, businessUnit: { businessUnit: 'E', outcome: 'already_assigned' },
        positions: [{ position: 'sales', outcome: 'already_assigned', businessUnit: east }] },
      { row: 8, ...created, positions: [{ position: 'sales', outcome: 'already_assigned' }] },
      { row: 9, ...created, businessUnit: { businessUnit: 'E', outcome: 'refused', cause: 'business_unit_membership_ended' } },
    ])]);
    render(<IdentityImportResultExtra serverResult={units} />);
    const text = (row: number) => screen.queryByTestId(`identity-import-not-saved-row-${row}`)?.textContent;
    expect(text(1)).toContain('Business Unit: Sales (several business units match)');
    expect(text(1)).toContain('Positions: boss (the business unit was not assigned)');
    expect(text(2)).toContain('Business Unit: Nowhere (not found)');
    expect(text(3)).toContain('Business Unit: the cell could not be read');
    expect(text(4)).toContain('Business Unit: E (you may not change it)');
    // Refused by a database that still has the key of one per person (objectstack#45334): what to run, then where it is held.
    expect(text(5)).toMatch(/Positions: buyer \(not added: [^()]*os migrate apply[^()]*: South\), clerk \(already held, with no business unit\)/);
    expect(text(5)).not.toContain('sales');
    expect(text(6)).toContain('Business Unit: OLD (the business unit is switched off)');
    expect(text(9)).toContain('Business Unit: E (the user was in it before and that membership has ended;');
    expect([text(7), text(8)]).toEqual([undefined, undefined]);
  });

  it('says of a position that its assignment has ended, starts later, or was stored before a later step failed (objectstack#46339)', () => {
    const dated = merge([batch([
      { row: 1, ...created, positions: [{ position: 'sales', outcome: 'refused', cause: 'position_assignment_ended', businessUnit: { id: 'bu-1' } }] },
      { row: 2, ...created, positions: [
        { position: 'sales', outcome: 'already_assigned', cause: 'position_assignment_not_started' },
        { position: 'buyer', outcome: 'assigned', cause: 'later_step_failed', code: 'DUPLICATE_RECORD' },
      ] },
      { row: 3, ...created, positions: [{ position: 'sales', outcome: 'already_assigned' }] },
      { row: 4, ...created, positions: [{ position: 'sales', outcome: 'held_elsewhere' }] },
    ])]);
    render(<IdentityImportResultExtra serverResult={dated} />);
    const text = (row: number) => screen.queryByTestId(`identity-import-not-saved-row-${row}`)?.textContent;
    expect(text(1)).toContain('Positions: sales (the user held it before and that assignment has ended; change its Valid Until date to give it again)');
    expect(text(2)).toContain('Positions: sales (already assigned, but it only starts on its Valid From date), '
      + 'buyer (the user holds it, but a later step failed after it was saved)');
    expect(text(3)).toBeUndefined();
    expect(text(4)).toMatch(/sales \(not added: .*os migrate apply.*with no business unit, has ended\)/);
    expect(text(4)).not.toContain('another');
  });

  it('names each column nothing took, with its rows, by its label where the object serves one', () => {
    render(<IdentityImportResultExtra serverResult={result} objectFields={{ zz_stored: { label: 'Stored' } }} />);
    expect(screen.getByTestId('identity-import-ignored-column-zz_stored').textContent).toBe('Stored3');
  });

  it('nothing to say renders nothing', () => {
    const quiet = merge([batch([{ row: 1, ...created }])]) as ImportRecordsResult;
    const { container } = render(<IdentityImportResultExtra serverResult={quiet} />);
    expect(container.innerHTML).toBe('');
  });
});
