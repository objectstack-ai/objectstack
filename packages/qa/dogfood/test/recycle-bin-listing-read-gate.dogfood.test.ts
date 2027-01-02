// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// authz-row: recycle-bin-listing-read
//
// The recycle bin's listings show an object's entries, counts and stored
// values only to a caller who may read that object, driven end to end over
// HTTP: `GET /data/OBJECT/recycle-bin` and the overview `GET /data/recycle-bin`
// answer a manager as `GET /data/OBJECT` does, for an object whose
// `requiredPermissions` name a capability in each of its forms. Restore is
// judged by the object gate for its own verb, and its answer per object is
// pinned beside the listing's. An entry of a master carries its details' rows,
// and each row's values are shown by the row's own object: who may read it, and
// whether its API exposes `get`. An entry whose name field is a formula shows
// the computed name only to a caller who may read what the formula reads.
//
// The unit layers: `@objectstack/plugin-security`
// `recycle-bin-doors-required-permissions.test.ts` (the engine with the real
// security plugin) and `@objectstack/objectql` `recycle-bin/list.test.ts`.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
// Pays the first load at collection, never inside a clocked hook or case.
import '@objectstack/objectql';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { SecurityPlugin, appSecurityPluginOptions } from '@objectstack/plugin-security';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';

const CAP = 'rbl_open_gated';
/** The stored value every seeded row carries; a served row shows it, a refusal never does. */
const stored = (object: string) => `STORED-${object}`;

const rblObject = (name: string, requiredPermissions?: unknown, fields: Record<string, unknown> = {}, enable?: unknown) => ObjectSchema.create({
  name,
  label: name,
  sharingModel: 'public_read_write',
  ...(requiredPermissions ? { requiredPermissions } : {}),
  ...(enable ? { enable } : {}),
  fields: {
    title: Field.text({ label: 'Title', required: true }),
    note: Field.text({ label: 'Note' }),
    ...fields,
  },
} as never);

/** Gated in the list form, then on one operation each, then not at all. */
const OBJECTS = ['rbl_list', 'rbl_read', 'rbl_update', 'rbl_delete', 'rbl_open'] as const;
type ObjectName = (typeof OBJECTS)[number];
/** Three details of `rbl_open`: one gated on read, one no caller has a grant on, one every manager may read and whose API is closed. */
const DETAILS = ['rbl_detail_gated', 'rbl_detail_ungranted', 'rbl_detail_closed'] as const;
/**
 * Three objects whose name field is a formula over what only the capability
 * opens: a field of the record, a field of a record it points at, and a record
 * of an object gated on read.
 */
const NAMED = ['rbl_named_by_field', 'rbl_named_by_related_field', 'rbl_named_by_related_record'] as const;
/** The objects the two managing sets grant. */
const MANAGED = [...OBJECTS, 'rbl_detail_gated', 'rbl_detail_closed', ...NAMED];
const master = () => ({ master: Field.masterDetail('rbl_open', { label: 'Master' } as never) });

/** A field whose value only a holder of the capability reads. */
const gatedText = () => Field.text({ label: 'Gated', requiredPermissions: [CAP] } as never);
const namedObject = (name: string, expression: string, fields: Record<string, unknown>) => ObjectSchema.create({
  name,
  label: name,
  nameField: 'title',
  sharingModel: 'public_read_write',
  fields: {
    note: Field.text({ label: 'Note' }),
    title: Field.formula({ label: 'Title', returnType: 'text', expression } as never),
    ...fields,
  },
} as never);

const grantOn = (names: readonly string[], grant: Record<string, boolean>) =>
  Object.fromEntries(names.map((name) => [name, { allowRead: true, ...grant }]));

const rblStack = defineStack({
  manifest: {
    id: 'com.dogfood.recycle-bin-listing', namespace: 'rbl', version: '0.0.0', type: 'app',
    name: 'Recycle bin listing', description: 'Objects gated by a capability, in every form of requiredPermissions.',
  },
  objects: [
    rblObject('rbl_list', [CAP]),
    rblObject('rbl_read', { read: [CAP] }),
    rblObject('rbl_update', { update: [CAP] }),
    rblObject('rbl_delete', { delete: [CAP] }),
    rblObject('rbl_open', undefined, { gated: gatedText() }),
    rblObject('rbl_detail_gated', { read: [CAP] }, master()),
    rblObject('rbl_detail_ungranted', undefined, master()),
    rblObject('rbl_detail_closed', undefined, master(), { apiEnabled: false }),
    namedObject('rbl_named_by_field', 'record.gated', { gated: gatedText() }),
    namedObject('rbl_named_by_related_field', "record.related.?gated.orValue('')", { related: Field.lookup('rbl_open', { label: 'Related' } as never) }),
    namedObject('rbl_named_by_related_record', "record.related.?title.orValue('')", { related: Field.lookup('rbl_read', { label: 'Related' } as never) }),
  ],
  capabilities: [{ name: CAP, label: 'Open gated records', description: 'Opens the gated objects.' }],
  permissions: [
    { name: 'rbl_manager', label: 'Bin manager', objects: grantOn(MANAGED, { manageRecycleBin: true }) },
    { name: 'rbl_modify_all', label: 'Modify All', objects: grantOn(MANAGED, { viewAllRecords: true, modifyAllRecords: true }) },
    { name: 'rbl_reader', label: 'Reader', objects: grantOn(OBJECTS, {}) },
    { name: 'rbl_capability', label: 'Capability', objects: {}, systemPermissions: [CAP] },
  ],
} as never);

const CALLERS = {
  manager: ['rbl_manager'],
  modify_all: ['rbl_modify_all'],
  manager_with_capability: ['rbl_manager', 'rbl_capability'],
  reader: ['rbl_reader'],
  no_grant: [],
} as const;
type Caller = keyof typeof CALLERS;

const every = (status: number): Record<ObjectName, number> =>
  Object.fromEntries(OBJECTS.map((o) => [o, status])) as Record<ObjectName, number>;

/** `GET /data/OBJECT`: what each caller may read. */
const READ: Record<Caller, Record<ObjectName, number>> = {
  manager: { ...every(200), rbl_list: 403, rbl_read: 403 },
  modify_all: { ...every(200), rbl_list: 403, rbl_read: 403 },
  manager_with_capability: every(200),
  reader: { ...every(200), rbl_list: 403, rbl_read: 403 },
  no_grant: every(403),
};
/** `GET /data/OBJECT/recycle-bin`: a manager's answer is the read's own; a caller without the grant is refused. */
const LISTING: Record<Caller, Record<ObjectName, number>> = {
  manager: READ.manager,
  modify_all: READ.modify_all,
  manager_with_capability: every(200),
  reader: every(403),
  no_grant: every(403),
};
/** `POST …/:entryId/restore` of an entry someone else deleted: the gate asks the capability for `restore`, an update. */
const RESTORE: Record<Caller, Record<ObjectName, number>> = {
  manager: { ...every(200), rbl_list: 403, rbl_update: 403 },
  modify_all: { ...every(200), rbl_list: 403, rbl_update: 403 },
  manager_with_capability: every(200),
  reader: every(403),
  no_grant: every(403),
};
const callers = Object.keys(CALLERS) as Caller[];
const served = (caller: Caller): string[] => OBJECTS.filter((o) => LISTING[caller][o] === 200).sort();

describe('the recycle bin\'s listings show an object only to a caller who may read it', () => {
  const SYSTEM = { context: { isSystem: true } };
  const token = {} as Record<Caller, string>;
  let stack: VerifyStack;
  let ql: any;

  const call = async (caller: Caller, method: string, path: string, body?: unknown) => {
    const res = await stack.apiAs(token[caller], method, path, body);
    const text = await res.text();
    return { status: res.status, text, json: JSON.parse(text) as any };
  };
  const create = async (object: string, data: Record<string, unknown> = {}): Promise<string> =>
    (await ql.insert(object, { title: object, note: stored(object), ...data }, SYSTEM)).id;
  /** A record of `object` deleted by the system, and its entry's id. */
  const deleted = async (object: string): Promise<string> => {
    const id = await create(object);
    await ql.delete(object, { where: { id }, ...SYSTEM });
    return (await ql.find('sys_recycle_bin', { where: { object_name: object, record_id: id }, ...SYSTEM }))[0].id;
  };

  beforeAll(async () => {
    stack = await bootStack(rblStack as never, {
      security: new SecurityPlugin(appSecurityPluginOptions(rblStack as never)),
    } as never);
    await stack.signIn();
    ql = await stack.kernel.getServiceAsync('objectql');
    for (const caller of callers) {
      const email = `${caller}@rbl.test`;
      token[caller] = await stack.signUp(email);
      const user = await ql.findOne('sys_user', { where: { email }, ...SYSTEM });
      for (const permission_set of CALLERS[caller]) {
        await ql.insert('sys_user_permission_set', { user_id: user.id, permission_set }, SYSTEM);
      }
    }
    for (const object of OBJECTS) await deleted(object);
  }, 120_000);

  afterAll(async () => { await stack?.stop(); });

  for (const caller of callers) {
    it(`${caller}: the listing of each object`, async () => {
      const read = {} as Record<string, number>;
      const listing = {} as Record<string, number>;
      for (const object of OBJECTS) {
        read[object] = (await call(caller, 'GET', `/data/${object}`)).status;
        const bin = await call(caller, 'GET', `/data/${object}/recycle-bin`);
        listing[object] = bin.status;
        if (bin.status === 200) {
          expect(bin.json.data.entries.map((e: any) => e.rows[0].values.note), object).toEqual([stored(object)]);
        } else {
          expect(bin.json.error.code, object).toBe('PERMISSION_DENIED');
          expect(bin.text, object).not.toContain(stored(object));
        }
      }
      expect(read).toEqual(READ[caller]);
      expect(listing).toEqual(LISTING[caller]);
    });

    it(`${caller}: the overview's entries and counts`, async () => {
      const overview = await call(caller, 'GET', '/data/recycle-bin?limit=100');
      expect(overview.status).toBe(200);
      expect(overview.json.data.counts).toEqual(served(caller).map((object) => ({ object, count: 1 })));
      expect(overview.json.data.entries.map((e: any) => [e.object, e.rows[0].values.note]).sort())
        .toEqual(served(caller).map((object) => [object, stored(object)]));

      for (const object of OBJECTS) {
        const one = await call(caller, 'GET', `/data/recycle-bin?object=${object}`);
        expect(one.json.data.counts, object).toEqual(overview.json.data.counts);
        expect(one.json.data.entries.map((e: any) => e.object), object).toEqual(served(caller).includes(object) ? [object] : []);
      }
    });
  }

  // After the listings: the cases below write entries of their own.
  it('a row inside a master\'s entry shows its values only where the row\'s own object exposes `get`, to a caller who may read it', async () => {
    const id = await create('rbl_open');
    for (const detail of DETAILS) await create(detail, { master: id });
    await ql.delete('rbl_open', { where: { id }, ...SYSTEM });

    const shown = {} as Record<string, unknown>;
    const readable = {} as Record<string, unknown>;
    for (const caller of ['manager', 'modify_all', 'manager_with_capability'] as const) {
      const rowsAt = async (path: string) => {
        const { json } = await call(caller, 'GET', path);
        const { rows } = json.data.entries.find((e: any) => e.recordId === id);
        expect(rows.map((r: any) => r.object).sort(), caller).toEqual([...DETAILS, 'rbl_open'].sort());
        for (const row of rows) expect(row.values.id, `${caller} ${row.object}`).toBe(row.id);
        return Object.fromEntries(rows.map((r: any) => [r.object, Object.keys(r.values).length > 1 ? r.values.note : 'id alone']));
      };
      shown[caller] = await rowsAt('/data/rbl_open/recycle-bin');
      expect(await rowsAt('/data/recycle-bin?limit=100'), caller).toEqual(shown[caller]);
      readable[caller] = {
        rbl_detail_gated: (await call(caller, 'GET', '/data/rbl_detail_gated')).status,
        rbl_detail_ungranted: (await call(caller, 'GET', '/data/rbl_detail_ungranted')).status,
        rbl_detail_closed: (await call(caller, 'GET', '/data/rbl_detail_closed')).status,
        // The caller may read the closed object: its API exposure alone keeps the row's `id`.
        closed_explained: (await call(caller, 'POST', '/security/explain', { object: 'rbl_detail_closed', operation: 'read' })).json.allowed,
      };
    }
    const withheld = { rbl_open: stored('rbl_open'), rbl_detail_gated: 'id alone', rbl_detail_ungranted: 'id alone', rbl_detail_closed: 'id alone' };
    expect(shown).toEqual({
      manager: withheld,
      modify_all: withheld,
      manager_with_capability: { ...withheld, rbl_detail_gated: stored('rbl_detail_gated') },
    });
    const refused = { rbl_detail_gated: 403, rbl_detail_ungranted: 403, rbl_detail_closed: 404, closed_explained: true };
    expect(readable).toEqual({
      manager: refused,
      modify_all: refused,
      manager_with_capability: { ...refused, rbl_detail_gated: 200 },
    });
  });

  it('an entry named by a formula shows the name only to a caller who may read what the formula reads', async () => {
    const name = (object: string, n: number) => `NAME-${object}-${n}`;
    const ids = {} as Record<string, string[]>;
    for (const n of [1, 2]) {
      const related = {
        rbl_named_by_related_field: await create('rbl_open', { gated: name('rbl_named_by_related_field', n) }),
        rbl_named_by_related_record: await create('rbl_read', { title: name('rbl_named_by_related_record', n) }),
      } as Record<string, string>;
      for (const object of NAMED) {
        const { id } = await ql.insert(object, {
          note: stored(object),
          ...(related[object] ? { related: related[object] } : { gated: name(object, n) }),
        }, SYSTEM);
        (ids[object] ??= []).push(id);
      }
    }

    const names = (rows: any[], object: string) => ids[object].map((id) => rows.find((r) => r.id === id)?.title ?? null);
    const read = {} as Record<string, Record<string, unknown>>;
    for (const caller of ['manager', 'manager_with_capability'] as const) {
      read[caller] = {};
      for (const object of NAMED) read[caller][object] = names((await call(caller, 'GET', `/data/${object}`)).json.records, object);
    }
    for (const object of NAMED) for (const id of ids[object]) await ql.delete(object, { where: { id }, ...SYSTEM });

    for (const caller of ['manager', 'manager_with_capability'] as const) {
      const overview = await call(caller, 'GET', '/data/recycle-bin?limit=100');
      const shown = {} as Record<string, unknown>;
      for (const object of NAMED) {
        const bin = await call(caller, 'GET', `/data/${object}/recycle-bin`);
        shown[object] = names(bin.json.data.entries.map((e: any) => e.rows[0].values), object);
        const entries = overview.json.data.entries.filter((e: any) => e.object === object);
        expect(names(entries.map((e: any) => e.rows[0].values), object), `${caller} ${object}`).toEqual(shown[object]);
        // The rest of the row is served either way, so a missing name is the name withheld.
        expect(bin.json.data.entries.map((e: any) => e.rows[0].values.note), object).toEqual([stored(object), stored(object)]);
        if (caller === 'manager') expect(bin.text, object).not.toContain('NAME-');
      }
      if (caller === 'manager') expect(overview.text).not.toContain('NAME-');
      // As the same caller's read of the records answered before the delete.
      expect(shown, caller).toEqual(read[caller]);
      expect(shown, caller).toEqual(Object.fromEntries(NAMED.map((object) =>
        [object, caller === 'manager' ? [null, null] : [name(object, 1), name(object, 2)]])));
    }
  });

  for (const caller of callers) {
    it(`${caller}: the restore of an entry someone else deleted`, async () => {
      const restore = {} as Record<string, number>;
      for (const object of OBJECTS) {
        restore[object] = (await call(caller, 'POST', `/data/${object}/recycle-bin/${await deleted(object)}/restore`, {})).status;
      }
      expect(restore).toEqual(RESTORE[caller]);
    });
  }
});
