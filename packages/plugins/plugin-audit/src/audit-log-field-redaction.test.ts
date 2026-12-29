// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#21155] The compliance ledger's before/after snapshots, served to a reader
 * the security service answers may not read a field of the parent record.
 *
 * The CRUD mirror (`audit-writers.ts`) writes one `sys_audit_log` row per
 * record write, once, as the system; its snapshot columns carry the parent
 * record's field values. Every door onto the ledger lists it through the
 * engine, so the narrowing lives on the engine's read middleware and is
 * pinned here through the real chain.
 *
 * ## Why a real engine, a real driver and the real plugin
 *
 * The rows are written by the real audit writer and read back through the real
 * engine middleware chain, with the redaction mounted by `AuditPlugin` itself
 * at `kernel:ready` — a seam that stops being mounted fails here like one that
 * was never written.
 *
 * ## The one stand-in
 *
 * The security service. It answers the two contract members the redaction
 * asks (`getReadableFields`, `getQueryableFields`) per reader, in the shape
 * the contract defines: a field served MASKED is readable and not queryable; a
 * field not served is in neither. Which declaration produces which answer is
 * the security plugin's derivation, pinned on a real boot in the dogfood suite
 * (`audit-log-field-values.dogfood.test.ts`); here the double stands in for it
 * so every fail-closed branch is reachable.
 *
 * ## Rows no non-system door serves
 *
 * [#21175] The ledger's parent-record read gate (`audit-log-read-visibility.ts`)
 * composes on the same chain: a row about a record that no longer exists — the
 * `delete` row, and the deleted record's other rows — or one naming a record
 * the gate cannot judge is not served to any caller that is not system
 * context. What the redaction does with such a row is therefore pinned on the
 * seam's own function ({@link redactAuditLogRows}) over the row at rest, and
 * the read path pins that it is not served at all.
 *
 * ⚠️ Disclosure discipline: no test title states a value.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import type { EngineQueryOptions } from '@objectstack/spec/data';

import { AuditPlugin } from './audit-plugin.js';
import { LEDGER_ROWS_SERVED_AS_WRITTEN, redactAuditLogRows } from './audit-log-field-redaction.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const LEDGER = 'sys_audit_log';
const ITEM = 'alr_item';
const HARNESS_PACKAGE = 'com.objectstack.audit.test.audit-log-field-redaction';

const SYS = { isSystem: true } as const;
/** A field of the item is served to this reader MASKED. */
const MASKED_READER = { userId: 'u_masked', tenantId: 'org_1', positions: ['org_member'] };
/** A field of the item is not served to this reader. */
const UNSERVED_READER = { userId: 'u_unserved', tenantId: 'org_1', positions: ['org_member'] };
/** Served every field — the control. */
const CONTROL = { userId: 'u_control', tenantId: 'org_1', positions: ['org_member'] };
/** The security service answers nothing about masking for this reader. */
const NO_QUERYABLE_READER = { userId: 'u_noq', tenantId: 'org_1', positions: ['org_member'] };
/** The security service answers this reader in a shape the contract does not define. */
const MALFORMED_READER = { userId: 'u_malformed', tenantId: 'org_1', positions: ['org_member'] };

/** Synthetic values, one per field per version, and one per field of the deleted record. */
const V = {
  masked1: 'ALRMASKEDONE31', masked2: 'ALRMASKEDTWO32', maskedDel: 'ALRMASKEDDEL33',
  unserved1: 'ALRUNSERVEDONE34', unserved2: 'ALRUNSERVEDTWO35', unservedDel: 'ALRUNSERVEDDEL36',
  open1: 'ALROPENONE37', open2: 'ALROPENTWO38', openDel: 'ALROPENDEL39',
  foreign: 'ALRFOREIGN40',
};
const MASKED_VALUES = [V.masked1, V.masked2, V.maskedDel];
const UNSERVED_VALUES = [V.unserved1, V.unserved2, V.unservedDel];
const OPEN_VALUES = [V.open1, V.open2, V.openDel];

const itemObject = {
  name: ITEM,
  label: 'Ledger Redaction Item',
  fields: {
    name: { name: 'name', label: 'Name', type: 'text' as const },
    f_masked: { name: 'f_masked', label: 'Masked', type: 'text' as const },
    f_unserved: { name: 'f_unserved', label: 'Unserved', type: 'text' as const },
    f_open: { name: 'f_open', label: 'Open', type: 'text' as const },
  },
};

type Row = Record<string, any>;
const snap = (row: Row | undefined, col: 'old_value' | 'new_value') =>
  typeof row?.[col] === 'string' ? JSON.parse(row[col]) : row?.[col];

describe('[#21155] sys_audit_log before/after snapshots are served through the security service answer', () => {
  let kernel: ObjectKernel;
  let engine: ObjectQL;
  const ids: Record<'live' | 'deleted', string> = { live: '', deleted: '' };
  const rowIds: Record<'created' | 'updated' | 'deleted' | 'config' | 'roster' | 'opaque' | 'orphan' | 'foreign', string> =
    {} as never;

  /** All fields of `object`: `id` plus the engine registry's field map — the
   * universe the security plugin answers over. */
  const allFields = (object: string): string[] | undefined => {
    const schema = (engine as any).getSchema(object);
    return schema ? ['id', ...Object.keys((schema.fields ?? {}) as Record<string, unknown>)] : undefined;
  };

  /** The double: the two contract members, answered per reader. */
  const security = {
    async getReadableFields(object: string, context?: any): Promise<string[] | undefined> {
      const all = allFields(object);
      if (!all) return undefined;
      if (context?.isSystem) return all;
      if (context?.userId === UNSERVED_READER.userId && object === ITEM) return all.filter((f) => f !== 'f_unserved');
      return all;
    },
    async getQueryableFields(object: string, context?: any): Promise<string[] | undefined> {
      const readable = (await security.getReadableFields(object, context)) ?? [];
      if (context?.userId === NO_QUERYABLE_READER.userId) return undefined;
      if (context?.userId === MALFORMED_READER.userId) return { not: 'a list' } as never;
      if (context?.userId === MASKED_READER.userId && object === ITEM) return readable.filter((f) => f !== 'f_masked');
      return readable;
    },
  };

  const read = (context: EngineQueryOptions['context'], extra: EngineQueryOptions = {}) =>
    engine.find(LEDGER, { orderBy: [{ field: 'created_at', order: 'asc' }], context, ...extra }) as Promise<Row[]>;
  const byId = (rows: Row[], key: keyof typeof rowIds) => rows.find((r) => r.id === rowIds[key]);
  const mirrorRows = (rows: Row[]) => rows.filter((r) => [rowIds.created, rowIds.updated, rowIds.deleted].includes(r.id));
  /** The rows of the live record the read path serves a non-system reader. */
  const LIVE_MIRROR_ROWS = 2;
  /** One row as stored, through the redaction seam's own function, for `context`. */
  const redactedAtRest = async (key: keyof typeof rowIds, context: Record<string, unknown>): Promise<Row> => {
    const row = (await engine.findOne(LEDGER, { where: { id: rowIds[key] }, context: SYS })) as Row;
    expect(row?.id, `the ${key} row is at rest`).toBe(rowIds[key]);
    await redactAuditLogRows([row], security, context);
    return row;
  };

  beforeAll(async () => {
    kernel = new ObjectKernel({ logger: { level: 'silent' } });
    await kernel.use(new ObjectQLPlugin());
    await kernel.use({
      name: 'test.security-double',
      version: '0.0.0',
      init: async (ctx: any) => ctx.registerService('security', security),
      start: async () => {},
    } as any);
    await kernel.use(new AuditPlugin());
    await kernel.bootstrap();

    engine = kernel.getService<ObjectQL>('objectql');
    const driver = new SqliteWasmDriver({ filename: ':memory:' });
    await driver.connect();
    engine.registerDriver(driver, true);
    engine.registry.registerObject(itemObject as any, HARNESS_PACKAGE);
    await engine.syncSchemas();
    // A real `single` install's Default Organization: the system writes below
    // derive it (ADR-0131 D9), as a fresh NOT NULL tenant column requires (D1).
    await installDefaultOrganization(engine);

    // Every record-write row below is written by the real audit writer's CRUD mirror.
    ids.live = (await engine.insert(
      ITEM,
      { name: 'item', f_masked: V.masked1, f_unserved: V.unserved1, f_open: V.open1 },
      { context: SYS },
    )).id;
    await engine.update(
      ITEM,
      { f_masked: V.masked2, f_unserved: V.unserved2, f_open: V.open2 },
      { where: { id: ids.live }, context: SYS },
    );
    ids.deleted = (await engine.insert(
      ITEM,
      { name: 'gone', f_masked: V.maskedDel, f_unserved: V.unservedDel, f_open: V.openDel },
      { context: SYS },
    )).id;
    await engine.delete(ITEM, { where: { id: ids.deleted }, context: SYS });

    const atRest = (await engine.find(LEDGER, { where: { object_name: ITEM }, context: SYS })) as Row[];
    const idOf = (pick: (r: Row) => boolean) => String(atRest.find(pick)?.id ?? '');
    rowIds.created = idOf((r) => r.action === 'create' && r.record_id === ids.live);
    rowIds.updated = idOf((r) => r.action === 'update' && r.record_id === ids.live);
    rowIds.deleted = idOf((r) => r.action === 'delete' && r.record_id === ids.deleted);

    // Rows other writers put on the ledger, in their writers' shapes: the
    // deployment notice's hide and the administrator roster (the two rows
    // served as written, neither a parent's field map), and three record-write
    // rows the mirror's own shape cannot judge. Each
    // carries the Default Organization: a row with no `tenant_id` is a
    // deployment-level row, served to the platform administrator alone
    // (#26750), and every reader here is an organization reader.
    const stamp = new Date().toISOString();
    const extra: Array<[keyof typeof rowIds, Row]> = [
      ['config', { action: 'config_change', object_name: null, new_value: JSON.stringify({ hidden: true, fingerprint: 'fp', findings: ['f1'] }) }],
      ['roster', { action: 'platform_admin_standing_change', object_name: 'sys_user', old_value: null, new_value: JSON.stringify([{ entry: 'e', userId: null }]) }],
      ['opaque', { action: 'update', object_name: ITEM, record_id: ids.live, old_value: `not json ${V.unserved1}`, new_value: JSON.stringify([V.unserved2]) }],
      ['orphan', { action: 'update', object_name: null, record_id: ids.live, old_value: JSON.stringify({ f_unserved: V.unserved1 }) }],
      ['foreign', { action: 'create', object_name: 'alr_not_registered', record_id: 'x1', new_value: JSON.stringify({ any: V.foreign }) }],
    ];
    for (const [key, row] of extra) {
      rowIds[key] = String((await engine.insert(
        LEDGER,
        { ...row, tenant_id: DEFAULT_ORGANIZATION_ID, created_at: stamp },
        { context: SYS },
      )).id);
    }
  }, 120_000);

  afterAll(async () => {
    if (kernel) {
      await Promise.race([kernel.shutdown(), new Promise<void>((r) => setTimeout(r, 10_000))]);
    }
  }, 30_000);

  // ── the scene ───────────────────────────────────────────────────────────

  it('control: at rest, the create, update and delete snapshots carry every value this file reasons about', async () => {
    const rows = await read(SYS);
    for (const id of Object.values(rowIds)) expect(id).toBeTruthy();
    const blob = JSON.stringify(mirrorRows(rows));
    for (const v of [...MASKED_VALUES, ...UNSERVED_VALUES, ...OPEN_VALUES]) expect(blob).toContain(v);
    expect(snap(byId(rows, 'created'), 'new_value')).toHaveProperty('f_masked', V.masked1);
    expect(snap(byId(rows, 'updated'), 'old_value')).toHaveProperty('f_unserved', V.unserved1);
    expect(snap(byId(rows, 'deleted'), 'old_value')).toHaveProperty('f_unserved', V.unservedDel);
  });

  // ── the name of a downloaded file ───────────────────────────────────────

  it('[#46318] a download row keeps its file name only for a reader served the field that holds the file', async () => {
    const stored = async (file_name: string, metadata: unknown, object_name: string | null = ITEM) => String((await engine.insert(
      LEDGER,
      { action: 'download', object_name, record_id: ids.live, file_name, metadata: JSON.stringify(metadata), tenant_id: DEFAULT_ORGANIZATION_ID, created_at: new Date().toISOString() },
      { context: SYS },
    )).id);
    const inField = await stored('in-a-field.pdf', { file_id: 'f1', field: 'f_unserved' });
    const attached = await stored('attached.pdf', { file_id: 'f2' });
    try {
      const nameFor = async (context: any, id: string, extra: EngineQueryOptions = {}) => {
        const rows = await read(context, { where: { action: 'download' }, ...extra });
        const row = rows.find((r) => r.id === id);
        expect(row, 'the row itself is served').toBeDefined();
        return { name: row!.file_name ?? null, columns: Object.keys(row!) };
      };
      expect((await nameFor(CONTROL, inField)).name).toBe('in-a-field.pdf');
      expect((await nameFor(UNSERVED_READER, inField)).name).toBeNull();
      // An attachment is no field's value: whoever reads the record sees its name.
      expect((await nameFor(UNSERVED_READER, attached)).name).toBe('attached.pdf');
      // A projection without `metadata` is judged the same, and gains no column.
      const projected = await nameFor(UNSERVED_READER, inField, { fields: ['id', 'file_name'] });
      expect(projected.name).toBeNull();
      expect(projected.columns).not.toContain('metadata');
    } finally {
      for (const id of [inField, attached]) await engine.delete(LEDGER, { where: { id }, context: SYS });
    }
  });

  // ── a field served masked ───────────────────────────────────────────────

  it('masked: no ledger row served to the reader carries the stored value of a field it is served masked', async () => {
    const rows = mirrorRows(await read(MASKED_READER));
    expect(rows).toHaveLength(LIVE_MIRROR_ROWS);
    const blob = JSON.stringify([...rows, await redactedAtRest('deleted', MASKED_READER)]);
    for (const v of MASKED_VALUES) expect(blob).not.toContain(v);
  });

  it('masked: the create, update and delete snapshots keep the served fields and drop that field', async () => {
    const rows = await read(MASKED_READER);
    const created = snap(byId(rows, 'created'), 'new_value');
    expect(created).not.toHaveProperty('f_masked');
    expect(created).toHaveProperty('f_open', V.open1);
    expect(created).toHaveProperty('f_unserved', V.unserved1);
    for (const col of ['old_value', 'new_value'] as const) {
      const updated = snap(byId(rows, 'updated'), col);
      expect(updated).not.toHaveProperty('f_masked');
      expect(updated).toHaveProperty('f_open');
    }
    expect(byId(rows, 'deleted')).toBeUndefined();
    const deleted = snap(await redactedAtRest('deleted', MASKED_READER), 'old_value');
    expect(deleted).not.toHaveProperty('f_masked');
    expect(deleted).toHaveProperty('f_open', V.openDel);
  });

  // ── a field not served ──────────────────────────────────────────────────

  it('not served: no ledger row served to the reader carries a value of a field it may not read', async () => {
    const rows = mirrorRows(await read(UNSERVED_READER));
    expect(rows).toHaveLength(LIVE_MIRROR_ROWS);
    const blob = JSON.stringify([...rows, await redactedAtRest('deleted', UNSERVED_READER)]);
    for (const v of UNSERVED_VALUES) expect(blob).not.toContain(v);
  });

  it('not served: the field masked for another reader is not withheld from this one', async () => {
    const blob = JSON.stringify([...mirrorRows(await read(UNSERVED_READER)), await redactedAtRest('deleted', UNSERVED_READER)]);
    for (const v of [...MASKED_VALUES, ...OPEN_VALUES]) expect(blob).toContain(v);
  });

  // ── the control ─────────────────────────────────────────────────────────

  it('control: a reader served every field reads every snapshot byte-identical to the row at rest', async () => {
    const atRest = await read(SYS);
    const served = await read(CONTROL);
    for (const key of ['created', 'updated'] as const) {
      for (const col of ['old_value', 'new_value'] as const) {
        expect(byId(served, key)?.[col]).toBe(byId(atRest, key)?.[col]);
      }
    }
    const deleted = await redactedAtRest('deleted', CONTROL);
    expect(deleted.old_value).toBe(byId(atRest, 'deleted')?.old_value);
  });

  // ── the doors the ledger is read through ───────────────────────────────

  it('findOne: the by-id read is redacted like the list', async () => {
    const row = (await engine.findOne(LEDGER, { where: { id: rowIds.updated }, context: UNSERVED_READER })) as Row;
    expect(row?.id).toBe(rowIds.updated);
    expect(JSON.stringify(row)).not.toContain(V.unserved2);
    expect(snap(row, 'new_value')).toHaveProperty('f_open', V.open2);
  });

  it('a projection naming only the snapshot columns is redacted the same, and gains no column', async () => {
    const rows = await read(MASKED_READER, {
      where: { object_name: ITEM, record_id: ids.live },
      fields: ['id', 'old_value', 'new_value'],
    });
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(rows)).not.toContain(V.masked2);
    for (const row of rows) {
      expect(row).not.toHaveProperty('object_name');
      expect(row).not.toHaveProperty('action');
    }
    expect(JSON.stringify(rows)).toContain(V.open2);
  });

  // ── rows the mirror did not write in its shape ─────────────────────────

  it('the two rows served as written keep their snapshots: neither is a parent record field map', async () => {
    const config = await redactedAtRest('config', UNSERVED_READER);
    expect(snap(config, 'new_value')).toEqual({ hidden: true, fingerprint: 'fp', findings: ['f1'] });
    const roster = await redactedAtRest('roster', UNSERVED_READER);
    expect(snap(roster, 'new_value')).toEqual([{ entry: 'e', userId: null }]);
  });

  it('fail closed: a record-write snapshot that is not a JSON object is dropped whole', async () => {
    const row = byId(await read(UNSERVED_READER), 'opaque');
    expect(row).toBeTruthy();
    expect(row).not.toHaveProperty('old_value');
    expect(row).not.toHaveProperty('new_value');
  });

  it('fail closed: a record-write row naming no parent object loses its snapshots', async () => {
    expect(byId(await read(CONTROL), 'orphan')).toBeUndefined();
    const row = await redactedAtRest('orphan', CONTROL);
    expect(row).not.toHaveProperty('old_value');
  });

  it('fail closed: a reader the service cannot answer masking for keeps no snapshot field value', async () => {
    const rows = await read(NO_QUERYABLE_READER);
    const blob = JSON.stringify([...mirrorRows(rows), await redactedAtRest('deleted', NO_QUERYABLE_READER)]);
    for (const v of [...MASKED_VALUES, ...UNSERVED_VALUES, ...OPEN_VALUES]) expect(blob).not.toContain(v);
    expect(snap(byId(rows, 'updated'), 'new_value')).toEqual({});
  });

  it('fail closed: an answer the contract does not define strips every snapshot of the read', async () => {
    const rows = await read(MALFORMED_READER);
    expect(mirrorRows(rows)).toHaveLength(LIVE_MIRROR_ROWS);
    for (const row of rows) {
      expect(row).not.toHaveProperty('old_value');
      expect(row).not.toHaveProperty('new_value');
    }
  });

  it('no answer: a row about an object the installed security service cannot resolve keeps no snapshot', async () => {
    expect(byId(await read(UNSERVED_READER), 'foreign')).toBeUndefined();
    const row = await redactedAtRest('foreign', UNSERVED_READER);
    expect(row.id).toBe(rowIds.foreign);
    expect(row).not.toHaveProperty('new_value');
    expect(JSON.stringify(row)).not.toContain(V.foreign);
  });

  it('no service installed: a row about an object no answer exists for is served as written', async () => {
    const row = (await engine.findOne(LEDGER, { where: { id: rowIds.foreign }, context: SYS })) as Row;
    await redactAuditLogRows([row], undefined, UNSERVED_READER);
    expect(JSON.stringify(row)).toContain(V.foreign);
  });

  it('a system read is not redacted', async () => {
    const blob = JSON.stringify(mirrorRows(await read(SYS)));
    for (const v of [V.masked2, V.unserved2, V.unservedDel]) expect(blob).toContain(v);
  });
});

// ---------------------------------------------------------------------------
// [#30923] A settings write's `config_change` row
// ---------------------------------------------------------------------------

/**
 * [#30923] service-settings' `config_change` row carries the setting's value
 * before and after, readable for a key that is not secret-valued: one field of
 * the settings store the row names (`sys_setting`, or `sys_platform_setting`
 * for a global value), with its digest. A reader whose field-level security
 * masks that field is served neither the value nor its fingerprint, as the
 * CRUD mirror's row about the same write is narrowed; which setting changed
 * stays.
 *
 * Pinned on the seam's own function over rows in the writer's shape: the writer
 * is service-settings, which this package does not depend on. Its read-path
 * mount is the one the scene above pins.
 */
describe('[#30923] a config_change row is narrowed by the settings store\'s `value` field', () => {
  const S = { before: 'ALRSETTINGBEFORE41', after: 'ALRSETTINGAFTER42' };
  const STORES = ['sys_setting', 'sys_platform_setting'];
  const STORE_FIELDS = ['id', 'namespace', 'key', 'scope', 'value', 'value_enc', 'encrypted'];
  /** The settings store's `value` is served to this reader MASKED. */
  const MASKS_VALUE = { userId: 'u_settings_masked', tenantId: 'org_1' };
  /** Served every field of the settings stores — the control. */
  const SERVED_VALUE = { userId: 'u_settings_control', tenantId: 'org_1' };

  const settingsSecurity = {
    async getReadableFields(object: string): Promise<string[] | undefined> {
      return STORES.includes(object) ? STORE_FIELDS : undefined;
    },
    async getQueryableFields(object: string, context?: any): Promise<string[] | undefined> {
      const readable = (await settingsSecurity.getReadableFields(object)) ?? [];
      return context?.userId === MASKS_VALUE.userId ? readable.filter((f) => f !== 'value') : readable;
    },
  };
  const WHICH = { namespace: 'auth', key: 'allowed_ip_ranges', scope: 'global' };
  const side = (value: string) => JSON.stringify({ ...WHICH, value, digest: 'sha256:' + 'ab'.repeat(32) });
  const configRow = (object_name: string | null): Row => ({
    id: 'cc1',
    action: 'config_change',
    object_name,
    record_id: 'set1',
    old_value: side(S.before),
    new_value: side(S.after),
  });

  for (const store of STORES) {
    it(`masked on ${store}: neither side keeps the value or its digest, and which setting changed stays`, async () => {
      const row = configRow(store);
      await redactAuditLogRows([row], settingsSecurity, MASKS_VALUE);
      expect(snap(row, 'old_value')).toEqual(WHICH);
      expect(snap(row, 'new_value')).toEqual(WHICH);
      expect(JSON.stringify(row)).not.toContain(S.before);
      expect(JSON.stringify(row)).not.toContain(S.after);
    });
  }

  it('control: a reader served the store\'s value reads both sides byte-identical to the row at rest', async () => {
    const row = configRow('sys_setting');
    const atRest = { ...row };
    await redactAuditLogRows([row], settingsSecurity, SERVED_VALUE);
    expect(row).toEqual(atRest);
    expect(snap(row, 'new_value').value).toBe(S.after);
  });

  it('a config_change row naming no settings store is served as written', async () => {
    const row = configRow(null);
    const atRest = { ...row };
    await redactAuditLogRows([row], settingsSecurity, MASKS_VALUE);
    expect(row).toEqual(atRest);
  });

  it('fail closed: a settings config_change snapshot that is not a JSON object is dropped', async () => {
    const row = { ...configRow('sys_setting'), old_value: `not json ${S.before}` };
    await redactAuditLogRows([row], settingsSecurity, SERVED_VALUE);
    expect(row).not.toHaveProperty('old_value');
    expect(snap(row, 'new_value').value).toBe(S.after);
  });
});

// ---------------------------------------------------------------------------
// Every row naming a parent object is judged, whatever its action
// ---------------------------------------------------------------------------

/**
 * A ledger row that names a parent object and carries a snapshot is judged by
 * that object's field answer whatever its action: a `restore` or `import` row,
 * or an action this package does not know, takes the narrowing a record write
 * takes. Only the rows `LEDGER_ROWS_SERVED_AS_WRITTEN` lists, each by its
 * action AND its stamped `object_name`, keep their snapshots as written.
 *
 * Pinned on the seam's own function, over rows in the shapes a writer could
 * store, under each answer the security service can give about the parent:
 * narrowed (a field withheld, or none served), no answer (`undefined`), and a
 * throw. Its read-path mount is the one the first scene pins.
 */
describe('a ledger row naming a parent object is judged whatever its action', () => {
  const OBJ = 'alr_judged_item';
  const FIELDS = ['id', 'name', 'f_secret', 'f_open'];
  const SECRET = 'ALRJUDGEDSECRET51';
  const OPEN = 'ALRJUDGEDOPEN52';
  const READER = { userId: 'u_judged', tenantId: 'org_1' };

  /** Served every field but `f_secret`. */
  const narrowed = {
    async getReadableFields(object: string) { return object === OBJ || object === 'sys_user' ? FIELDS.filter((f) => f !== 'f_secret') : undefined; },
    async getQueryableFields(object: string) { return object === OBJ || object === 'sys_user' ? FIELDS.filter((f) => f !== 'f_secret') : undefined; },
  };
  /** Served no field of the parent. */
  const none = {
    async getReadableFields() { return ['id']; },
    async getQueryableFields() { return []; },
  };
  /** No answer for the parent: an object no longer registered. */
  const noAnswer = {
    async getReadableFields() { return undefined; },
    async getQueryableFields() { return undefined; },
  };
  /** The answer could not be had. */
  const throws = {
    async getReadableFields(): Promise<string[]> { throw new Error('answer failed'); },
    async getQueryableFields(): Promise<string[]> { throw new Error('answer failed'); },
  };
  const control = {
    async getReadableFields() { return FIELDS; },
    async getQueryableFields() { return FIELDS; },
  };

  const snapshot = JSON.stringify({ name: 'n', f_secret: SECRET, f_open: OPEN });
  const rowOf = (action: string, object_name: string | null = OBJ): Row => ({
    id: `r_${action}`, action, object_name, record_id: 'x1', old_value: snapshot, new_value: snapshot,
  });
  const JUDGED_ACTIONS = ['restore', 'import', 'export', 'an_action_no_writer_here_uses', 'create', 'update', 'delete'];

  for (const action of JUDGED_ACTIONS) {
    it(`${action}: a field the reader is not served is dropped from both sides; the rest stays`, async () => {
      const row = rowOf(action);
      await redactAuditLogRows([row], narrowed, READER);
      expect(snap(row, 'old_value')).toEqual({ name: 'n', f_open: OPEN });
      expect(snap(row, 'new_value')).toEqual({ name: 'n', f_open: OPEN });
      expect(JSON.stringify(row)).not.toContain(SECRET);
    });

    it(`${action}: a reader served no field keeps no value; no answer and a throw strip both snapshots`, async () => {
      const emptied = rowOf(action);
      await redactAuditLogRows([emptied], none, READER);
      expect(snap(emptied, 'old_value')).toEqual({});
      expect(snap(emptied, 'new_value')).toEqual({});
      for (const security of [noAnswer, throws]) {
        const row = rowOf(action);
        await redactAuditLogRows([row], security, READER);
        expect(row).not.toHaveProperty('old_value');
        expect(row).not.toHaveProperty('new_value');
        expect(row).toMatchObject({ id: `r_${action}`, action, object_name: OBJ });
      }
    });
  }

  it('an action no writer here uses, naming no object, loses its snapshots (fail closed)', async () => {
    const row = rowOf('an_action_no_writer_here_uses', null);
    await redactAuditLogRows([row], control, READER);
    expect(row).not.toHaveProperty('old_value');
    expect(row).not.toHaveProperty('new_value');
  });

  it('a judged snapshot that is not a JSON object is dropped whole', async () => {
    const row = { ...rowOf('restore'), old_value: `not json ${SECRET}`, new_value: JSON.stringify([SECRET]) };
    await redactAuditLogRows([row], control, READER);
    expect(row).not.toHaveProperty('old_value');
    expect(row).not.toHaveProperty('new_value');
  });

  it('CONTROL: a reader served every field reads a judged row byte-identical to the row at rest', async () => {
    for (const action of JUDGED_ACTIONS) {
      const row = rowOf(action);
      const atRest = { ...row };
      await redactAuditLogRows([row], control, READER);
      expect(row, action).toEqual(atRest);
    }
  });

  it('CONTROL: with no security service installed every row is served as written', async () => {
    const row = rowOf('restore');
    const atRest = { ...row };
    await redactAuditLogRows([row], undefined, READER);
    expect(row).toEqual(atRest);
  });

  it('the rows served as written are named by action AND object, and nothing else is', () => {
    expect(LEDGER_ROWS_SERVED_AS_WRITTEN).toEqual([
      { action: 'platform_admin_standing_change', objectName: 'sys_user' },
      { action: 'config_change', objectName: null },
    ]);
  });

  it('the administrator roster row and the notice hide row keep their snapshots under every answer', async () => {
    const roster = JSON.stringify([{ entry: 'e', userId: 'u1' }]);
    const hide = JSON.stringify({ hidden: true, fingerprint: 'fp', findings: ['f1'] });
    for (const security of [narrowed, none, noAnswer, throws]) {
      const rows: Row[] = [
        { id: 'roster', action: 'platform_admin_standing_change', object_name: 'sys_user', old_value: null, new_value: roster },
        { id: 'hide', action: 'config_change', object_name: null, new_value: hide },
        { id: 'hide_unprojected', action: 'config_change', new_value: hide },
      ];
      const atRest = rows.map((row) => ({ ...row }));
      await redactAuditLogRows(rows, security, READER);
      expect(rows).toEqual(atRest);
    }
  });

  it('an exempt action on another object is judged: the pair, not the action, is the exemption', async () => {
    for (const action of ['platform_admin_standing_change', 'config_change']) {
      const row = rowOf(action);
      await redactAuditLogRows([row], narrowed, READER);
      expect(JSON.stringify(row), action).not.toContain(SECRET);
      expect(snap(row, 'new_value'), action).toEqual({ name: 'n', f_open: OPEN });
    }
  });
});
