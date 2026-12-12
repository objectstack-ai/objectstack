// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#32442] `side-copy-columns.ts`: the listed columns are omitted from every
 * ledger copy, by the writer and by the at-rest rewrite's two planners.
 */

import { describe, it, expect } from 'vitest';
import { SIDE_COPY_COLUMNS, SIDE_COPY_OBJECTS, omitSideCopyFromCopy, sideCopyColumnsOf } from './side-copy-columns.js';
import { planSideCopyActivityRowPatch, planSideCopyAuditRowPatch } from './side-copy-migration.js';
import { reachesSideCopy } from './parent-field-query-guard.js';
import { redactAuditLogRows } from './audit-log-field-redaction.js';

const REQUEST = 'sys_approval_request';
const SNAPSHOT = JSON.stringify({ name: 'INV-1', cost_code: 'SYNTH-SIDE-COPY-58' });

describe('[#32442] the side-copy list', () => {
  it('names exactly the request snapshot column and the prior values column beside it (#40399), and reads an inherited name as unlisted', () => {
    expect([...SIDE_COPY_COLUMNS.entries()]).toEqual([[REQUEST, ['payload_json', 'prior_values_json']]]);
    expect(SIDE_COPY_OBJECTS).toEqual([REQUEST]);
    for (const name of ['constructor', '__proto__', 'toString', 'crm_note', 42, undefined]) {
      expect(sideCopyColumnsOf(name)).toEqual([]);
    }
  });

  it('omits the listed column in place, once', () => {
    const copy: Record<string, unknown> = { status: 'pending', payload_json: SNAPSHOT };
    expect(omitSideCopyFromCopy(REQUEST, copy)).toBe(true);
    expect(copy).toEqual({ status: 'pending' });
    expect(omitSideCopyFromCopy(REQUEST, copy)).toBe(false);
    const other: Record<string, unknown> = { payload_json: 'kept' };
    expect(omitSideCopyFromCopy('crm_note', other)).toBe(false);
    expect(other).toEqual({ payload_json: 'kept' });
  });
});

describe('[#32442] the at-rest rewrite plans', () => {
  it('rewrites both audit snapshots of a listed object and nothing else, idempotently', () => {
    const row = {
      object_name: REQUEST,
      old_value: JSON.stringify({ status: 'pending', payload_json: SNAPSHOT }),
      new_value: JSON.stringify({ status: 'approved', payload_json: SNAPSHOT }),
    };
    const patch = planSideCopyAuditRowPatch(row)!;
    expect(JSON.parse(patch.old_value as string)).toEqual({ status: 'pending' });
    expect(JSON.parse(patch.new_value as string)).toEqual({ status: 'approved' });
    expect(planSideCopyAuditRowPatch({ ...row, ...patch })).toBeNull();
    expect(planSideCopyAuditRowPatch({ ...row, object_name: 'crm_note' })).toBeNull();
  });

  it('rewrites both halves of an activity pair, keeping every other key', () => {
    const row = {
      object_name: REQUEST,
      metadata: JSON.stringify({ old: null, new: { status: 'pending', payload_json: SNAPSHOT }, kind: 'created' }),
    };
    const patch = planSideCopyActivityRowPatch(row)!;
    expect(JSON.parse(patch.metadata as string)).toEqual({ old: null, new: { status: 'pending' }, kind: 'created' });
    expect(planSideCopyActivityRowPatch({ ...row, ...patch })).toBeNull();
  });
});

describe('[#32442] a query pinned to a listed parent and naming a carrier column reaches every object', () => {
  const named = (predicate: string[], aggregate: string[] = []) => ({ predicate, aggregate });

  it('on the activity stream and on the ledger', () => {
    expect(reachesSideCopy('sys_activity', REQUEST, named(['metadata']))).toBe(true);
    expect(reachesSideCopy('sys_activity', REQUEST, named([], ['metadata']))).toBe(true);
    expect(reachesSideCopy('sys_audit_log', REQUEST, named(['new_value', 'object_name']))).toBe(true);
  });

  it('not for another parent, no parent (already asked of every object), or a column that carries no copy', () => {
    expect(reachesSideCopy('sys_activity', 'crm_note', named(['metadata']))).toBe(false);
    expect(reachesSideCopy('sys_activity', null, named(['metadata']))).toBe(false);
    expect(reachesSideCopy('sys_activity', REQUEST, named(['summary']))).toBe(false);
    expect(reachesSideCopy('sys_comment', REQUEST, named(['metadata']))).toBe(false);
  });
});

describe('[#32442] the ledger redaction drops the listed column from a copy at rest', () => {
  it('for a reader served every request field, and for one with no security answer', async () => {
    const all = { getReadableFields: async () => ['status', 'payload_json'], getQueryableFields: async () => ['status', 'payload_json'] };
    for (const security of [all, undefined]) {
      const row: Record<string, unknown> = {
        action: 'update',
        object_name: REQUEST,
        old_value: JSON.stringify({ status: 'pending', payload_json: SNAPSHOT }),
        new_value: JSON.stringify({ status: 'approved', payload_json: SNAPSHOT }),
      };
      await redactAuditLogRows([row], security, { userId: 'u_reader' });
      expect(JSON.parse(row.old_value as string)).toEqual({ status: 'pending' });
      expect(JSON.parse(row.new_value as string)).toEqual({ status: 'approved' });
    }
  });
});


describe('[#40399] the prior values column beside the snapshot is omitted from every copy as the snapshot is', () => {
  // ADR-0019 R3: `prior_values_json` holds the same subject record's field
  // values (the prior values, the reading as the request opened, the reading
  // as it was sent back), narrowed per reader on the request row.
  const HELD = JSON.stringify({ prior_values: { discount: 20 }, opening_reading: { cost_code: 'SYNTH-SIDE-COPY-40399' } });
  const requestRow = (status: string) => ({ status, payload_json: SNAPSHOT, prior_values_json: HELD });

  it('the writer\'s helper omits both columns from a copy, keeping every other key', () => {
    const copy: Record<string, unknown> = requestRow('pending');
    expect(omitSideCopyFromCopy(REQUEST, copy)).toBe(true);
    expect(copy).toEqual({ status: 'pending' });
    const held: Record<string, unknown> = { status: 'pending', prior_values_json: HELD };
    expect(omitSideCopyFromCopy(REQUEST, held)).toBe(true);
    expect(held).toEqual({ status: 'pending' });
  });

  it('the at-rest rewrite removes it from both audit snapshots and both activity halves', () => {
    const audit = planSideCopyAuditRowPatch({
      object_name: REQUEST,
      old_value: JSON.stringify(requestRow('pending')),
      new_value: JSON.stringify(requestRow('approved')),
    })!;
    expect(JSON.parse(audit.old_value as string)).toEqual({ status: 'pending' });
    expect(JSON.parse(audit.new_value as string)).toEqual({ status: 'approved' });
    const activity = planSideCopyActivityRowPatch({
      object_name: REQUEST,
      metadata: JSON.stringify({ old: requestRow('pending'), new: requestRow('approved') }),
    })!;
    expect(JSON.parse(activity.metadata as string)).toEqual({ old: { status: 'pending' }, new: { status: 'approved' } });
  });

  it('the ledger redaction drops it from a copy at rest, for a reader served every request field', async () => {
    const all = {
      getReadableFields: async () => ['status', 'payload_json', 'prior_values_json'],
      getQueryableFields: async () => ['status', 'payload_json', 'prior_values_json'],
    };
    const row: Record<string, unknown> = {
      action: 'update',
      object_name: REQUEST,
      old_value: JSON.stringify(requestRow('pending')),
      new_value: JSON.stringify(requestRow('approved')),
    };
    await redactAuditLogRows([row], all, { userId: 'u_reader' });
    expect(JSON.parse(row.old_value as string)).toEqual({ status: 'pending' });
    expect(JSON.parse(row.new_value as string)).toEqual({ status: 'approved' });
    expect(JSON.stringify(row)).not.toContain('SYNTH-SIDE-COPY-40399');
  });
});
