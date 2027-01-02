// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39681 — the install note, the clear and the sample-data count
 * agree. Measured on HotCRM 7.1.0 into an empty database: the answer said
 * `inserted: 486, skipped: 1`, the note claimed 486 sample records and
 * explained the skipped one as "already here, or deleted after an earlier
 * load", while the clear and the count said 482. The 4 were `sys_activity`
 * timeline pointers, a platform object the package does not define.
 */

import { describe, expect, it } from 'vitest';
import { sampleDataOutcome, sampleRecordsLoaded } from '../sampleDataNotice';
import type { LocalInstallSeeded } from '../marketplaceApi';

const tally = (object: string, inPackage: boolean, o: Partial<{ inserted: number; updated: number; existing: number; withdrawn: number; heldBack: number; noRowToUpdate: number }> = {}) => ({
  object, inPackage, inserted: 0, updated: 0, existing: 0, withdrawn: 0, noRowToUpdate: 0, errors: 0, ...o,
});

const HOTCRM: LocalInstallSeeded = {
  mode: 'inline', inserted: 486, updated: 0, skipped: 1, errors: 0,
  objects: [
    tally('crm_account', true, { inserted: 300 }),
    tally('crm_sales_order', true, { inserted: 182, noRowToUpdate: 1 }),
    tally('sys_activity', false, { inserted: 4 }),
  ],
};

describe('with the per-object report', () => {
  it('the sample records are the package\'s own objects\' rows, the number the clear counts', () => {
    expect(sampleRecordsLoaded({ seeded: HOTCRM })).toBe(482);
  });

  it('the note writes the package\'s rows, names the other writes and the update that found no record, and keeps nothing', () => {
    expect(sampleDataOutcome({ seeded: HOTCRM })).toEqual({
      written: 482,
      kept: 0,
      heldBack: 0,
      outside: [{ object: 'sys_activity', count: 4 }],
      noRowToUpdate: [{ object: 'crm_sales_order', count: 1 }],
      problems: 0,
      details: [],
    });
  });

  it('a reinstall over live sample data: the rows already there are kept, and still counted as in place', () => {
    const seeded: LocalInstallSeeded = {
      mode: 'inline', inserted: 0, updated: 0, skipped: 5,
      objects: [tally('crm_account', true, { existing: 3, withdrawn: 2 })],
    };
    expect(sampleRecordsLoaded({ seeded })).toBe(3);
    expect(sampleDataOutcome({ seeded })).toMatchObject({ written: 0, kept: 5, outside: [], noRowToUpdate: [] });
  });
});

describe('rows held back because the sample data was removed (objectstack#48121)', () => {
  it('are neither kept nor in place, and alone are still said', () => {
    const seeded: LocalInstallSeeded = {
      mode: 'inline', inserted: 0, updated: 0, skipped: 5,
      objects: [tally('crm_account', true, { heldBack: 5 }), tally('sys_activity', false, { heldBack: 2 })],
    };
    expect(sampleRecordsLoaded({ seeded })).toBeNull();
    expect(sampleDataOutcome({ seeded })).toMatchObject({ written: 0, kept: 0, heldBack: 5 });
  });
});

describe('rows the app needs, which are no sample data (objectstack#48059)', () => {
  const needed = { ...tally('erp_setting', true, { inserted: 2, existing: 1 }), sample: false as const };

  it('are in neither number', () => {
    const seeded: LocalInstallSeeded = { mode: 'inline', inserted: 5, updated: 0, skipped: 1, objects: [needed, tally('erp_product', true, { inserted: 3 })] };
    expect(sampleRecordsLoaded({ seeded })).toBe(3);
    expect(sampleDataOutcome({ seeded })).toMatchObject({ written: 3, kept: 0 });
  });

  it('alone leave nothing to say about sample data', () => {
    const seeded: LocalInstallSeeded = { mode: 'inline', inserted: 2, updated: 0, skipped: 1, objects: [needed] };
    expect(sampleRecordsLoaded({ seeded })).toBeNull();
    expect(sampleDataOutcome({ seeded })).toBeNull();
  });
});

describe('CONTROL: an older runtime sends no per-object report', () => {
  it('reads the run\'s totals as before', () => {
    const seeded: LocalInstallSeeded = { mode: 'inline', inserted: 486, updated: 0, skipped: 1 };
    expect(sampleRecordsLoaded({ seeded })).toBe(487);
    expect(sampleDataOutcome({ seeded })).toEqual({ written: 486, kept: 1, heldBack: 0, outside: [], noRowToUpdate: [], problems: 0, details: [] });
  });
});
