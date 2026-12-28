// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0019 R3, #40399] The prior values and the readings
 * (`sys_approval_request.prior_values_json`) are served "as the snapshot is".
 * Two seams of this package named the snapshot column alone; each is pinned
 * here for the column beside it:
 *
 *  - **the generic door's query guard** (`payload-predicate-guard.ts`): a
 *    reader withheld a subject field who filters, sorts or groups by the
 *    column is refused, with the same `code` and `status` as a query over the
 *    snapshot, and a reader served every field is let through; a query over
 *    the prior values follows the same withholding rule as their serving: a
 *    non-system reader with no field answer is refused it;
 *  - **the service door's narrowing** (`ApprovalDisplay.redactPayloads`, which
 *    `listRequests` and `getRequest` call): the readings on a served row are
 *    narrowed by the same answer the snapshot on that row is narrowed by.
 *
 * The audit plugin's side copies are pinned in its own
 * `side-copy-columns.test.ts`.
 *
 * ⚠️ Disclosure discipline: no test title states a value.
 */

import { describe, it, expect } from 'vitest';
import type { ApprovalRequestRow } from '@objectstack/spec/contracts';
import {
  SNAPSHOT_COLUMNS,
  bindSnapshotPredicateGuard,
  namedSnapshotColumn,
  namedSnapshotColumns,
} from './payload-predicate-guard.js';
import { HELD_READINGS_COLUMN } from './payload-redaction-middleware.js';
import { ApprovalDisplay } from './approval-service/approval-display.js';
import { rowFromRequest } from './approval-service/rows.js';

const REQUEST_OBJECT = 'sys_approval_request';
const SUBJECT = 'company';
const SUBJECT_FIELDS = ['id', 'name', 'discount', 'credit_limit', 'salary_band'];
/** What a restricted reader is served on the subject. */
const READABLE = ['id', 'name', 'discount'];
const WITHHELD = ['credit_limit', 'salary_band'];

const RESTRICTED = { userId: 'u_40399_restricted', positions: ['org_member'] };
const FULL = { userId: 'u_40399_full', positions: ['org_member'] };

const security = {
  async getReadableFields(object: string, context?: any) {
    if (object !== SUBJECT) return undefined;
    if (context?.userId === RESTRICTED.userId) return READABLE;
    return SUBJECT_FIELDS;
  },
  async getQueryableFields(object: string, context?: any) {
    return security.getReadableFields(object, context);
  },
};

/** The guard as `ApprovalsServicePlugin.start` mounts it, on a stand-in engine. */
function mountGuard(source: () => unknown = () => security) {
  const registered: Array<(opCtx: any, next: () => Promise<void>) => Promise<void>> = [];
  bindSnapshotPredicateGuard(
    {
      registerMiddleware: (fn: any) => { registered.push(fn); },
      registry: { getAllObjects: () => [{ name: SUBJECT }] },
    } as any,
    source as any,
  );
  expect(registered).toHaveLength(1);
  return async (operation: string, ast: Record<string, unknown>, context: unknown) => {
    let passed = false;
    let thrown: any = null;
    try {
      await registered[0]({ operation, object: REQUEST_OBJECT, ast, context }, async () => { passed = true; });
    } catch (err) {
      thrown = err;
    }
    return { passed, thrown };
  };
}

describe('#40399 the generic door\'s query guard covers the prior values column as it covers the snapshot', () => {
  it('the guarded columns are the snapshot and the prior values column', () => {
    expect([...SNAPSHOT_COLUMNS]).toEqual(['payload_json', HELD_READINGS_COLUMN]);
    expect(namedSnapshotColumn({ where: { prior_values_json: { $contains: 'x' } } })).toEqual({ aggregate: false, predicate: true });
    expect(namedSnapshotColumn({ orderBy: [{ field: 'prior_values_json' }] }).predicate).toBe(true);
    expect(namedSnapshotColumn({ groupBy: ['prior_values_json'] }).aggregate).toBe(true);
    expect(namedSnapshotColumns({ where: { status: 'pending', prior_values_json: 'x' }, orderBy: [{ field: 'payload_json' }] }))
      .toEqual(['payload_json', 'prior_values_json']);
  });

  const probes: Array<[string, string, (column: string) => Record<string, unknown>]> = [
    ['where', 'find', (column) => ({ where: { object_name: SUBJECT, [column]: { $contains: 'L7' } } })],
    ['where, no subject pinned', 'find', (column) => ({ where: { [column]: { $contains: 'L7' } } })],
    ['sort', 'find', (column) => ({ where: { object_name: SUBJECT }, orderBy: [{ field: column, order: 'asc' }] })],
    ['group', 'aggregate', (column) => ({
      where: { object_name: SUBJECT }, groupBy: [column], aggregations: [{ function: 'count', alias: 'n' }],
    })],
  ];

  for (const [role, operation, ast] of probes) {
    it(`a withheld reader's ${role} on the prior values column is refused with the snapshot's code and status`, async () => {
      const guard = mountGuard();
      const onSnapshot = await guard(operation, ast('payload_json'), RESTRICTED);
      const onHeld = await guard(operation, ast(HELD_READINGS_COLUMN), RESTRICTED);
      expect(onSnapshot.passed).toBe(false);
      expect(onHeld.passed, 'the query over the prior values column was answered').toBe(false);
      expect(onHeld.thrown).not.toBeNull();
      expect(onHeld.thrown.code).toBe('PERMISSION_DENIED');
      expect(onHeld.thrown.status).toBe(403);
      expect({ code: onHeld.thrown.code, status: onHeld.thrown.status, statusCode: onHeld.thrown.statusCode, reason: onHeld.thrown.details.reason })
        .toEqual({ code: onSnapshot.thrown.code, status: onSnapshot.thrown.status, statusCode: onSnapshot.thrown.statusCode, reason: onSnapshot.thrown.details.reason });
      // The refusal names the column the query named, and no subject field.
      expect(onHeld.thrown.fields).toEqual([HELD_READINGS_COLUMN]);
      for (const name of WITHHELD) expect(String(onHeld.thrown.message)).not.toContain(name);
    });

    it(`a reader served every subject field may ${role} on the prior values column`, async () => {
      const guard = mountGuard();
      const out = await guard(operation, ast(HELD_READINGS_COLUMN), FULL);
      expect(out.thrown).toBeNull();
      expect(out.passed).toBe(true);
    });
  }

  it('a system read is not judged', async () => {
    const guard = mountGuard();
    const out = await guard('find', { where: { prior_values_json: { $contains: 'L7' } } }, { isSystem: true });
    expect(out.passed).toBe(true);
  });
});

describe('#40399 queries over the prior values follow the same withholding rule when no field answer can be had', () => {
  /** `installed`: a field-visibility source is installed (it can be asked), and has no answer. */
  const noAnswer: Array<[string, () => unknown, boolean]> = [
    ['no field-visibility source is wired', () => undefined, false],
    ['the field-visibility source has no read answer', () => ({}), false],
    ['the field answer is undefined', () => ({
      async getReadableFields() { return undefined; },
      async getQueryableFields() { return undefined; },
    }), true],
    ['the field answer throws', () => ({
      async getReadableFields() { throw new Error('field visibility unavailable'); },
      async getQueryableFields() { throw new Error('field visibility unavailable'); },
    }), true],
  ];
  const probes: Array<[string, string, (column: string) => Record<string, unknown>]> = [
    ['where', 'find', (column) => ({ where: { object_name: SUBJECT, [column]: { $contains: 'L7' } } })],
    ['where, no subject pinned', 'find', (column) => ({ where: { [column]: { $contains: 'L7' } } })],
    ['count', 'count', (column) => ({ where: { [column]: { $contains: 'L7' } } })],
    ['sort', 'find', (column) => ({ where: { object_name: SUBJECT }, orderBy: [{ field: column, order: 'asc' }] })],
    ['group key', 'aggregate', (column) => ({
      where: { object_name: SUBJECT }, groupBy: [column], aggregations: [{ function: 'count', alias: 'n' }],
    })],
    ['group key, no subject pinned', 'aggregate', (column) => ({
      groupBy: [column], aggregations: [{ function: 'count', alias: 'n' }],
    })],
  ];

  for (const [tier, source, installed] of noAnswer) {
    for (const [role, operation, ast] of probes) {
      it(`${tier}: a non-system ${role} on the prior values column is refused`, async () => {
        const guard = mountGuard(source);
        const out = await guard(operation, ast(HELD_READINGS_COLUMN), RESTRICTED);
        expect(out.passed, 'the query over the prior values column was answered').toBe(false);
        expect(out.thrown).not.toBeNull();
        expect(out.thrown.code).toBe('PERMISSION_DENIED');
        expect(out.thrown.status).toBe(403);
        expect(out.thrown.fields).toEqual([HELD_READINGS_COLUMN]);
      });

      if (installed) {
        it(`${tier}: the same ${role} on the snapshot column alone is refused, as its serving withholds it`, async () => {
          const guard = mountGuard(source);
          const out = await guard(operation, ast('payload_json'), RESTRICTED);
          expect(out.passed, 'the query over the snapshot column was answered').toBe(false);
          expect(out.thrown).not.toBeNull();
          expect(out.thrown.code).toBe('PERMISSION_DENIED');
          expect(out.thrown.status).toBe(403);
          expect(out.thrown.fields).toEqual(['payload_json']);
        });
      } else {
        it(`${tier}: the same ${role} on the snapshot column alone is admitted, as its serving is whole`, async () => {
          const guard = mountGuard(source);
          const out = await guard(operation, ast('payload_json'), RESTRICTED);
          expect(out.thrown).toBeNull();
          expect(out.passed).toBe(true);
        });
      }

      it(`${tier}: a system reader's ${role} on the prior values column is admitted`, async () => {
        const guard = mountGuard(source);
        const out = await guard(operation, ast(HELD_READINGS_COLUMN), { isSystem: true });
        expect(out.thrown).toBeNull();
        expect(out.passed).toBe(true);
      });
    }

    it(`${tier}: a query naming both columns is refused, naming both`, async () => {
      const guard = mountGuard(source);
      const out = await guard('find', {
        where: { payload_json: { $contains: 'L7' } }, orderBy: [{ field: HELD_READINGS_COLUMN, order: 'asc' }],
      }, RESTRICTED);
      expect(out.passed).toBe(false);
      expect(out.thrown.code).toBe('PERMISSION_DENIED');
      expect(out.thrown.status).toBe(403);
      expect(out.thrown.fields).toEqual(['payload_json', HELD_READINGS_COLUMN]);
    });
  }
});

/** The service door's narrowing, as `listRequests` / `getRequest` run it. */
function display(source: () => unknown = () => security) {
  return new ApprovalDisplay({
    engine: {} as any,
    systemContext: { isSystem: true } as any,
    fieldVisibility: source,
    tenancyPosture: () => undefined,
    objectReadAdmission: () => undefined,
  } as any);
}

const PRIOR = { discount: 20, credit_limit: 5000 };
const OPENING = { id: 'co_1', name: 'Acme', discount: 25, credit_limit: 9000, salary_band: 'L7' };
const SEND_BACK = { id: 'co_1', name: 'Acme', discount: 25, credit_limit: 9000, salary_band: 'L8' };
const SNAPSHOT = { id: 'co_1', name: 'Acme', discount: 25, credit_limit: 9000, salary_band: 'L7' };

const stored = (held: unknown, snapshot: unknown = SNAPSHOT) => ({
  id: 'req_40399',
  object_name: SUBJECT,
  record_id: 'co_1',
  process_name: 'flow:discount_review',
  status: 'pending',
  payload_json: snapshot === null ? null : JSON.stringify(snapshot),
  prior_values_json: held === undefined ? null : JSON.stringify(held),
});

async function served(rows: ApprovalRequestRow[], context: unknown, source?: () => unknown) {
  const d = display(source);
  const answer = await d.servedSubjectFields(rows, context as any);
  d.redactPayloads(rows, answer, context as any);
  return rows;
}

describe('#40399 the service door narrows the readings with the snapshot, by one answer', () => {
  it('a restricted reader is served the readings without the withheld fields, as the snapshot is', async () => {
    const [row] = await served([rowFromRequest(stored({ prior_values: PRIOR, prior_values_from_send_back: ['credit_limit'], opening_reading: OPENING, send_back_reading: SEND_BACK }))], RESTRICTED);
    for (const key of ['prior_values', 'prior_values_from_send_back', 'opening_reading', 'send_back_reading'] as const) {
      for (const name of WITHHELD) expect(JSON.stringify(row[key])).not.toContain(name);
    }
    expect(row.prior_values).toEqual({ discount: 20 });
    expect(row.opening_reading).toEqual({ id: 'co_1', name: 'Acme', discount: 25 });
    expect(row.send_back_reading).toEqual({ id: 'co_1', name: 'Acme', discount: 25 });
    expect(Object.keys(row.opening_reading!).sort()).toEqual(Object.keys(row.payload as object).sort());
  });

  it('a reader served every field is served the readings whole', async () => {
    const [row] = await served([rowFromRequest(stored({ prior_values: PRIOR, prior_values_from_send_back: ['credit_limit'], opening_reading: OPENING, send_back_reading: SEND_BACK }))], FULL);
    expect(row.prior_values).toEqual(PRIOR);
    expect(row.opening_reading).toEqual(OPENING);
    expect(row.send_back_reading).toEqual(SEND_BACK);
  });

  it('narrows the readings on a row without a snapshot, and keeps "holds none" and "not recorded" apart', async () => {
    const [noSnapshot, holdsNone, notRecorded] = await served([
      rowFromRequest(stored({ prior_values: PRIOR, opening_reading: OPENING }, null)),
      rowFromRequest(stored({ prior_values: null, opening_reading: OPENING })),
      rowFromRequest(stored(undefined)),
    ], RESTRICTED);
    expect(noSnapshot.prior_values).toEqual({ discount: 20 });
    expect(noSnapshot.opening_reading).not.toHaveProperty('salary_band');
    expect(holdsNone).toHaveProperty('prior_values', null);
    expect(holdsNone.opening_reading).toEqual({ id: 'co_1', name: 'Acme', discount: 25 });
    expect(holdsNone).not.toHaveProperty('send_back_reading');
    for (const key of ['prior_values', 'prior_values_from_send_back', 'opening_reading', 'send_back_reading']) expect(notRecorded).not.toHaveProperty(key);
  });

  const unavailable: Array<[string, () => unknown]> = [
    ['the field answer throws', () => ({
      async getReadableFields() { throw new Error('field visibility unavailable'); },
      async getQueryableFields() { return undefined; },
    })],
    ['the field answer is undefined', () => ({
      async getReadableFields() { return undefined; },
      async getQueryableFields() { return undefined; },
    })],
  ];

  for (const [how, source] of unavailable) {
    it(`prior values are withheld whenever the reader's field answer is unavailable: ${how}`, async () => {
      const [row] = await served(
        [rowFromRequest(stored({ prior_values: PRIOR, prior_values_from_send_back: ['credit_limit'], opening_reading: OPENING, send_back_reading: SEND_BACK }))],
        RESTRICTED,
        source,
      );
      for (const key of ['prior_values', 'prior_values_from_send_back', 'opening_reading', 'send_back_reading']) expect(row).not.toHaveProperty(key);
      expect(row.id).toBe('req_40399');
    });

    it(`a system reader is served the readings whole whatever the field answer: ${how}`, async () => {
      const [row] = await served(
        [rowFromRequest(stored({ prior_values: PRIOR, prior_values_from_send_back: ['credit_limit'], opening_reading: OPENING, send_back_reading: SEND_BACK }))],
        { isSystem: true },
        source,
      );
      expect(row.prior_values).toEqual(PRIOR);
      expect(row.opening_reading).toEqual(OPENING);
      expect(row.send_back_reading).toEqual(SEND_BACK);
    });
  }
});

describe('the service door withholds the snapshot where a field-visibility source is installed and has no answer for the reader', () => {
  const HELD = { prior_values: PRIOR, prior_values_from_send_back: ['credit_limit'], opening_reading: OPENING, send_back_reading: SEND_BACK };
  const READINGS = ['prior_values', 'prior_values_from_send_back', 'opening_reading', 'send_back_reading'] as const;
  /** A source is installed, and has no answer for the reader. */
  const installedNoAnswer: Array<[string, () => unknown]> = [
    ['the field answer is undefined', () => ({
      async getReadableFields() { return undefined; },
      async getQueryableFields() { return undefined; },
    })],
    ['the field answer throws', () => ({
      async getReadableFields() { throw new Error('field visibility unavailable'); },
      async getQueryableFields() { throw new Error('field visibility unavailable'); },
    })],
  ];
  /** No source is installed: nothing narrows a direct read of the record either. */
  const noSource: Array<[string, () => unknown]> = [
    ['no field-visibility source is wired', () => undefined],
    ['the field-visibility source has no read answer', () => ({})],
  ];

  for (const [how, source] of installedNoAnswer) {
    it(`${how}: a non-system reader is served no snapshot and no reading, and is told the values are unavailable`, async () => {
      const [row] = await served([rowFromRequest(stored(HELD))], RESTRICTED, source);
      expect(row).not.toHaveProperty('payload');
      for (const key of READINGS) expect(row).not.toHaveProperty(key);
      expect(row.payload_withheld).toBe(true);
      // The request itself is still served.
      expect(row.id).toBe('req_40399');
      expect(row.object_name).toBe(SUBJECT);
    });

    it(`${how}: a system reader is served the snapshot and the readings whole, with no sign`, async () => {
      const [row] = await served([rowFromRequest(stored(HELD))], { isSystem: true }, source);
      expect(row.payload).toEqual(SNAPSHOT);
      expect(row.prior_values).toEqual(PRIOR);
      expect(row).not.toHaveProperty('payload_withheld');
    });
  }

  it('a request naming no subject object is served no snapshot where a source is installed, with the sign', async () => {
    const [row] = await served([rowFromRequest({ ...stored(HELD), object_name: '' })], RESTRICTED);
    expect(row).not.toHaveProperty('payload');
    for (const key of READINGS) expect(row).not.toHaveProperty(key);
    expect(row.payload_withheld).toBe(true);
  });

  for (const [how, source] of noSource) {
    it(`${how}: the snapshot is served whole, with no sign, and the readings are withheld as before`, async () => {
      const [row] = await served([rowFromRequest(stored(HELD))], RESTRICTED, source);
      expect(row.payload).toEqual(SNAPSHOT);
      expect(row).not.toHaveProperty('payload_withheld');
      for (const key of READINGS) expect(row).not.toHaveProperty(key);
    });
  }

  it('control: a reader with an answer is served the snapshot narrowed, with no sign', async () => {
    const [row] = await served([rowFromRequest(stored(HELD))], RESTRICTED);
    expect(row.payload).toEqual({ id: 'co_1', name: 'Acme', discount: 25 });
    expect(row).not.toHaveProperty('payload_withheld');
  });
});
