// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42994] A row matched by a number field whose value the field cannot hold
 * exactly is refused (`INEXACT_MATCH_KEY`), never matched and never created.
 *
 * `9007199254740993` reads as the JavaScript number `9007199254740992`. An
 * import keyed by a number field holding order numbers of that length found the
 * record keyed by the other number, overwrote it and reported success, and so
 * did a batch upsert by `matchFields`. A text field sent the bare JSON number
 * had the same end, and is refused with the advice to send a string. Through the real routes over a real
 * `SqlDriver`, on SQLite and on the live servers CI provides.
 */

import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import { RestServer } from './rest-server';

const T = 'rest_inexact_match_key';
const EVEN = '9007199254740992';
const ODD = '9007199254740993';
/** What a JSON body holding the bare digits of `ODD` parses to. */
const ROUNDED = 2 ** 53;

const ORDER = {
  name: T, label: 'Order', systemFields: false, tenancy: { enabled: false },
  fields: {
    id: { name: 'id', type: 'text' as const, primaryKey: true },
    order_no: { name: 'order_no', type: 'number' as const, label: 'Order no.', unique: true },
    code: { name: 'code', type: 'text' as const, label: 'Code', unique: true },
    note: { name: 'note', type: 'text' as const, label: 'Note' },
  },
};

const { OS_TEST_POSTGRES_URL: PG, OS_TEST_MYSQL_URL: MYSQL } = process.env;
const CELLS = [
  { label: 'sqlite', config: { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } },
  { label: 'live postgres', config: PG ? { client: 'pg', connection: PG } : null },
  { label: 'live mysql', config: MYSQL ? { client: 'mysql2', connection: MYSQL } : null },
];

const mockServer = () => {
  const noop = () => {};
  return { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
};

for (const { label, config } of CELLS) {
  describe.skipIf(!config)(`[#42994] a match key past what a number field holds: ${label}`, () => {
    let driver: SqlDriver;
    let engine: ObjectQL;
    let rest: RestServer;

    beforeEach(async () => {
      if (!driver) {
        driver = new SqlDriver(config as never);
        await driver.execute(`drop table if exists ${T}`);
        engine = new ObjectQL();
        engine.registerDriver(driver as never, true);
        await engine.init();
        engine.registry.registerObject(ORDER as never);
        await engine.syncObjectSchema(T);
        for (const o of [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
          if (!engine.registry.getObject(o.name)) engine.registry.registerObject(o as never);
        }
        rest = new RestServer(mockServer() as never, new ObjectStackProtocolImplementation(engine as never) as never, { api: { requireAuth: false } } as never);
        (rest as any).resolveExecCtx = async () => ({ userId: 'test-user' });
        rest.registerRoutes();
      }
      await driver.execute(`delete from ${T}`);
      await engine.insert(T, { id: 'even', order_no: ROUNDED, code: 'A', note: 'untouched' });
    });

    afterAll(async () => {
      if (!driver) return;
      await driver.execute(`drop table if exists ${T}`);
      await engine.destroy();
    });

    const post = async (path: string, body: unknown) => {
      const route = rest.getRoutes().find((r) => r.method === 'POST' && r.path === `/api/v1/data/:object/${path}`);
      const answer: { status: number; body: any } = { status: 200, body: undefined };
      const res: any = {
        write: () => true, end: () => {}, header: () => res,
        status: (code: number) => { answer.status = code; return res; },
        json: (json: unknown) => { answer.body = json; return res; },
      };
      await route!.handler({ params: { object: T }, body: JSON.parse(JSON.stringify(body)), query: {}, headers: {} } as never, res);
      return answer;
    };
    const importCsv = async (lines: string[], extra: Record<string, unknown> = {}) => {
      const csv = ['order_no,code,note', ...lines].join('\n');
      const answer = await post('import', { format: 'csv', csv, writeMode: 'upsert', matchFields: ['order_no'], ...extra });
      expect(answer.status, JSON.stringify(answer.body)).toBe(200);
      return answer.body;
    };
    const notes = async () =>
      (await engine.find(T, {})).map((r: { note: string }) => r.note).sort();
    const refused = (row: number) => ({
      row, ok: false, action: 'failed', code: 'INEXACT_MATCH_KEY', field: 'order_no',
      error: 'The row\'s value for Order no. has more digits than a number field holds exactly, so it could match another record '
        + 'and the row was not written: keep numbers this long in a text field and match on that field',
    });

    it.each(['upsert', 'update'])('%s: the neighbouring record is left alone and the row says why', async (writeMode) => {
      const answer = await importCsv([`${ODD},B,overwrote`, '12,C,fine'], { writeMode });
      expect(answer.results[0]).toEqual(refused(1));
      expect(answer).toMatchObject({ errors: 1, updated: 0, created: writeMode === 'upsert' ? 1 : 0 });
      expect(await notes()).toEqual(writeMode === 'upsert' ? ['fine', 'untouched'] : ['untouched']);
    });

    it('two such rows of one file each say why, not that they share a key; a dry run answers the same', async () => {
      for (const dryRun of [true, false]) {
        const answer = await importCsv([`${EVEN},B,first`, `${ODD},C,second`], { dryRun });
        expect(answer.results).toEqual([refused(1), refused(2)]);
      }
      expect(await notes()).toEqual(['untouched']);
    });

    it('every spelling the number is read from is judged: a grouping, an exponent, a fraction, a JSON number', async () => {
      const answer = await importCsv([
        '"9,007,199,254,740,993",B,grouped', '9.007199254740993e15,B,exponent', '1234567890123456.79,B,fraction',
      ]);
      expect(answer.results).toEqual([refused(1), refused(2), refused(3)]);
      const json = await post('import', { format: 'json', writeMode: 'upsert', matchFields: ['order_no'], rows: [{ order_no: ROUNDED, note: 'json' }] });
      expect(json.body.results).toEqual([refused(1)]);
      expect(await notes()).toEqual(['untouched']);
    });

    it('a number the field holds exactly still creates and then updates its own record', async () => {
      const lines = ['9007199254740991,B,largest', '0.1,C,tenth', '1234567890123456.8,D,long'];
      expect(await importCsv(lines)).toMatchObject({ created: 3, errors: 0 });
      expect(await importCsv(lines)).toMatchObject({ updated: 3, errors: 0 });
    });

    it('a text field sent the bare number is refused at both doors and told to send a string; its digits match', async () => {
      await engine.insert(T, { id: 'coded', code: EVEN, note: 'coded' });
      const sentence = 'The row\'s value for Code was sent as a number too long to keep all its digits, so it could match another record '
        + 'and the row was not written: send it as a string of its digits';
      const json = await post('import', { format: 'json', writeMode: 'upsert', matchFields: ['code'], rows: [{ code: ROUNDED, note: 'overwrote' }] });
      expect(json.body.results).toEqual([{ row: 1, ok: false, action: 'failed', code: 'INEXACT_MATCH_KEY', field: 'code', error: sentence }]);
      const batch = await post('batch', { operation: 'upsert', matchFields: ['code'], records: [{ data: { code: ROUNDED, note: 'overwrote' } }] });
      expect(batch.body.results[0].errors[0]).toMatchObject({ code: 'INEXACT_MATCH_KEY', httpStatus: 400, message: sentence });
      expect(await notes()).toEqual(['coded', 'untouched']);

      await post('import', { format: 'json', writeMode: 'upsert', matchFields: ['code'], rows: [{ code: ODD, note: 'its own' }] });
      await post('batch', { operation: 'upsert', matchFields: ['code'], records: [{ data: { code: EVEN, note: 'updated' } }] });
      expect(await notes()).toEqual(['its own', 'untouched', 'updated']);
    });

    it('only the key a row is matched by is judged: another key set, and a plain number column, still round', async () => {
      const answer = await importCsv([`${ODD},A,by code`], { matchFields: [['code'], ['order_no']] });
      expect(answer).toMatchObject({ updated: 1, errors: 0 });
      expect(await importCsv([`${ODD},Z,inserted`], { writeMode: 'insert', matchFields: undefined })).toMatchObject({ errors: 1 });
      await driver.execute(`delete from ${T}`);
      expect(await importCsv([`${ODD},Z,inserted`], { writeMode: 'insert', matchFields: undefined })).toMatchObject({ created: 1 });
    });

    it.each([['a JSON number', ROUNDED], ['its digits', ODD]])('the batch upsert refuses %s too', async (_label, order_no) => {
      const answer = await post('batch', {
        operation: 'upsert', matchFields: ['order_no'], options: { continueOnError: true, atomic: false },
        records: [{ data: { order_no, note: 'overwrote' } }, { data: { order_no, note: 'twice' } }, { data: { order_no: 12, note: 'fine' } }],
      });
      expect(answer.body.results.map((r: any) => [r.success, r.errors?.[0]?.code, r.errors?.[0]?.httpStatus])).toEqual([
        [false, 'INEXACT_MATCH_KEY', 400], [false, 'INEXACT_MATCH_KEY', 400], [true, undefined, undefined],
      ]);
      expect(await notes()).toEqual(['fine', 'untouched']);
    });
  });
}
