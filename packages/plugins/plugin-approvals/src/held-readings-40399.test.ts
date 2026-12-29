// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0019 R3 / R8, #40399] What a request holds of its record beside the
 * snapshot: the prior values, the reading of the record as the request opened
 * and the reading as it was sent back, stored together in
 * `sys_approval_request.prior_values_json` and served as the request row's
 * `prior_values`, `opening_reading` and `send_back_reading`.
 *
 * Pinned here, against the serve mapping and the redaction seams:
 *
 *  - **three readings of `prior_values`**: an object (the set), `null` (the
 *    request holds none, a recorded fact) and absent (not recorded, a request
 *    opened before the column). A mapping that folded `null` into absent, or
 *    absent into `{}`, would erase the difference R3 says the approver's view
 *    reads;
 *  - **served as the snapshot is**: each member is narrowed per reader by the
 *    SAME answer the snapshot on that row is narrowed by. Asserted by field
 *    name, beside a pin that the business fields stay served and that a reader
 *    who may read everything is served everything.
 */

import { describe, it, expect } from 'vitest';
import type { ApprovalRequestRow } from '@objectstack/spec/contracts';
import { SysApprovalRequest } from './sys-approval-request.object.js';
import { heldReadingsOf, rowFromRequest } from './approval-service/rows.js';
import { HELD_READING_KEYS, redactHeldReadings, redactSnapshot } from './payload-redaction.js';
import {
  bindSnapshotRedactionMiddleware,
  redactRowsInPlace,
  HELD_READINGS_COLUMN,
} from './payload-redaction-middleware.js';

const OBJECT = 'company';
const REQUEST = 'req_40399';

/** The pre-image's values of the fields the triggering save changed. */
const PRIOR = { discount: 20, credit_limit: 5000 };
/** The record as the request opened: the fields of the set's kind. */
const OPENING = { id: 'co_1', name: 'Acme', discount: 25, credit_limit: 9000, salary_band: 'L7' };
/** The record as the request was sent back. */
const SEND_BACK = { id: 'co_1', name: 'Acme', discount: 25, credit_limit: 9000, salary_band: 'L8' };
/** The run's start copy, as `payload_json` holds it. */
const SNAPSHOT = { id: 'co_1', name: 'Acme', discount: 25, credit_limit: 9000, salary_band: 'L7' };

/** What a restricted approver may be served on `company`. */
const READABLE = ['id', 'name', 'discount'];
/** Withheld from that approver — asserted by name. */
const WITHHELD = ['credit_limit', 'salary_band'];

const stored = (held: unknown) => ({
  id: REQUEST,
  object_name: OBJECT,
  record_id: 'co_1',
  process_name: 'flow:discount_review',
  status: 'pending',
  payload_json: JSON.stringify(SNAPSHOT),
  prior_values_json: held === undefined ? null : JSON.stringify(held),
});

function visibility(readable: string[] | undefined, queryable: string[] | undefined = readable) {
  return {
    async getReadableFields(object: string, context?: any) {
      if (context?.isSystem) return Object.keys(OPENING);
      return object === OBJECT ? readable : undefined;
    },
    async getQueryableFields(object: string, context?: any) {
      if (context?.isSystem) return Object.keys(OPENING);
      return object === OBJECT ? queryable : undefined;
    },
  };
}

const asUser = (userId: string) => ({ userId, tenantId: 't1', positions: [], permissions: [] }) as any;

describe('#40399 the stored column', () => {
  it('sys_approval_request declares `prior_values_json`, engine-written (its search exclusion: sys-approval-request.search-fields.test.ts)', () => {
    const field = (SysApprovalRequest as any).fields.prior_values_json;
    expect(field).toBeDefined();
    expect(field.readonly).toBe(true);
    expect(field.required).toBe(false);
    expect(HELD_READINGS_COLUMN).toBe('prior_values_json');
  });

  it('the snapshot says it is the run\'s start copy, the same on every request of the run (#40819 line 4)', () => {
    const description = String((SysApprovalRequest as any).fields.payload_json.description);
    expect(description).toMatch(/run started/);
    expect(description).toMatch(/same on every request of the run/);
  });
});

describe('#40399 the served row — three readings of the prior values', () => {
  it('an update-started request serves the set, the opening reading and the send-back reading; the snapshot is unchanged', () => {
    const row = rowFromRequest(stored({ prior_values: PRIOR, prior_values_from_send_back: ['credit_limit'], opening_reading: OPENING, send_back_reading: SEND_BACK }));
    expect(row.prior_values).toEqual(PRIOR);
    expect(row.opening_reading).toEqual(OPENING);
    expect(row.send_back_reading).toEqual(SEND_BACK);
    expect(row.payload).toEqual(SNAPSHOT);
  });

  it('a request that holds none serves `prior_values: null` and still serves its opening reading (#40819 line 1)', () => {
    const row = rowFromRequest(stored({ prior_values: null, opening_reading: OPENING }));
    expect(row).toHaveProperty('prior_values', null);
    expect(row.opening_reading).toEqual(OPENING);
    expect(row).not.toHaveProperty('send_back_reading');
  });

  it('an empty set stays an empty set: an update that changed nothing restorable is not "holds none"', () => {
    const row = rowFromRequest(stored({ prior_values: {}, opening_reading: OPENING }));
    expect(row.prior_values).toEqual({});
    expect(row.prior_values).not.toBeNull();
  });

  it('a request opened before the column serves none of the members: "not recorded"', () => {
    const row = rowFromRequest(stored(undefined));
    for (const key of HELD_READING_KEYS) expect(row).not.toHaveProperty(key);
    expect(row.payload).toEqual(SNAPSHOT);
  });

  it('serves a member only in the declared shape', () => {
    expect(heldReadingsOf('not json')).toEqual({});
    expect(heldReadingsOf(JSON.stringify([1, 2]))).toEqual({});
    expect(heldReadingsOf(JSON.stringify({
      prior_values: 'x', opening_reading: [1], send_back_reading: null,
    }))).toEqual({});
  });
});

describe('#40399 served as the snapshot is — redactHeldReadings', () => {
  const held = { prior_values: PRIOR, prior_values_from_send_back: ['credit_limit'], opening_reading: OPENING, send_back_reading: SEND_BACK };

  it('drops the withheld fields from every member BY NAME and keeps the served ones', () => {
    const { value, redactedKeys } = redactHeldReadings(held, READABLE);
    for (const key of HELD_READING_KEYS) {
      for (const name of WITHHELD) expect(JSON.stringify(value[key])).not.toContain(name);
    }
    expect(value.prior_values).toEqual({ discount: 20 });
    expect(value.opening_reading).toEqual({ id: 'co_1', name: 'Acme', discount: 25 });
    expect(value.send_back_reading).toEqual({ id: 'co_1', name: 'Acme', discount: 25 });
    expect(redactedKeys).toEqual(WITHHELD);
  });

  it('narrows each member exactly as the snapshot is narrowed by the same answer', () => {
    const snapshot = redactSnapshot(SNAPSHOT, READABLE).payload;
    const { value } = redactHeldReadings(held, READABLE);
    expect(Object.keys(value.opening_reading).sort()).toEqual(Object.keys(snapshot as object).sort());
  });

  it('keeps `prior_values: null` as null — holding none is not narrowed away', () => {
    const { value } = redactHeldReadings({ prior_values: null, opening_reading: OPENING }, READABLE);
    expect(value).toHaveProperty('prior_values', null);
    expect(value.opening_reading).toEqual({ id: 'co_1', name: 'Acme', discount: 25 });
  });

  it('`undefined` narrows nothing and `[]` serves no field, as for the snapshot', () => {
    expect(redactHeldReadings(held, undefined).value).toBe(held);
    const denied = redactHeldReadings(held, []).value;
    expect(denied.prior_values).toEqual({});
    expect(denied.opening_reading).toEqual({});
    expect(denied.send_back_reading).toEqual({});
  });

  it('returns the same reference when nothing was removed', () => {
    const all = Object.keys(OPENING);
    const out = redactHeldReadings(held, all);
    expect(out.value).toBe(held);
    expect(out.redactedKeys).toEqual([]);
  });

  it('narrows a served row\'s members in place of the column', () => {
    const row = rowFromRequest(stored(held)) as ApprovalRequestRow;
    const { value } = redactHeldReadings(row, READABLE);
    expect(value.opening_reading).not.toHaveProperty('salary_band');
    expect(value.payload).toEqual(SNAPSHOT); // the snapshot is not this function's
  });
});

describe('#45266 the names of the prior values read at a send-back', () => {
  const held = { prior_values: PRIOR, prior_values_from_send_back: ['credit_limit', 'discount'], opening_reading: OPENING };

  it('are served beside the set, and only as a list of names beside a set', () => {
    expect(rowFromRequest(stored(held)).prior_values_from_send_back).toEqual(['credit_limit', 'discount']);
    expect(rowFromRequest(stored({ ...held, prior_values_from_send_back: [] })).prior_values_from_send_back).toEqual([]);
    for (const bad of [
      { ...held, prior_values_from_send_back: undefined },
      { ...held, prior_values_from_send_back: { discount: 20 } },
      { ...held, prior_values_from_send_back: ['discount', 7] },
      { ...held, prior_values: null },
      { prior_values_from_send_back: ['discount'], opening_reading: OPENING },
    ]) expect(rowFromRequest(stored(bad))).not.toHaveProperty('prior_values_from_send_back');
  });

  it('name no field withheld from the reader, on a served row and in the raw column', async () => {
    const { value, redactedKeys } = redactHeldReadings(rowFromRequest(stored(held)) as ApprovalRequestRow, READABLE);
    expect(value.prior_values_from_send_back).toEqual(['discount']);
    expect(redactedKeys).toEqual(WITHHELD);
    const row: any = stored(held);
    await redactRowsInPlace([row], visibility(READABLE), asUser('u1'));
    expect(row.prior_values_json).not.toContain('credit_limit');
    expect(JSON.parse(row.prior_values_json).prior_values_from_send_back).toEqual(['discount']);
  });

  it('are left as they are where the reader may read every field named', () => {
    expect(redactHeldReadings(held, Object.keys(OPENING)).value).toBe(held);
  });
});

// The people a step keeps from approving, by the field of the record that names them.
describe('#46497 the people an approval step keeps out', () => {
  const held = { prior_values: PRIOR, opening_reading: OPENING, excluded_users: { credit_limit: ['u_eng'], discount: ['u_eng2'] } };

  it('are no member of a served request', () => {
    expect(JSON.stringify(rowFromRequest(stored(held)))).not.toContain('u_eng');
  });

  it('leave the raw column with the field that names them, for a reader who may not read it', async () => {
    const row: any = stored(held);
    await redactRowsInPlace([row], visibility(READABLE), asUser('u1'));
    expect(JSON.parse(row.prior_values_json).excluded_users).toEqual({ discount: ['u_eng2'] });
    const whole: any = stored(held);
    await redactRowsInPlace([whole], visibility(Object.keys(OPENING)), asUser('u1'));
    expect(JSON.parse(whole.prior_values_json).excluded_users).toEqual(held.excluded_users);
  });
});

describe('#40399 served as the snapshot is — the generic data door', () => {
  const column = () => ({ prior_values: PRIOR, prior_values_from_send_back: ['credit_limit'], opening_reading: OPENING, send_back_reading: SEND_BACK });

  it('a restricted reader\'s generic read narrows the RAW column; the stored row is not the served row', async () => {
    const rows = [stored(column())];
    await redactRowsInPlace(rows, visibility(READABLE), asUser('approver'));
    const served = JSON.parse(String(rows[0].prior_values_json));
    for (const key of HELD_READING_KEYS) for (const name of WITHHELD) expect(JSON.stringify(served[key])).not.toContain(name);
    expect(served.prior_values).toEqual({ discount: 20 });
    expect(JSON.parse(rows[0].payload_json)).toEqual({ id: 'co_1', name: 'Acme', discount: 25 });
  });

  it('a field served MASKED to the reader is dropped from the readings as from the snapshot', async () => {
    const rows = [stored(column())];
    // `discount` is readable but masked for this reader: readable, not queryable.
    await redactRowsInPlace(rows, visibility(READABLE, ['id', 'name']), asUser('approver'));
    const served = JSON.parse(String(rows[0].prior_values_json));
    expect(served.prior_values).toEqual({});
    expect(served.opening_reading).toEqual({ id: 'co_1', name: 'Acme' });
    expect(JSON.parse(rows[0].payload_json)).toEqual({ id: 'co_1', name: 'Acme' });
  });

  it('a reader who may read everything is served the whole column', async () => {
    const rows = [stored(column())];
    await redactRowsInPlace(rows, visibility(Object.keys(OPENING)), asUser('admin'));
    expect(JSON.parse(String(rows[0].prior_values_json))).toEqual(column());
  });

  it('narrows the column on a row whose snapshot is empty', async () => {
    const rows = [{ ...stored(column()), payload_json: null }];
    await redactRowsInPlace(rows, visibility(READABLE), asUser('approver'));
    expect(JSON.parse(String(rows[0].prior_values_json)).opening_reading).not.toHaveProperty('salary_band');
  });

  it('leaves `prior_values: null` and an empty column as they are', async () => {
    const none = [stored({ prior_values: null, opening_reading: OPENING })];
    await redactRowsInPlace(none, visibility(READABLE), asUser('approver'));
    expect(JSON.parse(String(none[0].prior_values_json))).toEqual({
      prior_values: null, opening_reading: { id: 'co_1', name: 'Acme', discount: 25 },
    });
    const empty = [stored(undefined)];
    await redactRowsInPlace(empty, visibility(READABLE), asUser('approver'));
    expect(empty[0].prior_values_json).toBeNull();
  });

  it('the registered middleware narrows a reader\'s read and leaves a system read whole', async () => {
    const registered: any[] = [];
    bindSnapshotRedactionMiddleware(
      { registerMiddleware: (fn: any) => registered.push(fn) },
      () => visibility(READABLE),
    );
    const read: any = { operation: 'findOne', context: asUser('approver'), result: stored(column()) };
    await registered[0](read, async () => {});
    expect(JSON.parse(read.result.prior_values_json).opening_reading).not.toHaveProperty('credit_limit');

    const sys: any = { operation: 'find', context: { isSystem: true }, result: [stored(column())] };
    await registered[0](sys, async () => {});
    expect(JSON.parse(sys.result[0].prior_values_json)).toEqual(column());
  });
});

/**
 * The rule: `prior_values_json` is served under the reader's field-level
 * redaction on every read, whatever columns the read projects. The middleware
 * is driven here as the engine drives it: the projection is on `ast.fields`
 * before `next()`, and the stand-in driver answers only the projected columns.
 */
describe('#40399 the prior values column is redacted whatever columns the read projects', () => {
  const column = () => ({ prior_values: PRIOR, prior_values_from_send_back: ['credit_limit'], opening_reading: OPENING, send_back_reading: SEND_BACK });

  function mount(getSecurity: () => any) {
    const registered: any[] = [];
    bindSnapshotRedactionMiddleware({ registerMiddleware: (fn: any) => registered.push(fn) }, getSecurity);
    expect(registered).toHaveLength(1);
    return registered[0];
  }

  /** A driver that answers the projected columns of the stored row. */
  const projectingDriver = (read: any, many: boolean) => async () => {
    const full = stored(column()) as Record<string, unknown>;
    const fields: string[] | undefined = read.ast?.fields;
    const row = Array.isArray(fields) && fields.length > 0
      ? Object.fromEntries(fields.filter((f) => f in full).map((f) => [f, full[f]]))
      : full;
    read.result = many ? [row] : row;
  };

  for (const [operation, many] of [['find', true], ['findOne', false]] as const) {
    it(`${operation}: a withheld reader's projection naming the column alone is served it narrowed, in the projection asked for`, async () => {
      const middleware = mount(() => visibility(READABLE));
      const read: any = { operation, context: asUser('approver'), ast: { fields: ['id', HELD_READINGS_COLUMN] } };
      await middleware(read, projectingDriver(read, many));
      const row = many ? read.result[0] : read.result;
      expect(Object.keys(row).sort()).toEqual(['id', HELD_READINGS_COLUMN].sort());
      const served = JSON.parse(String(row[HELD_READINGS_COLUMN]));
      for (const key of HELD_READING_KEYS) for (const name of WITHHELD) expect(JSON.stringify(served[key])).not.toContain(name);
      expect(served.prior_values).toEqual({ discount: 20 });
    });
  }

  it('a projection that names the subject column itself keeps it in the served row', async () => {
    const middleware = mount(() => visibility(READABLE));
    const read: any = { operation: 'find', context: asUser('approver'), ast: { fields: ['object_name', HELD_READINGS_COLUMN] } };
    await middleware(read, projectingDriver(read, true));
    expect(read.result[0].object_name).toBe(OBJECT);
    expect(JSON.parse(read.result[0][HELD_READINGS_COLUMN]).opening_reading).not.toHaveProperty('salary_band');
  });

  it('a reader served every field is served the column whole under a projection, without the subject column added', async () => {
    const middleware = mount(() => visibility(Object.keys(OPENING)));
    const read: any = { operation: 'find', context: asUser('admin'), ast: { fields: [HELD_READINGS_COLUMN] } };
    await middleware(read, projectingDriver(read, true));
    expect(Object.keys(read.result[0])).toEqual([HELD_READINGS_COLUMN]);
    expect(JSON.parse(read.result[0][HELD_READINGS_COLUMN])).toEqual(column());
  });

  it('a row that carries the column without its subject object loses the column', async () => {
    const { object_name: _omit, ...row } = stored(column());
    const rows: any[] = [row];
    await redactRowsInPlace(rows, visibility(READABLE), asUser('approver'));
    expect(rows[0]).not.toHaveProperty(HELD_READINGS_COLUMN);
    expect(rows[0].id).toBe(REQUEST);
  });

  /** A source whose field answer for the reader is unavailable, each way it can be. */
  const unavailable: Array<[string, () => any]> = [
    ['the field answer throws', () => ({
      async getReadableFields() { throw new Error('field visibility unavailable'); },
      async getQueryableFields() { return undefined; },
    })],
    ['the field answer is undefined', () => ({
      async getReadableFields() { return undefined; },
      async getQueryableFields() { return undefined; },
    })],
    ['no field-visibility source is wired', () => undefined],
  ];

  for (const [how, source] of unavailable) {
    it(`prior values are withheld whenever the reader's field answer is unavailable: ${how}`, async () => {
      const direct: any[] = [stored(column())];
      await redactRowsInPlace(direct, source(), asUser('approver'));
      expect(direct[0]).not.toHaveProperty(HELD_READINGS_COLUMN);
      expect(direct[0].id).toBe(REQUEST);

      const middleware = mount(source);
      for (const [operation, many] of [['find', true], ['findOne', false]] as const) {
        const read: any = { operation, context: asUser('approver'), ast: { fields: ['id', HELD_READINGS_COLUMN] } };
        await middleware(read, projectingDriver(read, many));
        const row = many ? read.result[0] : read.result;
        expect(row).not.toHaveProperty(HELD_READINGS_COLUMN);
        expect(Object.keys(row)).toEqual(['id']);
      }
    });
  }

  it('a system read is served the column whole whatever the field answer', async () => {
    const middleware = mount(() => undefined);
    const sys: any = { operation: 'find', context: { isSystem: true }, result: [stored(column())] };
    await middleware(sys, async () => {});
    expect(JSON.parse(sys.result[0][HELD_READINGS_COLUMN])).toEqual(column());
  });

  it('when the redaction throws, the column is not served (fail closed), and no added column is served', async () => {
    const middleware = mount(() => { throw new Error('field visibility unavailable'); });
    const read: any = { operation: 'find', context: asUser('approver'), ast: { fields: ['id', HELD_READINGS_COLUMN] } };
    await middleware(read, projectingDriver(read, true));
    expect(read.result[0]).not.toHaveProperty(HELD_READINGS_COLUMN);
    expect(Object.keys(read.result[0])).toEqual(['id']);

    const whole: any = { operation: 'findOne', context: asUser('approver'), ast: {} };
    await middleware(whole, projectingDriver(whole, false));
    expect(whole.result).not.toHaveProperty(HELD_READINGS_COLUMN);
    expect(whole.result.id).toBe(REQUEST);
  });
});
