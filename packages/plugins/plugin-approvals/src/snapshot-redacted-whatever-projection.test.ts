// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The rule: an approval request's value-bearing snapshot columns are served
 * under the reader's field-level redaction on every read of the generic data
 * door, whatever columns the read projects.
 *
 * Pinned here for the snapshot column (`payload_json`) through the registered
 * middleware, driven as the engine drives it: the projection is on
 * `ast.fields` before `next()`, and the stand-in driver answers only the
 * projected columns. Controls beside each rule: a reader served every field
 * is served the column whole, a system read is unchanged, and the prior
 * values column beside it behaves as it did.
 *
 * Disclosure discipline: no test title states a value.
 */

import { describe, it, expect } from 'vitest';
import {
  bindSnapshotRedactionMiddleware,
  redactRowsInPlace,
  HELD_READINGS_COLUMN,
} from './payload-redaction-middleware.js';

const OBJECT = 'company';
const REQUEST = 'req_snapshot_projection';
const SNAPSHOT_COLUMN = 'payload_json';

/** The run's start copy, as the snapshot column holds it. */
const SNAPSHOT = { id: 'co_1', name: 'Acme', discount: 25, credit_limit: 9000, salary_band: 'L7' };
/** What the request holds of its record beside the snapshot. */
const HELD = {
  prior_values: { discount: 20, credit_limit: 5000 },
  opening_reading: { ...SNAPSHOT },
};

/** What a restricted approver may be served on `company`. */
const READABLE = ['id', 'name', 'discount'];
/** Withheld from that approver — asserted by name. */
const WITHHELD = ['credit_limit', 'salary_band'];

const stored = () => ({
  id: REQUEST,
  object_name: OBJECT,
  record_id: 'co_1',
  process_name: 'flow:discount_review',
  status: 'pending',
  payload_json: JSON.stringify(SNAPSHOT),
  prior_values_json: JSON.stringify(HELD),
});

function visibility(readable: string[] | undefined, queryable: string[] | undefined = readable) {
  return {
    async getReadableFields(object: string) {
      return object === OBJECT ? readable : undefined;
    },
    async getQueryableFields(object: string) {
      return object === OBJECT ? queryable : undefined;
    },
  };
}

const asUser = (userId: string) => ({ userId, tenantId: 't1', positions: [], permissions: [] }) as any;

function mount(getSecurity: () => any) {
  const registered: any[] = [];
  bindSnapshotRedactionMiddleware({ registerMiddleware: (fn: any) => registered.push(fn) }, getSecurity);
  expect(registered).toHaveLength(1);
  return registered[0];
}

/** A driver that answers the projected columns of the stored row. */
const projectingDriver = (read: any, many: boolean) => async () => {
  const full = stored() as Record<string, unknown>;
  const fields: string[] | undefined = read.ast?.fields;
  const row = Array.isArray(fields) && fields.length > 0
    ? Object.fromEntries(fields.filter((f) => f in full).map((f) => [f, full[f]]))
    : full;
  read.result = many ? [row] : row;
};

const READS = [['find', true], ['findOne', false]] as const;
const served = (read: any, many: boolean) => (many ? read.result[0] : read.result);

describe('the snapshot column is served under the reader\'s field-level redaction whatever the read projects', () => {
  for (const [operation, many] of READS) {
    it(`${operation}: a withheld reader is served the snapshot narrowed, in the projection asked for`, async () => {
      const middleware = mount(() => visibility(READABLE));
      const read: any = { operation, context: asUser('approver'), ast: { fields: ['id', SNAPSHOT_COLUMN] } };
      await middleware(read, projectingDriver(read, many));
      const row = served(read, many);
      expect(Object.keys(row).sort()).toEqual(['id', SNAPSHOT_COLUMN].sort());
      const snapshot = JSON.parse(String(row[SNAPSHOT_COLUMN]));
      for (const name of WITHHELD) expect(snapshot).not.toHaveProperty(name);
      expect(snapshot).toEqual({ id: 'co_1', name: 'Acme', discount: 25 });
    });

    it(`${operation}: a field served masked to the reader is dropped from the snapshot under a projection`, async () => {
      // `discount` is readable but masked for this reader: readable, not queryable.
      const middleware = mount(() => visibility(READABLE, ['id', 'name']));
      const read: any = { operation, context: asUser('approver'), ast: { fields: [SNAPSHOT_COLUMN] } };
      await middleware(read, projectingDriver(read, many));
      const row = served(read, many);
      expect(Object.keys(row)).toEqual([SNAPSHOT_COLUMN]);
      expect(JSON.parse(String(row[SNAPSHOT_COLUMN]))).toEqual({ id: 'co_1', name: 'Acme' });
    });
  }

  it('a projection that names the subject column itself keeps it in the served row', async () => {
    const middleware = mount(() => visibility(READABLE));
    const read: any = { operation: 'find', context: asUser('approver'), ast: { fields: ['object_name', SNAPSHOT_COLUMN] } };
    await middleware(read, projectingDriver(read, true));
    expect(read.result[0].object_name).toBe(OBJECT);
    expect(JSON.parse(read.result[0][SNAPSHOT_COLUMN])).not.toHaveProperty('salary_band');
  });

  it('the snapshot column is not served on a row with no subject to narrow it by', async () => {
    const { object_name: _omit, ...row } = stored();
    const rows: any[] = [row];
    await redactRowsInPlace(rows, visibility(READABLE), asUser('approver'));
    expect(rows[0]).not.toHaveProperty(SNAPSHOT_COLUMN);
    expect(rows[0]).not.toHaveProperty(HELD_READINGS_COLUMN);
    expect(rows[0].id).toBe(REQUEST);
  });

  it('when the redaction fails, the snapshot column is not served (fail closed), and no added column is served', async () => {
    const middleware = mount(() => { throw new Error('field visibility unavailable'); });
    for (const [operation, many] of READS) {
      const projected: any = { operation, context: asUser('approver'), ast: { fields: ['id', SNAPSHOT_COLUMN] } };
      await middleware(projected, projectingDriver(projected, many));
      expect(served(projected, many), operation).not.toHaveProperty(SNAPSHOT_COLUMN);
      expect(Object.keys(served(projected, many)), operation).toEqual(['id']);

      const whole: any = { operation, context: asUser('approver'), ast: {} };
      await middleware(whole, projectingDriver(whole, many));
      expect(served(whole, many), operation).not.toHaveProperty(SNAPSHOT_COLUMN);
      expect(served(whole, many), operation).not.toHaveProperty(HELD_READINGS_COLUMN);
      expect(served(whole, many).id, operation).toBe(REQUEST);
    }
  });

  describe('controls', () => {
    for (const [operation, many] of READS) {
      it(`${operation}: a reader served every field is served the snapshot whole under a projection, without the subject column added`, async () => {
        const middleware = mount(() => visibility(Object.keys(SNAPSHOT)));
        const read: any = { operation, context: asUser('admin'), ast: { fields: [SNAPSHOT_COLUMN] } };
        await middleware(read, projectingDriver(read, many));
        const row = served(read, many);
        expect(Object.keys(row)).toEqual([SNAPSHOT_COLUMN]);
        expect(JSON.parse(String(row[SNAPSHOT_COLUMN]))).toEqual(SNAPSHOT);
      });
    }

    it('a system read is served the snapshot whole, in the projection asked for', async () => {
      const middleware = mount(() => visibility(READABLE));
      const read: any = { operation: 'find', context: { isSystem: true }, ast: { fields: ['id', SNAPSHOT_COLUMN] } };
      await middleware(read, projectingDriver(read, true));
      expect(read.ast.fields).toEqual(['id', SNAPSHOT_COLUMN]);
      expect(Object.keys(read.result[0]).sort()).toEqual(['id', SNAPSHOT_COLUMN].sort());
      expect(JSON.parse(read.result[0][SNAPSHOT_COLUMN])).toEqual(SNAPSHOT);
    });

    it('the prior values column beside it is narrowed under a projection naming it alone, as before', async () => {
      const middleware = mount(() => visibility(READABLE));
      const read: any = { operation: 'find', context: asUser('approver'), ast: { fields: ['id', HELD_READINGS_COLUMN] } };
      await middleware(read, projectingDriver(read, true));
      expect(Object.keys(read.result[0]).sort()).toEqual(['id', HELD_READINGS_COLUMN].sort());
      const held = JSON.parse(String(read.result[0][HELD_READINGS_COLUMN]));
      expect(held.prior_values).toEqual({ discount: 20 });
      for (const name of WITHHELD) expect(held.opening_reading).not.toHaveProperty(name);
    });

    it('a projection naming both columns narrows both and serves only what it asked for', async () => {
      const middleware = mount(() => visibility(READABLE));
      const read: any = {
        operation: 'findOne', context: asUser('approver'), ast: { fields: [SNAPSHOT_COLUMN, HELD_READINGS_COLUMN] },
      };
      await middleware(read, projectingDriver(read, false));
      expect(Object.keys(read.result).sort()).toEqual([SNAPSHOT_COLUMN, HELD_READINGS_COLUMN].sort());
      expect(JSON.parse(read.result[SNAPSHOT_COLUMN])).toEqual({ id: 'co_1', name: 'Acme', discount: 25 });
      expect(JSON.parse(read.result[HELD_READINGS_COLUMN]).prior_values).toEqual({ discount: 20 });
    });

    it('a projection naming neither column is left as asked', async () => {
      const middleware = mount(() => visibility(READABLE));
      const read: any = { operation: 'find', context: asUser('approver'), ast: { fields: ['id', 'status'] } };
      await middleware(read, projectingDriver(read, true));
      expect(read.ast.fields).toEqual(['id', 'status']);
      expect(Object.keys(read.result[0]).sort()).toEqual(['id', 'status']);
    });
  });
});

describe('the generic door withholds the snapshot where a field-visibility source is installed and has no answer for the reader', () => {
  /** A source is installed, and has no answer for the reader. */
  const installedNoAnswer: Array<[string, () => any]> = [
    ['the field answer is undefined', () => visibility(undefined)],
    ['the field answer throws', () => ({
      async getReadableFields() { throw new Error('field visibility unavailable'); },
      async getQueryableFields() { throw new Error('field visibility unavailable'); },
    })],
  ];
  /** No source is installed: nothing narrows a direct read of the record either. */
  const noSource: Array<[string, () => any]> = [
    ['no field-visibility source is wired', () => undefined],
    ['the field-visibility source has no read answer', () => ({})],
  ];

  for (const [how, source] of installedNoAnswer) {
    for (const [operation, many] of READS) {
      it(`${how}, ${operation}: neither value-bearing column is served to a non-system reader, projected or not`, async () => {
        const middleware = mount(source);
        const whole: any = { operation, context: asUser('approver'), ast: {} };
        await middleware(whole, projectingDriver(whole, many));
        expect(served(whole, many)).not.toHaveProperty(SNAPSHOT_COLUMN);
        expect(served(whole, many)).not.toHaveProperty(HELD_READINGS_COLUMN);
        expect(served(whole, many).id).toBe(REQUEST);

        const projected: any = { operation, context: asUser('approver'), ast: { fields: ['id', SNAPSHOT_COLUMN] } };
        await middleware(projected, projectingDriver(projected, many));
        expect(Object.keys(served(projected, many))).toEqual(['id']);
      });
    }

    it(`${how}: a system read is served both columns whole`, async () => {
      const middleware = mount(source);
      const read: any = { operation: 'find', context: { isSystem: true }, ast: {} };
      await middleware(read, projectingDriver(read, true));
      expect(JSON.parse(read.result[0][SNAPSHOT_COLUMN])).toEqual(SNAPSHOT);
      expect(JSON.parse(read.result[0][HELD_READINGS_COLUMN])).toEqual(HELD);
    });
  }

  for (const [how, source] of noSource) {
    it(`${how}: the snapshot column is served whole and the prior values column is not, as before`, async () => {
      const rows: any[] = [stored()];
      await redactRowsInPlace(rows, source(), asUser('approver'));
      expect(JSON.parse(rows[0][SNAPSHOT_COLUMN])).toEqual(SNAPSHOT);
      expect(rows[0]).not.toHaveProperty(HELD_READINGS_COLUMN);
    });
  }
});
