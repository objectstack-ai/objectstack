// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0148 D2] The engine's half of a delete admitted on the grant to delete
 * one's OWN record: every row it takes is judged, and every reference that
 * would stop it is asked, before the first row is removed.
 *
 * The security middleware is a stand-in here, registered as the real one is
 * (`judgesDelete`): it puts the admission on the record's own operation and
 * refuses the rows a case names. What the real one decides is pinned over the
 * HTTP stack in dogfood `own-record-delete`; here it is the ORDER of the
 * engine's writes, and which operation carries what, on a store without rollback.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { RECYCLE_BIN_ENTRY_FIELDS } from '@objectstack/spec/data';
import { ObjectQL } from './engine.js';
import type { OperationContext } from './engine-top-level.js';

type Row = Record<string, any>;

const MEMBER = 'u_member';

function makeDriver() {
  const rows = new Map<string, Map<string, Row>>();
  const table = (o: string) => rows.get(o) ?? rows.set(o, new Map()).get(o)!;
  const removed: string[] = [];
  const holds = (row: Row, where: any): boolean => Object.entries(where ?? {}).every(([k, v]: [string, any]) => {
    if (k === '$and') return v.every((part: any) => holds(row, part));
    if (k === '$or') return v.some((part: any) => holds(row, part));
    if (v && typeof v === 'object' && Array.isArray(v.$in)) return v.$in.map(String).includes(String(row[k]));
    if (v && typeof v === 'object' && '$contains' in v) return (row[k] ?? []).map(String).includes(String(v.$contains));
    return (row[k] ?? null) === (v ?? null);
  });
  const driver: any = {
    name: 'primary', version: '0.0.0', supports: {}, removed,
    seed: (o: string, row: Row) => void table(o).set(row.id, { ...row }),
    ids: (o: string) => [...table(o).keys()],
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; }, async syncSchema() {},
    async find(o: string, ast: any) { return [...table(o).values()].filter((r) => holds(r, ast?.where)).slice(0, ast?.limit ?? Infinity).map((r) => ({ ...r })); },
    async findOne(o: string, ast: any) { return (await this.find(o, { ...ast, limit: 1 }))[0] ?? null; },
    async count(o: string, ast: any) { return (await this.find(o, ast)).length; },
    async create(o: string, data: Row) { const id = data.id ?? `r_${table(o).size + 1}`; table(o).set(id, { ...data, id }); return { ...data, id }; },
    async update(o: string, id: string, data: Row) { const row = { ...table(o).get(id), ...data }; table(o).set(id, row); return row; },
    async delete(o: string, id: string) { if (!table(o).delete(String(id))) return false; removed.push(`${o}/${id}`); return true; },
    async deleteMany(o: string, ast: any) { const gone = await this.find(o, ast); for (const r of gone) await this.delete(o, r.id); return gone.length; },
  };
  return driver;
}

const text = (name: string) => ({ name, type: 'text' });
const bin = { name: 'sys_recycle_bin', label: 'Bin', managedBy: 'engine-owned', fields: { ...RECYCLE_BIN_ENTRY_FIELDS } };
const doc = { name: 'doc', label: 'Doc', fields: { id: text('id'), name: text('name'), owner_id: text('owner_id') } };
const child = (name: string, of: string, more: Row = {}) => ({
  name, label: name, sharingModel: 'controlled_by_parent',
  fields: { id: text('id'), name: text('name'), up: { name: 'up', type: 'master_detail', reference: of, required: true } }, ...more,
});
const holder = (behavior: Row) => ({ name: 'holder', label: 'Holder', fields: { id: text('id'), line: { name: 'line', type: 'lookup', reference: 'line', ...behavior } } });

describe('a delete admitted on the grant to delete one\'s own record', () => {
  let driver: any;
  let ql: any;
  /** Every delete the flagged gate was asked about, and what it carried. */
  let judged: Array<{ object: string; carried: OperationContext['cascadeDelete'] }>;
  /** Objects/ids the gate refuses, and the deletes an unflagged middleware saw. */
  let refuses: Set<string>;
  let unflagged: string[];
  let onlyBasis: boolean;
  let admits: boolean;

  const boot = async (objects: Row[]) => {
    driver = makeDriver();
    judged = []; refuses = new Set(); unflagged = []; onlyBasis = true; admits = true;
    const quiet = () => undefined;
    ql = new ObjectQL({ logger: { debug: quiet, info: quiet, warn: quiet, error: quiet } } as any);
    ql.registerDriver(driver, true);
    await ql.init();
    for (const object of objects) ql.registry.registerObject(object as any);
    const denied = () => Object.assign(new Error('not granted'), { code: 'PERMISSION_DENIED', status: 403 });
    ql.registerMiddleware(async (op: OperationContext, next: () => Promise<void>) => {
      if (op.operation === 'delete') {
        judged.push({ object: op.object, carried: op.cascadeDelete });
        const where: any = (op.options as any)?.where ?? {};
        const ids: string[] = where.id?.$in ?? [where.id];
        // As the real gate: a filter leaves a refused row out, and by id it is refused.
        if (ids.length > 1 && op.ast) op.ast.where = { $and: [op.ast.where, { id: { $in: ids.filter((id) => !refuses.has(id)) } }] } as any;
        else if (refuses.has(String(ids[0]))) throw denied();
        if (admits && op.object === 'doc' && !op.cascadeDelete) op.ownDeleteAdmission = { caller: true, delegator: false, ownerId: MEMBER, onlyBasis, denied };
      }
      await next();
    }, { judgesDelete: true });
    ql.registerMiddleware(async (op: OperationContext, next: () => Promise<void>) => {
      if (op.operation === 'delete') unflagged.push(op.object);
      await next();
    });
    driver.seed('doc', { id: 'd1', name: 'Doc', owner_id: MEMBER });
    driver.seed('line', { id: 'l1', name: 'One', up: 'd1' });
    driver.seed('line', { id: 'l2', name: 'Two', up: 'd1' });
    driver.seed('sub', { id: 's1', name: 'Sub', up: 'l2' });
  };
  const remove = () => ql.delete('doc', { where: { id: 'd1' }, context: { userId: MEMBER } });

  describe('on a record with lines', () => {
    beforeEach(() => boot([bin, doc, child('line', 'doc'), child('sub', 'line')]));

    it('judges every row before it removes one, each as a line of the record', async () => {
      const refusedAt: string[][] = [];
      const deletes = driver.delete;
      driver.delete = function removing(this: unknown, ...args: any[]) { if (refusedAt.length === 0) refusedAt.push(judged.map((j) => j.object)); return deletes.apply(driver, args); };
      await remove();
      expect(driver.removed.toSorted()).toEqual(['doc/d1', 'line/l1', 'line/l2', 'sub/s1']);
      expect(new Set(refusedAt[0])).toEqual(new Set(['doc', 'line', 'sub']));
      const [own, ...lines] = judged;
      expect(own).toEqual({ object: 'doc', carried: undefined });
      for (const { object, carried } of lines) expect(carried?.line, object).toMatchObject({ caller: true, delegator: false });
      expect(driver.ids('sys_recycle_bin').length).toBe(1);
    });

    it('removes nothing when the last row is refused, and has asked only the middlewares that judge a delete', async () => {
      refuses.add('s1');
      await expect(remove()).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
      expect(driver.removed).toEqual([]);
      expect(driver.ids('sys_recycle_bin')).toEqual([]);
      // The record's own delete went through the whole chain; the rows judged ahead did not.
      expect(unflagged).toEqual(['doc']);
    });

    it('asks nothing ahead for a delete without the admission', async () => {
      admits = false;
      await remove();
      const walked = judged.length;
      for (const { object, carried } of judged.slice(1)) expect(carried, object).toEqual({});
      await boot([bin, doc, child('line', 'doc'), child('sub', 'line')]);
      await remove();
      expect(judged.length).toBeGreaterThan(walked);
    });

    it('is refused when the record has another owner by the time it runs', async () => {
      driver.seed('doc', { id: 'd1', name: 'Doc', owner_id: 'u_other' });
      await expect(remove()).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
      expect(driver.removed).toEqual([]);
    });

    it('given to somebody else during the walk, the record stays; a store that can neither hold it nor roll back has lost the lines', async () => {
      const remove1 = driver.delete;
      driver.delete = async (o: string, id: string) => {
        if (o === 'line') driver.seed('doc', { id: 'd1', name: 'Doc', owner_id: 'u_other' });
        return remove1.call(driver, o, id);
      };
      await expect(remove()).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
      expect(driver.ids('doc')).toEqual(['d1']);
      expect(driver.ids('line')).toEqual([]);
      expect(driver.ids('sys_recycle_bin')).toEqual([]);
    });

    it('is refused on a driver that cannot delete by a condition, and the delete grant is not', async () => {
      driver.deleteMany = undefined;
      await expect(remove()).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
      expect(driver.removed).toEqual([]);
      onlyBasis = false;
      await remove();
      expect(driver.ids('doc')).toEqual([]);
    });

    it('and for a holder of the delete grant as well, it is then the delete they always had', async () => {
      driver.seed('doc', { id: 'd1', name: 'Doc', owner_id: 'u_other' });
      onlyBasis = false;
      await remove();
      expect(driver.removed).toContain('doc/d1');
      for (const { object, carried } of judged.slice(1)) expect(carried, object).toEqual({});
    });
  });

  it('is refused where no recycle bin keeps the record', async () => {
    await boot([doc, child('line', 'doc'), child('sub', 'line')]);
    await expect(remove()).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(driver.removed).toEqual([]);
  });

  it('does not take a platform record for a line: the entry would not bring it back', async () => {
    await boot([bin, doc, child('line', 'doc'), child('sub', 'line'), child('sys_mark', 'doc')]);
    driver.seed('sys_mark', { id: 'm1', name: 'Mark', up: 'd1' });
    await remove();
    const mark = judged.filter((j) => j.object === 'sys_mark');
    expect(mark.length).toBeGreaterThan(0);
    for (const { carried } of mark) expect(carried).toEqual({});
  });

  it.each([
    ['restrict', { deleteBehavior: 'restrict' }, 'l2'],
    ['a required lookup', { required: true }, 'l2'],
    ['a required list of lookups', { required: true, multiple: true }, ['l1', 'l2']],
  ])('a line held from outside by %s refuses before a row goes', async (_title, behavior, line) => {
    await boot([bin, doc, child('line', 'doc'), child('sub', 'line'), holder(behavior)]);
    driver.seed('holder', { id: 'h1', line });
    await expect(remove()).rejects.toMatchObject({ code: 'DELETE_RESTRICTED', status: 409 });
    expect(driver.removed).toEqual([]);
  });
});
