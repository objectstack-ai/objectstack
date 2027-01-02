// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * End-to-end import integration: the REAL `POST /data/:object/import` route
 * driven by a REAL {@link ObjectQL} engine + {@link ObjectStackProtocolImplementation},
 * a REAL sqlite `:memory:` driver, and real registered objects — no protocol
 * mocks and, since #5704 批次 3 / #5785, no hand-written storage either.
 *
 * Mirrors `export-integration.test.ts`. It proves the server-side coercion +
 * upsert pipeline against the SAME metadata accessor (`getMetaItem`) and write
 * path (`createData`/`updateData`) a deployed server runs: human cells
 * (是→true, 高→high, name→id) become storage values, and writeMode routes each
 * row to create / update / skip.
 *
 * Backend note (#5704 批次 3 / #5785): the store was a hand-written Map until
 * this file moved to `@objectstack/driver-sql` + better-sqlite3 `:memory:`.
 * "Human cell becomes a storage value" is the whole claim of this file, and a
 * Map stores whatever JavaScript value it is handed — `true` stays `true`,
 * `['u1','u2']` stays an array, a number stays a number, no column ever
 * disagrees. The point of the migration is that the round trip now goes through
 * real column types: 是 is coerced to a boolean, written as SQLite's integer 1,
 * and read back as `true`.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import { MetadataManager } from '@objectstack/metadata';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { RestServer } from './rest-server';
import { templateText } from './import-template.js';
import { loadExcelJs } from './xlsx-module.js';
import { installDefaultOrganization } from './default-organization.testkit.js';
import { resolveNamedMapping } from './import-mapping.js';

// ---------------------------------------------------------------------------
// The real backend: better-sqlite3 `:memory:`, constructed the canonical way
// (`examples/app-crm`, `cli db clean`, PR #5715's `makeDefaultDriver()`).
// ---------------------------------------------------------------------------
function makeSqliteDriver() {
  return new SqlDriver({
    client: 'better-sqlite3',
    connection: { filename: ':memory:' },
    useNullAsDefault: true,
  });
}

/** Engines booted by this file, torn down (and their `:memory:` DBs closed) per test. */
const liveEngines: ObjectQL[] = [];
afterEach(async () => {
  while (liveEngines.length) {
    try { await liveEngines.pop()?.destroy(); } catch { /* noop */ }
  }
});

const USER = {
  name: 'user', label: 'User', systemFields: false,
  fields: {
    id: { name: 'id', type: 'text' as const, primaryKey: true },
    name: { name: 'name', type: 'text' as const, label: '姓名' },
    email: { name: 'email', type: 'email' as const, label: '邮箱' },
  },
};

const TASK = {
  name: 'task', label: 'Task', systemFields: false,
  fields: {
    id: { name: 'id', type: 'text' as const, primaryKey: true, label: 'ID' },
    title: { name: 'title', type: 'text' as const, label: '标题' },
    done: { name: 'done', type: 'boolean' as const, label: '完成' },
    priority: {
      name: 'priority', type: 'select' as const, label: '优先级',
      options: [{ label: '高', value: 'high' }, { label: '低', value: 'low' }],
    },
    score: { name: 'score', type: 'number' as const, label: '分数' },
    due: { name: 'due', type: 'date' as const, label: '截止' },
    owner: { name: 'owner', type: 'lookup' as const, label: '负责人', reference: 'user', displayField: 'name' },
    members: { name: 'members', type: 'lookup' as const, label: '成员', reference: 'user', displayField: 'name', multiple: true },
    skills: {
      name: 'skills', type: 'select' as const, label: '技能', multiple: true,
      options: [{ label: '焊接', value: 'weld' }, { label: '质检', value: 'qc' }],
    },
  },
};

// Mirrors an AI-built object with required fields and NO default (framework
// import dry-run fidelity): `member_name` (required text) and `status` (required
// select, no default) must be present on create; `tier` is required but carries
// a default, so the engine fills it and the importer must NOT demand it.
const MEMBER = {
  name: 'member', label: 'Member', systemFields: false,
  fields: {
    id: { name: 'id', type: 'text' as const, primaryKey: true },
    member_name: { name: 'member_name', type: 'text' as const, label: 'Name', required: true },
    status: {
      name: 'status', type: 'select' as const, label: 'Status', required: true,
      options: [
        { label: 'Active', value: 'active' },
        { label: 'Frozen', value: 'frozen' },
        { label: 'Lost Contact', value: 'lost_contact' },
        { label: 'Archived', value: 'archived' },
      ],
    },
    tier: {
      name: 'tier', type: 'select' as const, label: 'Tier', required: true, defaultValue: 'standard',
      options: [{ label: 'Standard', value: 'standard' }, { label: 'Gold', value: 'gold' }],
    },
    // framework#3956 — bounded fields. The dry run used to ignore both.
    penalty_amount: { name: 'penalty_amount', type: 'number' as const, label: '处罚金额', min: 0, max: 9999999.99 },
    nickname: { name: 'nickname', type: 'text' as const, label: 'Nickname', maxLength: 5 },
    // framework#7501 — the issue's own repro declaration: `scale: 0` declares
    // "integer, no decimals", and the import path is the leg that proves the
    // ruling (reject, never round) — a rounding validator would have quietly
    // stored 12 here and every assertion below would still need to fail it.
    work_hours: {
      name: 'work_hours', type: 'number' as const, label: 'Max hours per shift',
      precision: 5, scale: 0, min: 1, max: 12,
    },
    // #19992 — the triage's own `precision` pin declaration: a DECIMAL(5, 2),
    // up to 999.99. Unbounded otherwise, so `precision` is the only constraint
    // a refusal below can come from.
    hourly_rate: {
      name: 'hourly_rate', type: 'number' as const, label: 'Hourly rate',
      precision: 5, scale: 2,
    },
  },
};

function createMockServer() {
  const noop = () => {};
  return { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
}

function makeRes() {
  const res: any = {
    write: () => true, end: () => {},
    header: () => res,
    status: (code: number) => { res._status = code; return res; },
    json: (body: any) => { res._json = body; return res; },
  };
  return res;
}

/**
 * @param services [#15907] the kernel's service registry, when the test needs
 * one installed. Only the `metadata` service producer path uses it — a
 * {@link MetadataManager} reaches `GET /meta/:type` through
 * `getServicesRegistry()`, so it cannot be attached after the protocol is
 * constructed. Omitted ⇒ no registry at all, which is what every other suite
 * in this file boots and what it booted before that path was pinned.
 */
async function boot(services?: Map<string, any>) {
  const engine = new ObjectQL();
  liveEngines.push(engine);
  engine.registerDriver(makeSqliteDriver(), true);
  await engine.init();
  engine.registry.registerObject(USER as any);
  engine.registry.registerObject(TASK as any);
  engine.registry.registerObject(MEMBER as any);
  // Real DDL — the NOT NULL / column types the importer's dry run claims to
  // predict are now physically there to be violated.
  await engine.syncSchemas();
  // A real `single` install's Default Organization: the system writes below
  // derive it (ADR-0131 D9), as a fresh NOT NULL tenant column requires (D1).
  await installDefaultOrganization(engine);
  await engine.insert('user', { id: 'u1', name: '张三', email: 'zhang@x.com' });
  await engine.insert('user', { id: 'u2', name: '李四', email: 'li@x.com' });

  // [#21516] The protocol reads the stored-metadata family; the engine refuses a
  // name its registry does not hold, so the harness registers the family as a boot
  // does — after the DDL, so an unprovisioned store still answers "no such table".
  for (const o of [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
    if (!engine.registry.getObject(o.name)) engine.registry.registerObject(o as any);
  }
  const protocol = new ObjectStackProtocolImplementation(
    engine as any,
    services ? () => services : undefined,
  );
  const rest = new RestServer(createMockServer() as any, protocol as any, { api: { requireAuth: false } } as any);
  (rest as any).resolveExecCtx = async () => ({ userId: 'test-user' });
  rest.registerRoutes();
  const route = rest.getRoutes().find(
    (r: any) => r.method === 'POST' && r.path === '/api/v1/data/:object/import',
  );
  return { engine, protocol, route, rest };
}

const call = (route: any, body: any) => {
  const res = makeRes();
  return route.handler({ params: { object: 'task' }, body } as any, res).then(() => res);
};

describe('import route — real engine + protocol integration', () => {
  let route: any;
  let engine: any;

  beforeEach(async () => {
    ({ route, engine } = await boot());
    expect(route).toBeDefined();
  });

  it('coerces every special value type on insert (是→true, 高→high, name→id, date→ISO)', async () => {
    const csv = [
      'ID,标题,完成,优先级,分数,截止,负责人',
      '1,写代码,是,高,"1,200",2026/06/30,张三',
    ].join('\n');
    const res = await call(route, {
      format: 'csv', csv,
      mapping: { ID: 'id', 标题: 'title', 完成: 'done', 优先级: 'priority', 分数: 'score', 截止: 'due', 负责人: 'owner' },
    });
    expect(res._json).toMatchObject({ total: 1, ok: 1, errors: 0, created: 1 });
    const stored = await engine.findOne('task', { where: { id: '1' } });
    expect(stored).toMatchObject({
      title: '写代码', done: true, priority: 'high', score: 1200, owner: 'u1',
    });
    expect(String(stored.due)).toContain('2026-06-30');
  });

  it('splits a multi-value lookup cell and resolves every token to an id (issue #3063)', async () => {
    // The cell holds several display names joined by `;` (issue's CSV). Before
    // the fix the whole string was resolved as one reference and always failed.
    const csv = ['ID,标题,成员', '1,结构一班,张三;李四'].join('\n');
    const res = await call(route, {
      format: 'csv', csv,
      mapping: { ID: 'id', 标题: 'title', 成员: 'members' },
    });
    expect(res._json).toMatchObject({ total: 1, ok: 1, errors: 0, created: 1 });
    const stored = await engine.findOne('task', { where: { id: '1' } });
    expect(stored.members).toEqual(['u1', 'u2']);
  });

  it('splits a select flagged multiple:true into an option-value array on insert (issue #3063)', async () => {
    const csv = ['ID,标题,技能', '1,焊工,焊接;质检'].join('\n');
    const res = await call(route, {
      format: 'csv', csv,
      mapping: { ID: 'id', 标题: 'title', 技能: 'skills' },
    });
    expect(res._json).toMatchObject({ total: 1, ok: 1, errors: 0, created: 1 });
    const stored = await engine.findOne('task', { where: { id: '1' } });
    expect(stored.skills).toEqual(['weld', 'qc']);
  });

  it('names the specific unmatched token in a multi-value lookup (issue #3063)', async () => {
    const res = await call(route, {
      format: 'json',
      rows: [{ id: 'a', title: 'x', members: '张三;查无此人' }],
    });
    const failed = res._json.results.find((r: any) => !r.ok);
    expect(failed).toMatchObject({ field: 'members', code: 'reference_not_found' });
    expect(failed.error).toContain('查无此人');
    expect(failed.error).not.toContain('张三');
  });

  it('resolves a lookup by email when displayField is not the match, and reports not-found', async () => {
    // Default candidate fields include email — resolve 李四 via email.
    const res = await call(route, {
      format: 'json',
      rows: [
        { id: 'a', title: 'x', owner: 'li@x.com' },
        { id: 'b', title: 'y', owner: '查无此人' },
      ],
    });
    expect(res._json.created).toBe(1);
    expect(res._json.errors).toBe(1);
    const failed = res._json.results.find((r: any) => !r.ok);
    expect(failed).toMatchObject({ field: 'owner', code: 'reference_not_found' });
    const a = await engine.findOne('task', { where: { id: 'a' } });
    expect(a.owner).toBe('u2');
  });

  it('reports reference_ambiguous when a name matches more than one record', async () => {
    // Second 张三 makes the name non-unique; the importer must refuse to guess.
    await engine.insert('user', { id: 'u3', name: '张三', email: 'zhang2@x.com' });
    const res = await call(route, {
      format: 'json',
      rows: [
        { id: 'a', title: 'x', owner: '张三' },       // ambiguous name
        { id: 'b', title: 'y', owner: 'zhang2@x.com' }, // unique email → resolves
      ],
    });
    expect(res._json.errors).toBe(1);
    expect(res._json.results.find((r: any) => !r.ok)).toMatchObject({ field: 'owner', code: 'reference_ambiguous' });
    const b = await engine.findOne('task', { where: { id: 'b' } });
    expect(b.owner).toBe('u3');
  });

  it('accepts a pasted record id directly via the id fast-path', async () => {
    const res = await call(route, {
      format: 'json',
      rows: [{ id: 'c', title: 'z', owner: 'u1' }],
    });
    expect(res._json.errors).toBe(0);
    const c = await engine.findOne('task', { where: { id: 'c' } });
    expect(c.owner).toBe('u1');
  });

  it('surfaces per-row coercion errors without aborting the batch', async () => {
    const res = await call(route, {
      format: 'json',
      rows: [
        { id: 'ok', title: 'fine', score: '42' },
        { id: 'bad', title: 'nope', score: 'not-a-number' },
      ],
    });
    expect(res._json.ok).toBe(1);
    expect(res._json.errors).toBe(1);
    expect(res._json.results.find((r: any) => !r.ok)).toMatchObject({ field: 'score', code: 'invalid_number' });
  });

  it('dryRun coerces + previews create/update without persisting', async () => {
    const res = await call(route, {
      format: 'json', dryRun: true,
      rows: [{ id: 'z', title: 'preview', done: '否' }],
    });
    expect(res._json).toMatchObject({ dryRun: true, ok: 1, created: 1 });
    expect(await engine.findOne('task', { where: { id: 'z' } })).toBeNull();
  });

  it('writeMode:update touches an existing match and skips non-matches', async () => {
    await engine.insert('task', { id: '100', title: 'old', score: 1 });
    const res = await call(route, {
      format: 'json', writeMode: 'update', matchFields: ['id'],
      rows: [
        { id: '100', title: 'new', score: 2 },   // matches → update
        { id: '999', title: 'ghost' },            // no match → skip
      ],
    });
    expect(res._json).toMatchObject({ updated: 1, skipped: 1, created: 0 });
    const row = await engine.findOne('task', { where: { id: '100' } });
    expect(row).toMatchObject({ title: 'new', score: 2 });
    expect(await engine.findOne('task', { where: { id: '999' } })).toBeNull();
  });

  it('writeMode:upsert updates a match by a non-id field, else creates', async () => {
    await engine.insert('task', { id: '200', title: 'Acme', score: 1 });
    const res = await call(route, {
      format: 'json', writeMode: 'upsert', matchFields: ['title'],
      rows: [
        { title: 'Acme', score: 9 },     // matches by title → update
        { title: 'Umbrella', score: 5 }, // no match → create
      ],
    });
    expect(res._json).toMatchObject({ updated: 1, created: 1 });
    const acme = await engine.findOne('task', { where: { title: 'Acme' } });
    expect(acme).toMatchObject({ id: '200', score: 9 });
    const umbrella = await engine.findOne('task', { where: { title: 'Umbrella' } });
    expect(umbrella?.score).toBe(5);
  });

  it('rejects update/upsert without matchFields', async () => {
    const res = await call(route, { format: 'json', writeMode: 'upsert', rows: [{ title: 'x' }] });
    expect(res._status).toBe(400);
    expect(res._json.code).toBe('INVALID_REQUEST');
  });

  it('parses a native xlsx workbook server-side and coerces cells like csv', async () => {
    const ExcelJS = await loadExcelJs();
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Sheet1');
    ws.addRow(['ID', '标题', '完成', '优先级', '分数', '截止', '负责人']);
    ws.addRow(['1', '写代码', '是', '高', 1200, new Date('2026-06-30T00:00:00Z'), '张三']);
    ws.addRow(['2', '测试', '否', '低', 3, '2026/07/01', '李四']);
    const buf = await wb.xlsx.writeBuffer();
    const xlsxBase64 = Buffer.from(buf).toString('base64');

    const res = await call(route, {
      format: 'xlsx', xlsxBase64,
      mapping: { ID: 'id', 标题: 'title', 完成: 'done', 优先级: 'priority', 分数: 'score', 截止: 'due', 负责人: 'owner' },
    });
    expect(res._json).toMatchObject({ total: 2, ok: 2, errors: 0, created: 2 });
    const one = await engine.findOne('task', { where: { id: '1' } });
    expect(one).toMatchObject({ title: '写代码', done: true, priority: 'high', score: 1200, owner: 'u1' });
    expect(String(one.due)).toContain('2026-06-30');
    const two = await engine.findOne('task', { where: { id: '2' } });
    expect(two).toMatchObject({ title: '测试', done: false, priority: 'low', score: 3, owner: 'u2' });
    // [#20534] A year-first text cell (Excel's zh-CN short date) is read as its ISO day.
    expect(two.due).toBe('2026-07-01');
  });

  it('reads xlsxBase64 without an explicit format and honors the sheet selector', async () => {
    const ExcelJS = await loadExcelJs();
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet('Empty'); // decoy first sheet
    const ws = wb.addWorksheet('Data');
    ws.addRow(['id', 'title', 'score']);
    ws.addRow(['x1', 'from-named-sheet', 7]);
    const buf = await wb.xlsx.writeBuffer();
    const xlsxBase64 = Buffer.from(buf).toString('base64');

    const res = await call(route, { xlsxBase64, sheet: 'Data' });
    expect(res._json).toMatchObject({ total: 1, ok: 1, created: 1 });
    const row = await engine.findOne('task', { where: { id: 'x1' } });
    expect(row).toMatchObject({ title: 'from-named-sheet', score: 7 });
  });

  it('rejects a malformed xlsx payload with 400', async () => {
    const res = await call(route, { format: 'xlsx', xlsxBase64: Buffer.from('not a workbook').toString('base64') });
    expect(res._status).toBe(400);
    expect(res._json.code).toBe('INVALID_REQUEST');
    expect(String(res._json.error)).toMatch(/xlsx/i);
  });
});

// ---------------------------------------------------------------------------
// Required-field dry-run fidelity — the dry run must predict the real insert's
// NOT NULL / required failures instead of green-lighting a row the insert
// rejects. Mirrors the live mx1n_member case (required `status` select, no
// default): dryRun said ok, the real insert died on a NOT NULL constraint.
// ---------------------------------------------------------------------------
describe('import route — required-field dry-run fidelity', () => {
  let route: any;
  let engine: any;
  beforeEach(async () => { ({ route, engine } = await boot()); });

  const imp = (body: any) => {
    const res = makeRes();
    return route.handler({ params: { object: 'member' }, body } as any, res).then(() => res);
  };

  it('dry run fails a create row missing a required no-default field — and the real insert agrees', async () => {
    const rows = [
      { id: 'm1', member_name: 'Alice' },                  // status missing → must fail
      { id: 'm2', member_name: 'Bob', status: 'active' },  // complete → ok
    ];
    // [#24348] No `runAutomations: false` here any more: the dry run asks the
    // engine's own validation whatever that flag says, this fixture binds no
    // automation, and the import door now refuses the opt-out to every caller
    // but the system principal (`import-control-opt-out-gate.test.ts`).
    // Dry run: no longer reports success for the row the insert will reject.
    const dry = await imp({ format: 'json', dryRun: true, rows });
    expect(dry._json).toMatchObject({ dryRun: true, total: 2, ok: 1, errors: 1 });
    expect(dry._json.results.find((r: any) => !r.ok)).toMatchObject({ row: 1, field: 'status', code: 'required' });
    expect(await engine.findOne('member', { where: { id: 'm2' } })).toBeNull(); // dry run never writes

    // Real insert: SAME verdict (parity), and a readable required message
    // instead of a raw `NOT NULL constraint failed: member.status`. The field is
    // named by its declared LABEL, not the API name (#3957) — `status` is
    // declared `label: 'Status'` in this fixture.
    const real = await imp({ format: 'json', rows });
    expect(real._json).toMatchObject({ total: 2, ok: 1, errors: 1, created: 1 });
    expect(real._json.results.find((r: any) => !r.ok)).toMatchObject({ field: 'status', code: 'required', error: 'Status is required' });
    expect((await engine.findOne('member', { where: { id: 'm2' } }))?.status).toBe('active');
    expect(await engine.findOne('member', { where: { id: 'm1' } })).toBeNull();
  });

  it('a required field with a schema default is satisfied without being mapped', async () => {
    // `tier` is required but defaulted — the importer must not demand it; the
    // engine fills 'standard'. Only member_name + status are supplied.
    const res = await imp({ format: 'json', rows: [{ id: 'm3', member_name: 'Cara', status: 'frozen' }] });
    expect(res._json).toMatchObject({ ok: 1, errors: 0, created: 1 });
    expect(await engine.findOne('member', { where: { id: 'm3' } }))
      .toMatchObject({ member_name: 'Cara', status: 'frozen', tier: 'standard' });
  });

  it('flags a required text field too (not just selects); a blank cell counts as missing', async () => {
    const res = await imp({ format: 'json', dryRun: true, rows: [
      { id: 'm4', status: 'active' },                     // member_name missing
      { id: 'm5', member_name: '   ', status: 'active' }, // member_name blank
    ] });
    expect(res._json).toMatchObject({ ok: 0, errors: 2 });
    for (const r of res._json.results) expect(r).toMatchObject({ field: 'member_name', code: 'required' });
  });

  // framework#3956 — the dry run reported `ok:1, created:1` for a row the very
  // same endpoint then rejected with `penalty_amount must be ≥ 0`, because the
  // dry-run branch returned before any field-constraint check ran. Unlike the
  // required pre-check above, this one is NOT gated on `runAutomations`: it runs
  // on the dry run only, where the engine's own validation is never reached.
  it('dry run fails a row that violates min/max — same verdict, same message as the real write', async () => {
    const rows = [{ id: 'p1', member_name: 'Eve', status: 'active', penalty_amount: -500 }];

    const dry = await imp({ format: 'json', dryRun: true, rows });
    expect(dry._json).toMatchObject({ dryRun: true, total: 1, ok: 0, errors: 1, created: 0 });
    // #3957 — the message names the field by its LABEL, not the API column. The
    // dry-run pre-check and the engine render from the same catalog, which is
    // what keeps "same verdict, same message" true after localization.
    expect(dry._json.results[0]).toMatchObject({
      row: 1, ok: false, action: 'failed', field: 'penalty_amount',
      code: 'min_value', error: '处罚金额 must be ≥ 0',
    });

    // The real write reaches the engine's validateRecord and says the same.
    const real = await imp({ format: 'json', rows });
    expect(real._json).toMatchObject({ total: 1, ok: 0, errors: 1, created: 0 });
    expect(real._json.results[0].error).toContain('处罚金额 must be ≥ 0');
    expect(await engine.findOne('member', { where: { id: 'p1' } })).toBeNull();
  });

  it('dry run fails an over-long string too (maxLength), and passes in-range rows', async () => {
    const over = await imp({ format: 'json', dryRun: true, rows: [
      { id: 'p2', member_name: 'Fay', status: 'active', nickname: 'toolongname' },
    ] });
    expect(over._json).toMatchObject({ ok: 0, errors: 1 });
    expect(over._json.results[0]).toMatchObject({
      field: 'nickname', code: 'max_length', error: 'Nickname must be ≤ 5 characters (got 11)',
    });

    // Boundary values are legal — the pre-check must not over-reject.
    const ok = await imp({ format: 'json', dryRun: true, rows: [
      { id: 'p3', member_name: 'Gus', status: 'active', penalty_amount: 0, nickname: 'exact' },
    ] });
    expect(ok._json).toMatchObject({ ok: 1, errors: 0, created: 1 });
  });

  it('bound-checks update rows as well as creates', async () => {
    await engine.insert('member', { id: 'p4', member_name: 'Hana', status: 'active', penalty_amount: 10 });
    const res = await imp({ format: 'json', dryRun: true, writeMode: 'update', matchFields: ['id'],
      rows: [{ id: 'p4', penalty_amount: -1 }] });
    expect(res._json).toMatchObject({ ok: 0, errors: 1, updated: 0 });
    expect(res._json.results[0]).toMatchObject({ field: 'penalty_amount', code: 'min_value' });
  });

  it('required check does not apply to update-mode rows (only the touched fields matter)', async () => {
    await engine.insert('member', { id: 'm6', member_name: 'Dan', status: 'active', tier: 'gold' });
    // writeMode:update on an existing match, touching only member_name — status
    // is not supplied but the record already has it, so this must NOT fail.
    const res = await imp({ format: 'json', writeMode: 'update', matchFields: ['id'],
      rows: [{ id: 'm6', member_name: 'Daniel' }] });
    expect(res._json).toMatchObject({ ok: 1, errors: 0, updated: 1 });
    expect((await engine.findOne('member', { where: { id: 'm6' } }))?.member_name).toBe('Daniel');
  });
});

// ---------------------------------------------------------------------------
// Named mapping artifacts (#2611) — `mappingName` resolves a registered
// `mapping` item and applies its fieldMapping pipeline before coercion.
// ---------------------------------------------------------------------------
describe('import route — named mapping artifact (#2611)', () => {
  let route: any;
  let engine: any;
  let rest: any;
  let protocol: any;

  const TASK_CSV_MAPPING = {
    name: 'task_feed_import',
    label: 'Task feed import',
    sourceFormat: 'csv',
    targetObject: 'task',
    fieldMapping: [
      { source: 'ID', target: 'id', transform: 'none' },
      { source: 'Task Title', target: 'title', transform: 'none' },
      // Source system codes → select LABELS; the built-in metaMap coercion
      // then turns the label (高/低) into the storage code (high/low) —
      // the artifact transform and the coercion pipeline COMPOSE.
      { source: 'Prio', target: 'priority', transform: 'map', params: { valueMap: { P1: '高', P3: '低' } } },
      { source: 'Assignee', target: 'owner', transform: 'lookup' },
      { source: 'ignored_by_projection', target: 'score', transform: 'constant', params: { value: 5 } },
    ],
    mode: 'upsert',
    upsertKey: ['id'],
  };

  beforeEach(async () => {
    ({ route, engine, rest, protocol } = await boot());
    engine.registry.registerItem('mapping', TASK_CSV_MAPPING as any, 'name');
    engine.registry.registerItem(
      'mapping',
      { ...TASK_CSV_MAPPING, name: 'user_only_mapping', targetObject: 'user' } as any,
      'name',
    );
    engine.registry.registerItem(
      'mapping',
      {
        name: 'task_js_mapping', targetObject: 'task', sourceFormat: 'csv',
        fieldMapping: [{ source: 'x', target: 'title', transform: 'javascript' }],
      } as any,
      'name',
    );
    engine.registry.registerItem(
      'mapping',
      { ...TASK_CSV_MAPPING, name: 'task_json_mapping', sourceFormat: 'json' } as any,
      'name',
    );
  });

  it('applies rename + map + constant + lookup, strict projection, artifact upsert defaults', async () => {
    const csv = [
      'ID,Task Title,Prio,Assignee,Junk Column',
      't1,迁移旧数据,P1,张三,DROP-ME',
      't2,巡检,P3,李四,DROP-ME-TOO',
    ].join('\n');
    // No writeMode/matchFields in the request — the artifact's
    // mode:'upsert' + upsertKey:['id'] apply as defaults.
    const res = await call(route, { format: 'csv', csv, mappingName: 'task_feed_import' });
    expect(res._json).toMatchObject({ total: 2, ok: 2 });

    const one = await engine.findOne('task', { where: { id: 't1' } });
    // map: P1→高, then coercion 高→high; lookup: 张三→u1 via metaMap;
    // constant: score=5; strict projection: Junk Column never lands.
    expect(one).toMatchObject({ title: '迁移旧数据', priority: 'high', owner: 'u1', score: 5 });
    expect(one['Junk Column']).toBeUndefined();

    // Re-import the same file → artifact upsert semantics update, not dupe.
    const res2 = await call(route, { format: 'csv', csv, mappingName: 'task_feed_import' });
    expect(res2._json.ok).toBe(2);
    const all = await engine.find('task', { where: {} });
    expect(all.filter((r: any) => r.id === 't1')).toHaveLength(1);
  });

  it('404s on an unknown mappingName', async () => {
    const res = await call(route, { format: 'csv', csv: 'ID\nx', mappingName: 'nope' });
    expect(res._status).toBe(404);
    expect(res._json.code).toBe('MAPPING_NOT_FOUND');
  });

  it('400s when the mapping targets a different object', async () => {
    const res = await call(route, { format: 'csv', csv: 'ID\nx', mappingName: 'user_only_mapping' });
    expect(res._status).toBe(400);
    expect(res._json.code).toBe('MAPPING_TARGET_MISMATCH');
  });

  it('400s when mappingName and an inline mapping are both provided', async () => {
    const res = await call(route, {
      format: 'csv', csv: 'ID\nx', mappingName: 'task_feed_import', mapping: { ID: 'id' },
    });
    expect(res._status).toBe(400);
    expect(res._json.code).toBe('CONFLICTING_MAPPING');
  });

  it('400s on a javascript transform instead of silently skipping it', async () => {
    const res = await call(route, { format: 'csv', csv: 'x\n1', mappingName: 'task_js_mapping' });
    expect(res._status).toBe(400);
    expect(res._json.code).toBe('UNSUPPORTED_TRANSFORM');
  });

  // A saved mapping keyed on a column the object stores lower-cased: with
  // `transform: 'lowercase'` every letter case of the key updates the stored
  // record, as the inline entry's `lowercase` already allowed; the control
  // (`none`) shows the same rows miss the key and create duplicates.
  it('a lowercase transform lets an upsert key match the stored lower-cased value in any letter case', async () => {
    const keyedOnEmail = (name: string, transform: 'lowercase' | 'none') => ({
      name, targetObject: 'user', sourceFormat: 'csv',
      fieldMapping: [
        { source: 'Email', target: 'email', transform },
        { source: 'Name', target: 'name', transform: 'none' },
      ],
      mode: 'upsert', upsertKey: ['email'],
    });
    engine.registry.registerItem('mapping', keyedOnEmail('user_by_email', 'lowercase') as any, 'name');
    engine.registry.registerItem('mapping', keyedOnEmail('user_by_email_raw', 'none') as any, 'name');
    const importUsers = async (mappingName: string, csv: string) => {
      const res = makeRes();
      await route.handler({ params: { object: 'user' }, body: { format: 'csv', csv, mappingName } } as any, res);
      return res;
    };
    // One import per letter case of the same stored key: two rows of one file
    // that fold to one key are an in-file duplicate, refused as such.
    for (const [email, name] of [['ZHANG@X.COM', '张三丰'], ['Zhang@X.Com', '张三二'], ['zhang@x.com', '张三']]) {
      const res = await importUsers('user_by_email', ['Email,Name', `${email},${name}`].join('\n'));
      expect(res._json, email).toMatchObject({ total: 1, ok: 1, errors: 0, created: 0, updated: 1 });
      expect(await engine.findOne('user', { where: { id: 'u1' } }), email).toMatchObject({ email: 'zhang@x.com', name });
    }
    expect(await engine.find('user', { where: {} })).toHaveLength(2);

    const control = await importUsers('user_by_email_raw', ['Email,Name', 'Li@X.com,李四光'].join('\n'));
    expect(control._json).toMatchObject({ ok: 1, created: 1, updated: 0 });
    expect(await engine.find('user', { where: {} })).toHaveLength(3);
  });

  it('400s when the payload format contradicts the artifact sourceFormat', async () => {
    const res = await call(route, { format: 'csv', csv: 'ID\nx', mappingName: 'task_json_mapping' });
    expect(res._status).toBe(400);
    expect(res._json.code).toBe('MAPPING_FORMAT_MISMATCH');
  });

  // [#32071, ADR-0150 D3] `mapping` is addressed by `(package, name)`, and the
  // door names no package: a name two packages hold is refused naming both,
  // and one holder answers as before — including one package's mapping into
  // an object another package (or none) owns.
  describe('a mapping name held by packages (#32071)', () => {
    const ALPHA = 'com.acme.alpha';
    const BETA = 'com.acme.beta';
    const shipMapping = (packageId: string) => {
      engine.registry.installPackage(
        { id: packageId, name: packageId, version: '1.0.0', namespace: packageId.split('.').pop() } as any, 'code',
      );
      engine.registry.registerItem(
        'mapping',
        { ...TASK_CSV_MAPPING, name: 'task_pkg_feed', label: `${packageId} feed` } as any,
        'name',
        packageId,
      );
    };
    const CSV = 'ID,Task Title\nk1,一';

    it('two holders: 409 RESOURCE_CONFLICT naming both, never 404 and never the first holder; nothing written', async () => {
      shipMapping(ALPHA);
      shipMapping(BETA);
      const res = await call(route, { format: 'csv', csv: CSV, mappingName: 'task_pkg_feed' });
      expect(res._status).toBe(409);
      expect(res._json.code).toBe('RESOURCE_CONFLICT');
      expect(res._json.error).toContain(ALPHA);
      expect(res._json.error).toContain(BETA);
      expect(await engine.findOne('task', { where: { id: 'k1' } })).toBeFalsy();
    });

    it('a refusal recognised by shape (a plain object, no class): answered with its own 409 and sentence, never 404', async () => {
      const message = `The mapping 'task_pkg_feed' is held by ${ALPHA} and ${BETA}. Nothing picks one of them: address it by its package.`;
      const res = await resolveNamedMapping(
        { getMetaItem: () => Promise.reject({ code: 'RESOURCE_CONFLICT', status: 409, message, refusal: { status: 'refused', message } }) },
        { mappingName: 'task_pkg_feed', objectName: 'task', detectedFormat: 'csv' },
      );
      expect(res).toEqual({ ok: false, status: 409, code: 'RESOURCE_CONFLICT', error: message });
    });

    it('CONTROL: one package holder of a mapping into an object no package owns imports as before', async () => {
      shipMapping(ALPHA);
      const res = await call(route, { format: 'csv', csv: CSV, mappingName: 'task_pkg_feed' });
      expect(res._status).toBeUndefined(); // the success answer sets no status: 200
      expect(res._json).toMatchObject({ total: 1, ok: 1 });
      expect(await engine.findOne('task', { where: { id: 'k1' } })).toMatchObject({ title: '一' });
    });
  });

  // [#32079, ADR-0150 D5] `mappingName` takes the `/meta` door's qualified
  // address: `NAMESPACE/NAME` reaches exactly that namespace's holder, and
  // `_env/NAME` the environment's own mapping. A qualifier naming a
  // non-holder is refused with the refusal `GET /meta/mapping/NAMESPACE/NAME`
  // answers. The bare name keeps #32071's answers (the block above, and the
  // byte-identity pin below).
  describe('the qualified mappingName NAMESPACE/NAME (#32079)', () => {
    const ALPHA = 'com.acme.alpha';
    const BETA = 'com.acme.beta';
    const GAMMA = 'com.acme.gamma';
    const install = (packageId: string) => engine.registry.installPackage(
      { id: packageId, name: packageId, version: '1.0.0', namespace: packageId.split('.').pop() } as any, 'code',
    );
    /** Ship `task_pkg_feed` in `packageId`. Its rows carry `score`, so a row says whose mapping wrote it. */
    const shipMapping = (packageId: string, score: number) => {
      install(packageId);
      engine.registry.registerItem(
        'mapping',
        {
          ...TASK_CSV_MAPPING, name: 'task_pkg_feed', label: `${packageId} feed`,
          fieldMapping: [
            { source: 'ID', target: 'id', transform: 'none' },
            { source: 'Task Title', target: 'title', transform: 'none' },
            { source: 'ignored_by_projection', target: 'score', transform: 'constant', params: { value: score } },
          ],
        } as any,
        'name',
        packageId,
      );
    };
    /** `GET /meta/mapping/:ns/:name` on the same server: the refusal the import door's qualifier answers. */
    const metaQualifiedRead = async (ns: string, name: string) => {
      const metaRoute = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === '/api/v1/meta/:type/:ns/:name');
      expect(metaRoute, 'GET /api/v1/meta/:type/:ns/:name').toBeDefined();
      const res = makeRes();
      await metaRoute.handler({ params: { type: 'mapping', ns, name }, query: {}, headers: {} } as any, res);
      return res;
    };
    /** The mapping reads the import door asks the protocol for. */
    const recordMappingReads = (): unknown[] => {
      const reads: unknown[] = [];
      const getMetaItem = protocol.getMetaItem.bind(protocol);
      protocol.getMetaItem = (req: any) => {
        if (req?.type === 'mapping') reads.push(req);
        return getMetaItem(req);
      };
      return reads;
    };
    /**
     * The answers the import door gave the bare requests of the byte-identity
     * pin below before the qualified spelling existed, measured on the base
     * tree's `import-mapping.ts`, as wire bytes: key order included, a `200`
     * setting no status. The card asks for byte identity, so the sentences are
     * pinned here and nowhere else.
     */
    const BARE_ONE_HOLDER_WIRE = [
      {
        body: {
          object: 'task', dryRun: false, writeMode: 'upsert', total: 1, ok: 1, errors: 0, created: 1, updated: 0, skipped: 0,
          results: [{ row: 1, ok: true, action: 'created', id: 'k1' }],
        },
      },
      { status: 404, body: { code: 'MAPPING_NOT_FOUND', error: 'No mapping artifact named "nope" is registered' } },
      {
        status: 400,
        body: { code: 'MAPPING_TARGET_MISMATCH', error: 'Mapping "user_only_mapping" targets object "user", not "task"' },
      },
      {
        status: 400,
        body: {
          code: 'UNSUPPORTED_TRANSFORM',
          error: 'Mapping "task_js_mapping" uses transform "javascript", which the import path does not execute (there is no '
            + 'server-side sandbox), so the import is refused rather than run with that transform skipped',
        },
      },
      {
        status: 400,
        body: { code: 'MAPPING_FORMAT_MISMATCH', error: 'Mapping "task_json_mapping" declares sourceFormat "json" but the payload is "csv"' },
      },
    ].map((answer) => JSON.stringify(answer));

    // The exact qualifier reads the stored rows bound to the package it names
    // (`findServedOverlayRow`) before it refuses a non-holder, as a deployed
    // server's provisioned `sys_metadata` answers. `boot()` registers that
    // object after its DDL; provision it here.
    beforeEach(async () => { await engine.syncSchemas(); });

    it('two holders: each qualified request answers 200 with its own holder\'s mapping, where the bare name answers 409', async () => {
      shipMapping(ALPHA, 1);
      shipMapping(BETA, 2);
      const alpha = await call(route, { format: 'csv', csv: 'ID,Task Title\na1,甲', mappingName: 'alpha/task_pkg_feed' });
      expect(alpha._status).toBeUndefined(); // the success answer sets no status: 200
      expect(alpha._json).toMatchObject({ total: 1, ok: 1, created: 1 });
      const beta = await call(route, { format: 'csv', csv: 'ID,Task Title\nb1,乙', mappingName: 'beta/task_pkg_feed' });
      expect(beta._status).toBeUndefined();
      expect(beta._json).toMatchObject({ total: 1, ok: 1, created: 1 });
      expect(await engine.findOne('task', { where: { id: 'a1' } })).toMatchObject({ title: '甲', score: 1 });
      expect(await engine.findOne('task', { where: { id: 'b1' } })).toMatchObject({ title: '乙', score: 2 });
      const bare = await call(route, { format: 'csv', csv: 'ID,Task Title\nk1,一', mappingName: 'task_pkg_feed' });
      expect(bare._status).toBe(409);
      expect(bare._json.code).toBe('RESOURCE_CONFLICT');
    });

    it('a namespace that holds no item of the name: 409 not-held-by-qualifier, the refusal GET /meta answers for that address; nothing written', async () => {
      shipMapping(ALPHA, 1);
      shipMapping(BETA, 2);
      install(GAMMA);
      const res = await call(route, { format: 'csv', csv: 'ID,Task Title\ng1,丙', mappingName: 'gamma/task_pkg_feed' });
      expect(res._status).toBe(409);
      expect(res._json.code).toBe('RESOURCE_CONFLICT');
      // The named subjects: the package the address names, and each holder.
      for (const id of [GAMMA, ALPHA, BETA]) expect(res._json.error).toContain(id);
      const meta = await metaQualifiedRead('gamma', 'task_pkg_feed');
      expect(meta._status).toBe(409);
      expect(meta._json.details?.candidates).toEqual([
        { kind: 'package', packageId: ALPHA }, { kind: 'package', packageId: BETA },
      ]);
      expect({ code: res._json.code, error: res._json.error }).toEqual({ code: meta._json.code, error: meta._json.error });
      expect(await engine.findOne('task', { where: { id: 'g1' } })).toBeFalsy();
    });

    it('one holder: its namespace answers 200, and another installed namespace is refused 409 naming the holder', async () => {
      shipMapping(ALPHA, 1);
      install(BETA);
      const own = await call(route, { format: 'csv', csv: 'ID,Task Title\na2,己', mappingName: 'alpha/task_pkg_feed' });
      expect(own._status).toBeUndefined();
      expect(await engine.findOne('task', { where: { id: 'a2' } })).toMatchObject({ title: '己', score: 1 });
      const other = await call(route, { format: 'csv', csv: 'ID,Task Title\nb2,庚', mappingName: 'beta/task_pkg_feed' });
      expect(other._status).toBe(409);
      expect(other._json.code).toBe('RESOURCE_CONFLICT');
      for (const id of [BETA, ALPHA]) expect(other._json.error).toContain(id);
      const meta = await metaQualifiedRead('beta', 'task_pkg_feed');
      expect({ code: other._json.code, error: other._json.error }).toEqual({ code: meta._json.code, error: meta._json.error });
      expect(await engine.findOne('task', { where: { id: 'b2' } })).toBeFalsy();
    });

    it('_env/NAME: the environment\'s own mapping answers 200; a name only packages hold is refused 409 naming them, as GET /meta refuses it', async () => {
      shipMapping(ALPHA, 1);
      const own = await call(route, { format: 'csv', csv: 'ID,Task Title\ne1,丁', mappingName: '_env/task_feed_import' });
      expect(own._status).toBeUndefined();
      expect(own._json).toMatchObject({ total: 1, ok: 1 });
      expect(await engine.findOne('task', { where: { id: 'e1' } })).toMatchObject({ title: '丁', score: 5 });
      const held = await call(route, { format: 'csv', csv: 'ID,Task Title\ne2,戊', mappingName: '_env/task_pkg_feed' });
      expect(held._status).toBe(409);
      expect(held._json.code).toBe('RESOURCE_CONFLICT');
      expect(held._json.error).toContain(ALPHA);
      const meta = await metaQualifiedRead('_env', 'task_pkg_feed');
      expect(meta._status).toBe(409);
      expect({ code: held._json.code, error: held._json.error }).toEqual({ code: meta._json.code, error: meta._json.error });
      expect(await engine.findOne('task', { where: { id: 'e2' } })).toBeFalsy();
    });

    // [#33385, review S2] A disabled package holds no name: `_env/NAME` of a
    // mapping only a disabled package holds answers as `GET
    // /meta/mapping/_env/NAME` answers it — not found, naming no package —
    // where it was refused 409 naming the disabled holder.
    it('_env/NAME of a mapping only a disabled package holds: 404 MAPPING_NOT_FOUND naming no package, as GET /meta answers it; re-enabled, 409 naming it', async () => {
      shipMapping(ALPHA, 1);
      engine.registry.disablePackage(ALPHA);
      const held = await call(route, { format: 'csv', csv: 'ID,Task Title\ne3,壬', mappingName: '_env/task_pkg_feed' });
      expect([held._status, held._json?.code], JSON.stringify(held._json)).toEqual([404, 'MAPPING_NOT_FOUND']);
      expect(JSON.stringify(held._json)).not.toContain(ALPHA);
      const meta = await metaQualifiedRead('_env', 'task_pkg_feed');
      expect([meta._status, meta._json?.code ?? meta._json?.error?.code], JSON.stringify(meta._json)).toEqual([404, 'RESOURCE_NOT_FOUND']);
      expect(await engine.findOne('task', { where: { id: 'e3' } })).toBeFalsy();
      // CONTROL — the holder enabled: refused 409 naming it, as before.
      engine.registry.enablePackage(ALPHA);
      const back = await call(route, { format: 'csv', csv: 'ID,Task Title\ne4,癸', mappingName: '_env/task_pkg_feed' });
      expect([back._status, back._json?.code], JSON.stringify(back._json)).toEqual([409, 'RESOURCE_CONFLICT']);
      expect(back._json.error).toContain(ALPHA);
      expect(await engine.findOne('task', { where: { id: 'e4' } })).toBeFalsy();
    });

    it('a qualifier that is no address reads the whole string by name, as before: 404, never the name after the slash', async () => {
      // `task_feed_import` is registered: reading the part after the slash
      // would import through it.
      const reads = recordMappingReads();
      for (const mappingName of ['nope/task_feed_import', 'nope/x/task_feed_import', 'task_feed_import/']) {
        const res = await call(route, { format: 'csv', csv: 'ID,Task Title\nn1,辛', mappingName });
        expect(res._status).toBe(404);
        expect(res._json).toEqual({ code: 'MAPPING_NOT_FOUND', error: `No mapping artifact named "${mappingName}" is registered` });
      }
      expect(reads).toStrictEqual([
        { type: 'mapping', name: 'nope/task_feed_import' },
        { type: 'mapping', name: 'nope/x/task_feed_import' },
        { type: 'mapping', name: 'task_feed_import/' },
      ]);
      expect(await engine.findOne('task', { where: { id: 'n1' } })).toBeFalsy();
    });

    it('one holder: every bare request reads and answers exactly as before the qualified spelling', async () => {
      shipMapping(ALPHA, 1);
      const reads = recordMappingReads();
      const answers: Array<{ status: unknown; body: unknown }> = [];
      for (const [csv, mappingName] of [
        ['ID,Task Title\nk1,一', 'task_pkg_feed'],
        ['ID\nx', 'nope'],
        ['ID\nx', 'user_only_mapping'],
        ['x\n1', 'task_js_mapping'],
        ['ID\nx', 'task_json_mapping'],
      ]) {
        const res = await call(route, { format: 'csv', csv, mappingName });
        answers.push({ status: res._status, body: res._json });
      }
      expect(reads).toStrictEqual([
        { type: 'mapping', name: 'task_pkg_feed' },
        { type: 'mapping', name: 'nope' },
        { type: 'mapping', name: 'user_only_mapping' },
        { type: 'mapping', name: 'task_js_mapping' },
        { type: 'mapping', name: 'task_json_mapping' },
      ]);
      // The wire bytes, key order included, as the import door answered them
      // before the qualified spelling (measured on the base tree).
      expect(answers.map((a) => JSON.stringify(a))).toEqual(BARE_ONE_HOLDER_WIRE);
    });

    // [#32501, ADR-0150 D5] A pair's namespace (`<ns>_custom`, the installed
    // customization pair) qualifies the pair's exact address, so the import
    // door's qualified `mappingName` and `GET /meta/mapping/NS/NAME` move with
    // `?package=PAIR`: the App pair two of whose modules hold the mapping is
    // refused naming both, and a disabled holder registered first no longer
    // hides the named address's own enabled mapping.
    //
    // BASE (main 2f80f2897, measured on this harness): the two-module App pair
    // imported through the first registered module's mapping (200) and
    // `GET /meta` served it; with another package registered ahead of the
    // modules both already answered 409. A disabled holder registered first:
    // the import 404 `MAPPING_NOT_FOUND`, `GET /meta` 404. Two enabled holders,
    // the other first: `GET /meta` at the base's pair served the base's mapping
    // under the other holder's `_packageId`.
    describe('#32501 — a pair namespace reads the package the pair names', () => {
      const SUITE = 'com.acme.suite';
      const ONE = 'com.acme.one';
      const TWO = 'com.acme.two';
      const pkg = (id: string, namespace: string, type: string, dependencies?: Record<string, string>, source = 'code') =>
        engine.registry.installPackage({ id, name: id, version: '1.0.0', type, namespace, ...(dependencies ? { dependencies } : {}) } as any, source);
      const pair = (base: string, namespace: string) => pkg(`${base}.custom`, namespace, 'module', { [base]: '^1' }, 'authored');
      const mappingOf = (packageId: string, score: number) => engine.registry.registerItem('mapping', {
        ...TASK_CSV_MAPPING, name: 'task_pkg_feed', label: `${packageId} feed`,
        fieldMapping: [
          { source: 'ID', target: 'id', transform: 'none' },
          { source: 'Task Title', target: 'title', transform: 'none' },
          { source: 'ignored_by_projection', target: 'score', transform: 'constant', params: { value: score } },
        ],
      } as any, 'name', packageId);
      /** The App with its modules (each holding the mapping, in `order`) and the App's pair installed. */
      const suite = (order: readonly string[]) => {
        pkg(SUITE, 'suite', 'app');
        for (const id of order) pkg(id, id.split('.').pop()!, 'module', { [SUITE]: '^1.0.0' });
        pair(SUITE, 'suite_custom');
        for (const id of order) mappingOf(id, id === ONE ? 1 : 2);
      };
      const importAt = async (mappingName: string, id: string) => {
        const res = await call(route, { format: 'csv', csv: `ID,Task Title\n${id},t`, mappingName });
        return { status: res._status ?? 200, code: res._json?.code, error: String(res._json?.error ?? ''), row: await engine.findOne('task', { where: { id } }) };
      };
      const metaItem = (res: any) => res._json?.item ?? res._json?.data?.item;

      it.each([['one first', [ONE, TWO]], ['two first', [TWO, ONE]]] as const)('two enabled modules of the App the only holders (%s): the App pair namespace is refused naming both, nothing written (BASE: imported through the first registered module\'s mapping)', async (_order, order) => {
        suite(order);
        const answer = await importAt('suite_custom/task_pkg_feed', 's1');
        expect([answer.status, answer.code, answer.row ?? null], answer.error).toEqual([409, 'RESOURCE_CONFLICT', null]);
        for (const id of [ONE, TWO]) expect(answer.error).toContain(`package "${id}"`);
        const meta = await metaQualifiedRead('suite_custom', 'task_pkg_feed');
        expect([meta._status, meta._json?.code]).toEqual([409, 'RESOURCE_CONFLICT']);
        // CONTROL — a module's own namespace imports through its own mapping.
        const own = await importAt('one/task_pkg_feed', 's2');
        expect([own.status, own.row?.score]).toEqual([200, 1]);
      });

      it('CONTROL — another package registered ahead of the modules: the App pair namespace was already refused, and still is', async () => {
        pkg(ALPHA, 'alpha', 'app');
        mappingOf(ALPHA, 10);
        suite([ONE, TWO]);
        const answer = await importAt('suite_custom/task_pkg_feed', 's3');
        expect([answer.status, answer.code, answer.row ?? null], answer.error).toEqual([409, 'RESOURCE_CONFLICT', null]);
      });

      it.each([['disabled first', [TWO, ONE]], ['disabled second (order control)', [ONE, TWO]]] as const)('one module of the App disabled (%s): the App pair namespace imports through the enabled module\'s mapping (BASE, disabled first: 404)', async (_order, order) => {
        suite(order);
        engine.registry.disablePackage(TWO);
        const answer = await importAt('suite_custom/task_pkg_feed', 's4');
        expect([answer.status, answer.row?.score], answer.error).toEqual([200, 1]);
        const meta = await metaQualifiedRead('suite_custom', 'task_pkg_feed');
        expect([meta._status ?? 200, metaItem(meta)?.label, metaItem(meta)?._packageId]).toEqual([200, `${ONE} feed`, ONE]);
      });

      it.each([['other first', [BETA, ALPHA]], ['base first (order control)', [ALPHA, BETA]]] as const)('two holders, the base\'s pair namespace (%s): the base\'s mapping under the base\'s envelope, and with the other holder disabled still imported (BASE, other first: the other\'s envelope, then 404)', async (_order, order) => {
        for (const id of order) pkg(id, id.split('.').pop()!, 'app');
        pair(ALPHA, 'alpha_custom');
        for (const id of order) mappingOf(id, id === ALPHA ? 10 : 20);
        const meta = await metaQualifiedRead('alpha_custom', 'task_pkg_feed');
        expect([meta._status ?? 200, metaItem(meta)?.label, metaItem(meta)?._packageId]).toEqual([200, `${ALPHA} feed`, ALPHA]);
        engine.registry.disablePackage(BETA);
        const answer = await importAt('alpha_custom/task_pkg_feed', 's5');
        expect([answer.status, answer.row?.score], answer.error).toEqual([200, 10]);
        const metaDisabled = await metaQualifiedRead('alpha_custom', 'task_pkg_feed');
        expect([metaDisabled._status ?? 200, metaItem(metaDisabled)?._packageId]).toEqual([200, ALPHA]);
      });
    });
  });
});

// ---------------------------------------------------------------------------
// [#20150] A mapping target that names no field of the object is refused
// BEFORE any row — and the dry run and the commit give the same answer.
//
// Before: the dry run answered `ok` for every row (its engine preview judges
// values, never the row's keys), while the commit failed every row with
// `INVALID_FIELD` at the engine's write door. The dry run promised what the
// commit refused. The verdict now comes from the spec's
// `unknownImportMappingTargets`, which `os validate` asks too.
// ---------------------------------------------------------------------------
describe('import route — a mapping target that names no field (#20150)', () => {
  let route: any;
  let engine: any;

  // A default object: the registry injects the tenant, audit and ownership
  // columns, none of which the author declares.
  const NOTE = {
    name: 'note', label: 'Note',
    fields: { title: { name: 'title', type: 'text' as const, label: 'Title' } },
  };

  const register = (name: string, targetObject: string, fieldMapping: unknown[]) =>
    engine.registry.registerItem('mapping', { name, targetObject, sourceFormat: 'csv', fieldMapping } as any, 'name');

  beforeEach(async () => {
    ({ route, engine } = await boot());
    engine.registry.registerObject(NOTE as any);
    await engine.syncSchemas();
    // A real `single` install's Default Organization: the system writes below
    // derive it (ADR-0131 D9), as a fresh NOT NULL tenant column requires (D1).
    await installDefaultOrganization(engine);
    // A dotted path whose head names no field of the object is no target
    // (`task` declares no `mailing_address`; #20149 made a declared PART of a
    // compound field a target, pinned in the describe block below).
    register('task_bad_target', 'task', [
      { source: 'ID', target: 'id' },
      { source: 'Task Title', target: 'title' },
      { source: 'Street', target: 'mailing_address.street' },
    ]);
    // Every element of an array target is a target.
    register('task_bad_split', 'task', [
      { source: 'ID', target: 'id' },
      { source: 'Both', target: ['title', 'subtitle'], transform: 'split', params: { separator: '|' } },
    ]);
    // The control: every target names a declared field.
    register('task_good_target', 'task', [
      { source: 'ID', target: 'id' },
      { source: 'Task Title', target: 'title' },
    ]);
    // Platform columns the write door admits. `task` opts out of injection
    // (`systemFields: false`), and the engine still admits `created_at` /
    // `updated_at` on every object; `note` carries the injected `owner_id`.
    register('task_stamp_target', 'task', [
      { source: 'ID', target: 'id' },
      { source: 'Task Title', target: 'title' },
      { source: 'Created', target: 'created_at' },
      { source: 'Updated', target: 'updated_at' },
    ]);
    register('note_owner_target', 'note', [
      { source: 'Title', target: 'title' },
      { source: 'Owner', target: 'owner_id', transform: 'lookup' },
    ]);
  });

  const csv = ['ID,Task Title,Street', 't1,one,Main St', 't2,two,Side St'].join('\n');
  const importTask = (body: any) => call(route, { format: 'csv', csv, ...body });
  const importNote = (body: any) => {
    const res = makeRes();
    return route.handler({ params: { object: 'note' }, body: { format: 'csv', ...body } } as any, res).then(() => res);
  };

  it('refuses the dry run and the commit alike — same status, same code, nothing written', async () => {
    const dry = await importTask({ mappingName: 'task_bad_target', dryRun: true });
    const commit = await importTask({ mappingName: 'task_bad_target' });
    for (const res of [dry, commit]) {
      expect(res._status).toBe(400);
      expect(res._json.code).toBe('INVALID_FIELD');
      // Names the target, the object and where in the mapping it sits.
      expect(res._json.error).toContain("'mailing_address.street'");
      expect(res._json.error).toContain("object 'task'");
      expect(res._json.error).toContain('fieldMapping[2].target');
      // A whole-request refusal: no per-row report exists to misread.
      expect(res._json.results).toBeUndefined();
    }
    expect(dry._json).toEqual(commit._json);
    expect(await engine.find('task', { where: {} })).toHaveLength(0);
  });

  it('judges each element of an array target', async () => {
    const res = await call(route, { format: 'csv', csv: 'ID,Both\nt1,a|b', mappingName: 'task_bad_split', dryRun: true });
    expect(res._status).toBe(400);
    expect(res._json.code).toBe('INVALID_FIELD');
    expect(res._json.error).toContain('fieldMapping[1].target[1] "subtitle"');
  });

  it('control: a mapping whose targets all resolve — the dry run and the commit agree on ok', async () => {
    const dry = await importTask({ mappingName: 'task_good_target', dryRun: true });
    expect(dry._status ?? 200).toBe(200);
    expect(dry._json).toMatchObject({ dryRun: true, total: 2, ok: 2, errors: 0, created: 2 });
    expect(await engine.find('task', { where: {} })).toHaveLength(0);

    const commit = await importTask({ mappingName: 'task_good_target' });
    expect(commit._status ?? 200).toBe(200);
    expect(commit._json).toMatchObject({ dryRun: false, total: 2, ok: 2, errors: 0, created: 2 });
    expect((await engine.find('task', { where: {} })).map((r: any) => r.title).sort()).toEqual(['one', 'two']);
  });

  it('a platform column the write door admits stays green at both ends', async () => {
    const stampCsv = ['ID,Task Title,Created,Updated', 's1,stamped,2026-01-01 00:00:00,2026-01-02 00:00:00'].join('\n');
    const dry = await call(route, { format: 'csv', csv: stampCsv, mappingName: 'task_stamp_target', dryRun: true });
    expect(dry._json).toMatchObject({ total: 1, ok: 1, errors: 0 });
    const commit = await call(route, { format: 'csv', csv: stampCsv, mappingName: 'task_stamp_target' });
    expect(commit._json).toMatchObject({ total: 1, ok: 1, errors: 0, created: 1 });
    expect(await engine.findOne('task', { where: { id: 's1' } })).toMatchObject({ title: 'stamped' });

    // An injected column on a default object: `owner_id` is not in `note`'s
    // authored fields, and it is a field of `note` all the same.
    const noteCsv = ['Title,Owner', 'hello,'].join('\n');
    const noteDry = await importNote({ csv: noteCsv, mappingName: 'note_owner_target', dryRun: true });
    expect(noteDry._json).toMatchObject({ total: 1, ok: 1, errors: 0 });
    const noteCommit = await importNote({ csv: noteCsv, mappingName: 'note_owner_target' });
    expect(noteCommit._json).toMatchObject({ total: 1, ok: 1, errors: 0, created: 1 });
  });
});

// ---------------------------------------------------------------------------
// [#20149] A target may name a declared part of a compound field
// (`mailing_address.street`); the import door assembles the parts one row
// maps into ONE value under the field's key, before the engine sees the row.
//
// Before: the card measured `ok 44` on the dry run and `ok 0, errors 50` on
// the commit for the customer's five address columns, every row
// `INVALID_FIELD: Unknown field 'mailing_address.street'`; #20150 then refused
// the mapping outright at both. Now the parts assemble, the dry run and the
// commit report the same rows, and the record reads back as one address.
// ---------------------------------------------------------------------------
describe('import route — a declared part of a compound field (#20149)', () => {
  let route: any;
  let engine: any;

  const CONTACT = {
    name: 'contact', label: 'Contact', systemFields: false,
    fields: {
      id: { name: 'id', type: 'text' as const, primaryKey: true },
      full_name: { name: 'full_name', type: 'text' as const, label: 'Name' },
      mailing_address: { name: 'mailing_address', type: 'address' as const, label: 'Mailing address' },
    },
  };

  const register = (name: string, fieldMapping: unknown[]) =>
    engine.registry.registerItem('mapping', { name, targetObject: 'contact', sourceFormat: 'csv', fieldMapping } as any, 'name');

  beforeEach(async () => {
    ({ route, engine } = await boot());
    engine.registry.registerObject(CONTACT as any);
    await engine.syncSchemas();
    // A real `single` install's Default Organization: the system writes below
    // derive it (ADR-0131 D9), as a fresh NOT NULL tenant column requires (D1).
    await installDefaultOrganization(engine);
    // The customer template's five columns, unchanged (hotcrm#1836).
    register('contact_address_feed', [
      { source: 'ID', target: 'id' },
      { source: 'Name', target: 'full_name' },
      { source: 'Street', target: 'mailing_address.street' },
      { source: 'City', target: 'mailing_address.city' },
      { source: 'State', target: 'mailing_address.state' },
      { source: 'Zip', target: 'mailing_address.postalCode' },
      { source: 'Country', target: 'mailing_address.country' },
    ]);
    register('contact_bad_part', [
      { source: 'ID', target: 'id' },
      { source: 'Street', target: 'mailing_address.stret' },
    ]);
    register('contact_flat_dotted', [
      { source: 'ID', target: 'id' },
      { source: 'Name', target: 'full_name.first' },
    ]);
    register('contact_whole_and_part', [
      { source: 'ID', target: 'id' },
      { source: 'Street', target: 'mailing_address' },
      { source: 'Street', target: 'mailing_address.street' },
    ]);
    // The control: no dotted target at all.
    register('contact_flat', [
      { source: 'ID', target: 'id' },
      { source: 'Name', target: 'full_name' },
    ]);
  });

  const csv = [
    'ID,Name,Street,City,State,Zip,Country',
    'c1,Ada,1 Main St,Springfield,IL,62701,USA',
    'c2,Bea,2 Side St,Shelbyville,,,',
    'c3,Cy,,,,,',
  ].join('\n');
  const importContact = (body: any) => {
    const res = makeRes();
    return route.handler({ params: { object: 'contact' }, body: { format: 'csv', csv, ...body } } as any, res).then(() => res);
  };
  const PARTS = 'street, city, state, postalCode, country, countryCode, formatted';

  it('assembles the parts into one value — the dry run and the commit report the same rows', async () => {
    const dry = await importContact({ mappingName: 'contact_address_feed', dryRun: true });
    expect(dry._status ?? 200).toBe(200);
    expect(dry._json).toMatchObject({ dryRun: true, total: 3, ok: 3, errors: 0, created: 3 });
    expect(await engine.find('contact', { where: {} })).toHaveLength(0);

    const commit = await importContact({ mappingName: 'contact_address_feed' });
    expect(commit._status ?? 200).toBe(200);
    expect(commit._json).toMatchObject({ dryRun: false, total: 3, ok: 3, errors: 0, created: 3 });
    // Row for row, the preview promised exactly what the commit did.
    const shape = (r: any) => ({ row: r.row, ok: r.ok, action: r.action, code: r.code, warnings: r.warnings });
    expect(dry._json.results.map(shape)).toEqual(commit._json.results.map(shape));

    // One address value per record, read back whole; no dotted key was stored.
    expect((await engine.findOne('contact', { where: { id: 'c1' } })).mailing_address).toEqual({
      street: '1 Main St', city: 'Springfield', state: 'IL', postalCode: '62701', country: 'USA',
    });
    // A partial row carries only its non-blank parts (the schema declares all seven optional).
    expect((await engine.findOne('contact', { where: { id: 'c2' } })).mailing_address).toEqual({
      street: '2 Side St', city: 'Shelbyville',
    });
    // Every part blank: the field is left unset, as a blank flat cell is.
    expect((await engine.findOne('contact', { where: { id: 'c3' } })).mailing_address ?? null).toBeNull();
  });

  it('[#48013] refuses a row whose country code is no ISO 3166-1 alpha-2 code, in the preview as in the import, and a valueMap corrects it', async () => {
    const columns = (params?: unknown) => [
      { source: 'ID', target: 'id' },
      { source: 'Country', target: 'mailing_address.country' },
      { source: 'Code', target: 'mailing_address.countryCode', ...(params ? { transform: 'map', params } : {}) },
    ];
    register('contact_codes', columns());
    register('contact_codes_mapped', columns({ valueMap: { UK: 'GB', fr: 'FR' } }));
    const codes = 'ID,Country,Code\nc1,United Kingdom,UK\nc2,France,fr\nc3,Norway,NO\nc4,Narnia,';
    for (const dryRun of [true, false]) {
      const res = await importContact({ csv: codes, mappingName: 'contact_codes', dryRun });
      expect(res._json).toMatchObject({ total: 4, ok: 2, errors: 2 });
      expect(res._json.results.filter((r: any) => !r.ok)).toEqual([
        expect.objectContaining({ row: 1, field: 'mailing_address', code: 'value_domain', error: expect.stringContaining('countryCode') }),
        expect.objectContaining({ row: 2, field: 'mailing_address', code: 'value_domain', error: expect.stringContaining('"fr"') }),
      ]);
    }
    expect((await engine.findOne('contact', { where: { id: 'c4' } })).mailing_address).toEqual({ country: 'Narnia' });
    const mapped = await importContact({ csv: codes, mappingName: 'contact_codes_mapped', writeMode: 'upsert', matchFields: ['id'] });
    expect(mapped._json).toMatchObject({ total: 4, ok: 4, errors: 0 });
    expect((await engine.findOne('contact', { where: { id: 'c1' } })).mailing_address).toEqual({ country: 'United Kingdom', countryCode: 'GB' });
  });

  it('[#44370] assembles them with no saved mapping too: a renamed column, a column headed by the part, or JSON rows', async () => {
    const partHeaders = csv.replace('ID,Name,Street,City,State,Zip,Country',
      'id,full_name,mailing_address,mailing_address.street,mailing_address.city,mailing_address.state,mailing_address.postalCode,mailing_address.country')
      .replace('Ada,', 'Ada,,').replace('Bea,', 'Bea,,').replace('Cy,', 'Cy,,');
    const rename = {
      ID: 'id', Name: 'full_name', Street: 'mailing_address.street', City: 'mailing_address.city',
      State: 'mailing_address.state', Zip: 'mailing_address.postalCode', Country: 'mailing_address.country',
    };
    for (const body of [
      { mapping: rename },
      { csv: partHeaders },
      { format: 'json', csv: undefined, rows: [
        { id: 'c1', full_name: 'Ada', 'mailing_address.street': '1 Main St', 'mailing_address.city': 'Springfield', 'mailing_address.state': 'IL', 'mailing_address.postalCode': '62701', 'mailing_address.country': 'USA' },
        { id: 'c2', full_name: 'Bea', 'mailing_address.street': '2 Side St', 'mailing_address.city': 'Shelbyville' },
        { id: 'c3', full_name: 'Cy', 'mailing_address.street': '' },
      ] },
    ]) {
      const dry = await importContact({ ...body, dryRun: true });
      expect(dry._json).toMatchObject({ dryRun: true, total: 3, ok: 3, errors: 0, created: 3 });
      const commit = await importContact(body);
      expect(commit._json).toMatchObject({ dryRun: false, total: 3, ok: 3, errors: 0, created: 3 });
      const stored = async (id: string) => (await engine.findOne('contact', { where: { id } })).mailing_address ?? null;
      expect(await stored('c1')).toEqual({
        street: '1 Main St', city: 'Springfield', state: 'IL', postalCode: '62701', country: 'USA',
      });
      expect(await stored('c2')).toEqual({ street: '2 Side St', city: 'Shelbyville' });
      expect(await stored('c3')).toBeNull();
      for (const id of ['c1', 'c2', 'c3']) await engine.delete('contact', { where: { id } });
    }
  });

  it('[#44370] the headings the import template gives for an address import as they stand, beside its blank column', async () => {
    for (const locale of ['en', 'zh-CN']) {
      const sentence = templateText(locale).address('mailing_address');
      const columns = [...sentence.matchAll(/mailing_address\.(\w+)[^\w]+(?:for example |例如 )([^)]+)\)/g)].map(([, part, cell]) => [part, cell]);
      expect(columns).toHaveLength(5);
      const res = await importContact({
        csv: [
          ['id', 'full_name', 'mailing_address', ...columns.map(([part]) => `mailing_address.${part}`)],
          [locale, 'Ada', '', ...columns.map(([, cell]) => cell)],
        ].map((line) => line.join(',')).join('\n'),
      });
      expect(res._json).toMatchObject({ total: 1, ok: 1, errors: 0, created: 1 });
      expect((await engine.findOne('contact', { where: { id: locale } })).mailing_address).toEqual(Object.fromEntries(columns));
    }
  });

  it('[#44370] a part is no match key: refused before any row, with a saved mapping and without one', async () => {
    engine.registry.registerItem('mapping', {
      name: 'contact_by_street', targetObject: 'contact', sourceFormat: 'csv', mode: 'upsert', upsertKey: ['mailing_address.street'],
      fieldMapping: [{ source: 'ID', target: 'id' }, { source: 'Street', target: 'mailing_address.street' }],
    } as any, 'name');
    const byStreet = { writeMode: 'upsert', matchFields: ['mailing_address.street'] };
    for (const [body, keyedBy] of [
      [{ mapping: { ID: 'id', Name: 'full_name', Street: 'mailing_address.street' }, ...byStreet }, 'matchFields'],
      [{ mapping: { ID: 'id', Name: 'full_name' }, ...byStreet, matchFields: [['id'], ['mailing_address.street']] }, 'matchFields'],
      [{ mappingName: 'contact_address_feed', ...byStreet }, 'matchFields'],
      [{ mappingName: 'contact_by_street' }, 'Mapping "contact_by_street" upsertKey'],
    ] as const) {
      for (const dryRun of [true, false]) {
        const res = await importContact({ ...body, dryRun });
        expect(res._status).toBe(400);
        expect(res._json).toMatchObject({ code: 'INVALID_REQUEST' });
        expect(res._json.error).toContain(`${keyedBy} names "mailing_address.street", a part of the field "mailing_address"`);
      }
    }
    expect(await engine.find('contact', { where: {} })).toHaveLength(0);
    // CONTROL: the same mapping, inserting, or matched by a field of its own.
    expect((await importContact({ mappingName: 'contact_by_street', writeMode: 'insert', dryRun: true }))._json).toMatchObject({ created: 3, errors: 0 });
    expect((await importContact({ mappingName: 'contact_by_street', matchFields: ['id'] }))._json).toMatchObject({ created: 3, errors: 0 });
    expect((await importContact({ mappingName: 'contact_by_street', matchFields: ['id'] }))._json).toMatchObject({ updated: 3, errors: 0 });
  });

  it('[#44370] refuses parts of one field with a different applyOn; with the same one the address is create-only', async () => {
    const entries = (cityApplyOn: string) => [
      { sourceField: 'ID', targetField: 'id' }, { sourceField: 'Name', targetField: 'full_name' },
      { sourceField: 'Street', targetField: 'mailing_address.street', applyOn: 'create' },
      { sourceField: 'City', targetField: 'mailing_address.city', applyOn: cityApplyOn },
    ];
    const upsert = (cityApplyOn: string, row: string) => importContact({
      csv: `ID,Name,Street,City\n${row}`, mapping: entries(cityApplyOn), writeMode: 'upsert', matchFields: ['id'],
    });
    const mixed = await upsert('always', 'c1,Ada,1 Main St,Springfield');
    expect(mixed._status).toBe(400);
    expect(mixed._json).toMatchObject({ code: 'INVALID_REQUEST' });
    expect(mixed._json.error).toContain('both write the field "mailing_address"');
    // The whole field's own entry counts too, although its column is blank.
    const whole = await importContact({
      csv: 'ID,Name,Address,Street\nc1,Ada,,1 Main St', writeMode: 'upsert', matchFields: ['id'],
      mapping: [
        { sourceField: 'ID', targetField: 'id' }, { sourceField: 'Name', targetField: 'full_name' },
        { sourceField: 'Address', targetField: 'mailing_address', applyOn: 'create' },
        { sourceField: 'Street', targetField: 'mailing_address.street' },
      ],
    });
    expect(whole._status).toBe(400);
    expect(whole._json).toMatchObject({ code: 'INVALID_REQUEST' });
    expect(whole._json.error).toContain('"mailing_address.street" and "mailing_address" with a different applyOn');
    expect(await engine.find('contact', { where: {} })).toHaveLength(0);

    expect((await upsert('create', 'c1,Ada,1 Main St,Springfield'))._json).toMatchObject({ ok: 1, created: 1 });
    expect((await upsert('create', 'c1,Ada B,9 New St,Paris'))._json).toMatchObject({ ok: 1, updated: 1 });
    expect(await engine.findOne('contact', { where: { id: 'c1' } })).toMatchObject({
      full_name: 'Ada B', mailing_address: { street: '1 Main St', city: 'Springfield' },
    });
  });

  it('refuses an unknown part and a dotted path on a field with no parts — dry run and commit alike, parts named', async () => {
    for (const [mappingName, located] of [
      ['contact_bad_part', `fieldMapping[1].target "mailing_address.stret" (the address field "mailing_address" declares the parts ${PARTS})`],
      ['contact_flat_dotted', 'fieldMapping[1].target "full_name.first" (the text field "full_name" has no parts)'],
    ] as const) {
      const dry = await importContact({ mappingName, dryRun: true });
      const commit = await importContact({ mappingName });
      for (const res of [dry, commit]) {
        expect(res._status).toBe(400);
        expect(res._json.code).toBe('INVALID_FIELD');
        expect(res._json.error).toContain(located);
        expect(res._json.error).toContain(`or at a declared part of a compound field as field.part (mailing_address: ${PARTS})`);
        expect(res._json.results).toBeUndefined();
      }
      expect(dry._json).toEqual(commit._json);
    }
    expect(await engine.find('contact', { where: {} })).toHaveLength(0);
  });

  it('refuses a mapping that writes the field whole AND by part — they would collide on one value', async () => {
    const dry = await importContact({ mappingName: 'contact_whole_and_part', dryRun: true });
    const commit = await importContact({ mappingName: 'contact_whole_and_part' });
    for (const res of [dry, commit]) {
      expect(res._status).toBe(400);
      expect(res._json.code).toBe('INVALID_FIELD');
      expect(res._json.error).toContain(
        '(fieldMapping[2].target "mailing_address.street", with the whole field at fieldMapping[1].target)',
      );
      // …and, like every refusal, it lists the legal parts.
      expect(res._json.error).toContain(`or at a declared part of a compound field as field.part (mailing_address: ${PARTS})`);
    }
    expect(dry._json).toEqual(commit._json);
    expect(await engine.find('contact', { where: {} })).toHaveLength(0);
  });

  it('control: a mapping with no dotted target — the dry run and the commit agree on ok', async () => {
    const dry = await importContact({ mappingName: 'contact_flat', dryRun: true });
    expect(dry._json).toMatchObject({ total: 3, ok: 3, errors: 0, created: 3 });
    const commit = await importContact({ mappingName: 'contact_flat' });
    expect(commit._json).toMatchObject({ total: 3, ok: 3, errors: 0, created: 3 });
    expect((await engine.find('contact', { where: {} })).map((r: any) => r.full_name).sort()).toEqual(['Ada', 'Bea', 'Cy']);
  });
});

// ---------------------------------------------------------------------------
// framework#7501 — declared `scale` is enforced by REJECTION on both write
// legs the issue measured: the direct data create route and the CSV import
// route. Ruling 2026-08-11: refuse (`max_scale`), never round — the import
// leg is the one that proves it, because a rounding "fix" would store 12 for
// 11.5 and report the row created; only a refusal leaves the row unwritten.
// New writes only: nothing here migrates or re-judges stored rows.
// ---------------------------------------------------------------------------
describe('import + create routes — number `scale` enforcement (#7501)', () => {
  let route: any;
  let engine: any;
  let rest: any;
  beforeEach(async () => { ({ route, engine, rest } = await boot()); });

  const imp = (body: any) => {
    const res = makeRes();
    return route.handler({ params: { object: 'member' }, body } as any, res).then(() => res);
  };

  it('CSV import refuses an over-scale cell and does NOT store a rounded value', async () => {
    const csv = [
      'ID,Name,Status,Hours',
      'w1,Ivy,active,11.5',   // scale: 0 — must be refused, not rounded to 12
      'w2,Joe,active,12',     // integer, in range — must still write
    ].join('\n');
    const res = await imp({
      format: 'csv', csv,
      mapping: { ID: 'id', Name: 'member_name', Status: 'status', Hours: 'work_hours' },
    });
    expect(res._json).toMatchObject({ total: 2, ok: 1, errors: 1, created: 1 });
    const failed = res._json.results.find((r: any) => !r.ok);
    expect(failed).toMatchObject({
      ok: false, action: 'failed', field: 'work_hours', code: 'max_scale',
      error: 'Max hours per shift must have at most 0 decimal places (got 1)',
    });
    // The refused row left NOTHING behind — neither 11.5 nor a rounded 12.
    expect(await engine.findOne('member', { where: { id: 'w1' } })).toBeNull();
    expect((await engine.findOne('member', { where: { id: 'w2' } }))?.work_hours).toBe(12);
  });

  it('dry run predicts the same refusal — same verdict, same message', async () => {
    // 2.5 is inside [min: 1, max: 12] — the ONLY violated constraint is scale,
    // so this cannot pass by riding the pre-existing min_value branch.
    const rows = [{ id: 'w3', member_name: 'Kim', status: 'active', work_hours: 2.5 }];
    const dry = await imp({ format: 'json', dryRun: true, rows });
    expect(dry._json).toMatchObject({ dryRun: true, total: 1, ok: 0, errors: 1, created: 0 });
    expect(dry._json.results[0]).toMatchObject({
      row: 1, ok: false, action: 'failed', field: 'work_hours', code: 'max_scale',
      error: 'Max hours per shift must have at most 0 decimal places (got 1)',
    });
    expect(await engine.findOne('member', { where: { id: 'w3' } })).toBeNull();
  });

  it('the direct create route answers 400 VALIDATION_FAILED + max_scale (code AND status)', async () => {
    const create = rest.getRoutes().find(
      (r: any) => r.method === 'POST' && r.path === '/api/v1/data/:object',
    );
    expect(create).toBeDefined();
    const res = makeRes();
    await create.handler({
      params: { object: 'member' },
      body: { id: 'w4', member_name: 'Lea', status: 'active', work_hours: 11.5 },
    } as any, res);
    expect(res._status).toBe(400);
    expect(res._json).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(res._json.fields[0]).toMatchObject({
      field: 'work_hours', code: 'max_scale',
      constraint: { scale: 0, actual: 1 },
    });
    expect(await engine.findOne('member', { where: { id: 'w4' } })).toBeNull();

    // …and a within-scale value on the same declaration still writes (201-class).
    const ok = makeRes();
    await create.handler({
      params: { object: 'member' },
      body: { id: 'w5', member_name: 'Mo', status: 'active', work_hours: 8 },
    } as any, ok);
    expect(ok._status ?? 200).toBeLessThan(400);
    expect((await engine.findOne('member', { where: { id: 'w5' } }))?.work_hours).toBe(8);
  });
});

// ---------------------------------------------------------------------------
// #19992 — a declared `precision` is enforced by REJECTION at the write seam,
// and the refusal survives the HTTP error envelope: the direct create route
// answers `400 VALIDATION_FAILED` with field code `max_precision` (code AND
// status), and the import route — whose create leg is a batch through
// `createManyData` — refuses the row and writes its sibling. The engine-door
// pins (insert[], insertMany, update by predicate) live beside the validator,
// in `packages/objectql/src/validation/record-validator.precision.test.ts`.
// ---------------------------------------------------------------------------
describe('import + create routes — number `precision` enforcement (#19992)', () => {
  let route: any;
  let engine: any;
  let rest: any;
  beforeEach(async () => { ({ route, engine, rest } = await boot()); });

  it('the direct create route answers 400 VALIDATION_FAILED + max_precision (code AND status), and writes nothing', async () => {
    const create = rest.getRoutes().find(
      (r: any) => r.method === 'POST' && r.path === '/api/v1/data/:object',
    );
    expect(create).toBeDefined();
    const res = makeRes();
    await create.handler({
      params: { object: 'member' },
      body: { id: 'h1', member_name: 'Ada', status: 'active', hourly_rate: 1234.5 },
    } as any, res);
    expect(res._status).toBe(400);
    expect(res._json).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(res._json.fields[0]).toMatchObject({
      field: 'hourly_rate', code: 'max_precision',
      constraint: { precision: 5, scale: 2, actual: 6 },
    });
    expect(await engine.findOne('member', { where: { id: 'h1' } })).toBeNull();

    // …and a value inside the declaration still writes.
    const ok = makeRes();
    await create.handler({
      params: { object: 'member' },
      body: { id: 'h2', member_name: 'Bo', status: 'active', hourly_rate: 123.45 },
    } as any, ok);
    expect(ok._status ?? 200).toBeLessThan(400);
    expect((await engine.findOne('member', { where: { id: 'h2' } }))?.hourly_rate).toBe(123.45);
  });

  it('the import route refuses the over-precision row, writes its sibling, and the dry run predicts it', async () => {
    const imp = (body: any) => {
      const res = makeRes();
      return route.handler({ params: { object: 'member' }, body } as any, res).then(() => res);
    };
    const rows = [
      { id: 'h3', member_name: 'Cy', status: 'active', hourly_rate: 1234.5 },
      { id: 'h4', member_name: 'Di', status: 'active', hourly_rate: 999.99 },
    ];
    const dry = await imp({ format: 'json', dryRun: true, rows });
    expect(dry._json).toMatchObject({ dryRun: true, total: 2, ok: 1, errors: 1 });

    const res = await imp({ format: 'json', rows });
    expect(res._json).toMatchObject({ total: 2, ok: 1, errors: 1, created: 1 });
    const failed = res._json.results.find((r: any) => !r.ok);
    expect(failed).toMatchObject({
      row: 1, ok: false, action: 'failed', field: 'hourly_rate', code: 'max_precision',
      error: 'Hourly rate must have at most 5 digits in total, counting 2 decimal places (got 6)',
    });
    expect(await engine.findOne('member', { where: { id: 'h3' } })).toBeNull();
    expect((await engine.findOne('member', { where: { id: 'h4' } }))?.hourly_rate).toBe(999.99);
  });
});

// ---------------------------------------------------------------------------
// #15907 — the PRODUCER-side pin on `GET /api/v1/meta/mapping`'s per-item shape.
//
// The console's import wizard FEATURE-DETECTS its saved-mapping selector:
// `@object-ui/data-objectstack`'s `listImportMappings` keeps the items whose
// TOP-LEVEL `targetObject` names the object being imported, and degrades every
// failure — a throw, a refusal, a body it cannot read — to an EMPTY LIST. So a
// producer that started serving the `MetadataManager` publish envelope
// (`name` / `packageId` / `state` / `metadata`) instead of the document itself
// would fail NOWHERE: the selector would simply stop appearing, on every
// deployment, and a released feature would read downstream as a hardcoded
// client — which is exactly how #14026 was raised.
//
// Nothing else covers it. `GetMetaItemsResponseSchema` declares `items` as
// `unknown[]`, so the spec states nothing about the per-item shape; the
// consumer-side pin (objectui#7738) carries a COPIED FIXTURE of today's body
// and by construction moves right or wrong TOGETHER with this producer; and the
// named-mapping suite above reads its artifact through `getMetaItem`, never
// through the list door. A consumer that degrades to empty + a schema that
// declares nothing + no producer pin = a reading that cannot fail. This block
// is the producer's half of it.
//
// ⭐ THREE producer paths, and the third is the reason this is not one test.
// A pin over `registerApp` alone would be green forever precisely because
// `registerApp` is not the producer anyone would change. `MetadataManager`
// — installed as the `metadata` service, the registrar the file-based artifact
// loader uses — is the one whose envelope could realistically start reaching
// the wire, so it is pinned here explicitly rather than assumed to travel with
// the others. Measured: the three paths agree on the document but NOT on the
// decorations — `registerApp` stamps `_packageId` + `_provenance` (it knows the
// owning package), the other two carry `_diagnostics` alone — so "they all look
// the same" is not a premise this block is entitled to.
//
// ⚠️ Scope: this asserts the two facts the consumer actually reads — a
// TOP-LEVEL `targetObject`, and NO nested `metadata` member. Whether
// `GetMetaItemsResponseSchema.items` should be narrowed from `unknown` is a
// SPEC decision (narrowing a published declaration carries a manual floor) and
// is deliberately not taken here.
// ---------------------------------------------------------------------------
describe('GET /meta/mapping — items are raw documents, not publish envelopes (#15907)', () => {
  const MAPPING_TEMPLATE = {
    name: 'saved_task_feed',
    label: 'Saved task feed',
    sourceFormat: 'csv',
    targetObject: 'task',
    fieldMapping: [
      { source: 'ID', target: 'id', transform: 'none' },
      { source: 'Task Title', target: 'title', transform: 'none' },
    ],
    mode: 'upsert',
    upsertKey: ['id'],
  };

  // Every producer path DECORATES the document it was handed, IN PLACE, so each
  // registration gets its own copy. A shared literal carries one path's
  // `_packageId` into the next path's reading — measured while writing this
  // block, and it makes the weaker paths look like the stronger one.
  const mappingDoc = () => JSON.parse(JSON.stringify(MAPPING_TEMPLATE));

  /**
   * The consumer's own predicate, replicated on this side of the wire:
   * `listImportMappings` keeps the items whose TOP-LEVEL `targetObject` names
   * the object. Spelled as a filter rather than an index lookup because the
   * filter is what makes a shape change SILENT downstream — it answers `[]`,
   * not an error — and therefore what has to be made loud here.
   */
  const asConsumerSees = (items: unknown[], object: string) =>
    (items ?? []).filter((it: any) => it?.targetObject === object);

  const listMapping = async (rest: any) => {
    const route = rest.getRoutes().find(
      (r: any) => r.method === 'GET' && r.path === '/api/v1/meta/:type',
    );
    expect(route).toBeDefined();
    const res = makeRes();
    // `headers` is not dressing — the conditional-GET branch reads
    // `req.headers['if-none-match']`.
    await route.handler(
      { method: 'GET', params: { type: 'mapping' }, query: {}, body: {}, headers: {} } as any,
      res,
    );
    return res;
  };

  /** The whole claim, applied identically to every producer path below. */
  const expectRawDocumentShape = (res: any) => {
    expect(res._status ?? 200).toBeLessThan(400);
    expect(res._json).toMatchObject({ type: 'mapping' });
    expect(Array.isArray(res._json.items)).toBe(true);

    // What the console actually sees. A publish envelope has no top-level
    // `targetObject`, so this filter answers `[]` — the silent failure, made
    // into a red one.
    const visible = asConsumerSees(res._json.items, 'task');
    expect(visible.map((m: any) => m.name)).toEqual(['saved_task_feed']);

    const item: any = visible[0];
    // `targetObject` is TOP-LEVEL — not `item.metadata.targetObject`.
    expect(item.targetObject).toBe('task');
    // …and there is no nested `metadata` member it could have moved into. The
    // envelope this refuses is `{ name, packageId, state, metadata }`.
    expect(Object.prototype.hasOwnProperty.call(item, 'metadata')).toBe(false);
    // The rest of the document is served at the top level as well, so a
    // half-move (identity kept, body nested) cannot pass either.
    expect(item.sourceFormat).toBe('csv');
    expect(Array.isArray(item.fieldMapping)).toBe(true);
    expect(item.fieldMapping[0]).toMatchObject({ source: 'ID', target: 'id' });
  };

  it('path 1 — a manifest `mappings:` entry installed through `registerApp`', async () => {
    const { engine, rest } = await boot();
    engine.registerApp({ id: 'feed_pkg', name: 'feed_pkg', mappings: [mappingDoc()] });
    expectRawDocumentShape(await listMapping(rest));
  });

  it('path 2 — a direct `registry.registerItem`', async () => {
    const { engine, rest } = await boot();
    engine.registry.registerItem('mapping', mappingDoc() as any, 'name');
    expectRawDocumentShape(await listMapping(rest));
  });

  it('path 3 — `MetadataManager.register`, installed as the `metadata` service', async () => {
    // The registrar the file-based artifact loader uses. It holds the document
    // under `(type, name)` and `list()` hands the document back; the publish
    // envelope this test refuses is the shape it would serve if that ever
    // became the thing it returns.
    const services = new Map<string, any>();
    const metadata = new MetadataManager({ formats: ['json'], loaders: [] });
    await metadata.register('mapping', MAPPING_TEMPLATE.name, mappingDoc());
    services.set('metadata', metadata);
    const { rest } = await boot(services);
    expectRawDocumentShape(await listMapping(rest));
  });
});

/**
 * [#36794] The REST import door's answer for a scoped lookup cell naming a
 * record that exists only under ANOTHER parent: `reason`
 * `reference_out_of_scope`, with the scoping column and its cell as data on the
 * cell error, while a value that matches no record at all keeps
 * `reference_not_found`. A real engine and a real `dependsOn` declaration, so
 * the scope is the one a deployment resolves, not a fake's.
 */
describe('import route — a scoped lookup miss whose value exists under another parent', () => {
  const XP_PROJECT = {
    name: 'xp_project', label: 'Project', systemFields: false,
    fields: {
      id: { name: 'id', type: 'text' as const, primaryKey: true },
      name: { name: 'name', type: 'text' as const, label: 'Name' },
    },
  };
  const XP_TASK = {
    name: 'xp_task', label: 'Task', systemFields: false,
    fields: {
      id: { name: 'id', type: 'text' as const, primaryKey: true },
      name: { name: 'name', type: 'text' as const, label: 'Name' },
      project: { name: 'project', type: 'lookup' as const, label: 'Project', reference: 'xp_project', displayField: 'name' },
    },
  };
  const XP_TIMESHEET = {
    name: 'xp_timesheet', label: 'Timesheet', systemFields: false,
    fields: {
      id: { name: 'id', type: 'text' as const, primaryKey: true },
      project: { name: 'project', type: 'lookup' as const, label: 'Project', reference: 'xp_project', displayField: 'name' },
      task: {
        name: 'task', type: 'lookup' as const, label: 'Task', reference: 'xp_task', displayField: 'name',
        dependsOn: [{ field: 'project', param: 'project' }],
      },
    },
  };

  it('answers reference_out_of_scope naming Project and its cell, and keeps reference_not_found for a value nobody has', async () => {
    const { engine, route } = await boot();
    for (const o of [XP_PROJECT, XP_TASK, XP_TIMESHEET]) engine.registry.registerObject(o as any);
    await engine.syncSchemas();
    await engine.insert('xp_project', { id: 'p1', name: 'Apollo' });
    await engine.insert('xp_project', { id: 'p2', name: 'Gemini' });
    await engine.insert('xp_task', { id: 't1', name: 'Design review', project: 'p1' });

    expect(route).toBeDefined();
    const res = makeRes();
    await route!.handler({
      params: { object: 'xp_timesheet' },
      body: {
        format: 'json',
        rows: [
          { id: 's1', project: 'Apollo', task: 'Design review' },  // under its own project → resolves
          { id: 's2', project: 'Gemini', task: 'Design review' },  // Apollo's task, row says Gemini
          { id: 's3', project: 'Gemini', task: 'Retrospective' },  // no task has this name
        ],
      },
    } as any, res);

    expect(res._json).toMatchObject({ created: 1, errors: 2 });
    const [, outOfScope, missing] = res._json.results;
    expect(outOfScope).toMatchObject({
      row: 2, ok: false, field: 'task', code: 'reference_out_of_scope',
      error: 'Task: no record matches "Design review" (Project = "Gemini")',
    });
    expect(outOfScope.errors).toEqual([{
      field: 'task', code: 'reference_out_of_scope',
      message: 'Task: no record matches "Design review" (Project = "Gemini")',
      scope: [{ field: 'project', value: 'Gemini' }],
    }]);
    expect(missing).toMatchObject({ row: 3, ok: false, field: 'task', code: 'reference_not_found' });
    expect(missing.errors[0]).not.toHaveProperty('scope');
    expect(await engine.findOne('xp_timesheet', { where: { id: 's1' } })).toMatchObject({ task: 't1' });
  });
});

/**
 * [#44912] A price list: one price for everybody beside the prices of single
 * customers. `blankKeyFields` lets the row without a customer be found again.
 */
describe('import route — a key field a row may leave blank (blankKeyFields)', () => {
  const PRICE = {
    name: 'price', label: 'Price', systemFields: false,
    fields: {
      id: { name: 'id', type: 'text' as const, primaryKey: true },
      item: { name: 'item', type: 'text' as const, label: 'Item' },
      customer: { name: 'customer', type: 'lookup' as const, label: 'Customer', reference: 'user' },
      region: { name: 'region', type: 'text' as const, label: 'Region' },
      channel: { name: 'channel', type: 'text' as const, label: 'Channel', defaultValue: 'web' },
      valid_from: { name: 'valid_from', type: 'date' as const, label: 'Valid from' },
      amount: { name: 'amount', type: 'number' as const, label: 'Amount' },
    },
  };
  let engine: any;
  let route: any;

  beforeEach(async () => {
    ({ engine, route } = await boot());
    engine.registry.registerObject(PRICE as any);
    await engine.syncSchemas();
  });

  const saveMapping = (over: Record<string, unknown> = {}) => engine.registry.registerItem('mapping', {
    name: 'price_list', targetObject: 'price', sourceFormat: 'csv', mode: 'upsert',
    upsertKey: ['item', 'customer', 'valid_from'], blankKeyFields: ['customer'],
    fieldMapping: [
      { source: 'Item', target: 'item' }, { source: 'Customer', target: 'customer' }, { source: 'Region', target: 'region' },
      { source: 'Channel', target: 'channel' }, { source: 'From', target: 'valid_from' }, { source: 'Amount', target: 'amount' },
    ],
    ...over,
  } as any, 'name');
  const importPrices = async (rows: string[], body: Record<string, unknown> = {}, header = 'Item,Customer,Region,From,Amount') => {
    const res = makeRes();
    await route.handler({
      params: { object: 'price' },
      body: { format: 'csv', csv: [header, ...rows].join('\n'), mappingName: 'price_list', ...body },
    } as any, res);
    return res;
  };
  /** The audit columns and the owner, written by the two plugins that write them on a server. */
  const stampAsTheServerDoes = async () => {
    const everything = { name: 'member_default', label: 'Member', objects: { '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } } };
    const services: Record<string, unknown> = {
      manifest: { register: vi.fn() }, objectql: engine,
      metadata: { get: async (type: string, name: string) => (type === 'permission' ? everything : engine.getSchema(name)) ?? null, list: async () => [everything] },
    };
    const ctx = {
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }, registerService: vi.fn(),
      getService: (name: string) => {
        if (!(name in services)) throw new Error(`service not registered: ${name}`);
        return services[name];
      },
    };
    (new ObjectQLPlugin(engine) as any).registerAuditHooks(ctx);
    const security = new SecurityPlugin({ fallbackPermissionSet: 'member_default' });
    await security.init(ctx as never);
    await security.start(ctx as never);
  };
  const stored = async () => (await engine.find('price', { where: {} }))
    .map((r: any) => [r.customer ?? null, r.region ?? null, r.amount]).sort((a: any[], b: any[]) => a[2] - b[2]);

  it('importing a list twice changes both prices, and leaves another customer\'s alone', async () => {
    saveMapping();
    await engine.insert('price', { id: 'other', item: 'A', customer: 'u2', valid_from: '2026-01-01', amount: 50 });
    expect((await importPrices(['A,,,2026-01-01,10', 'A,张三,,2026-01-01,9']))._json).toMatchObject({ created: 2, updated: 0, errors: 0 });
    const again = ['A,,,2026-01-01,12', 'A,张三,,2026-01-01,11'];
    expect((await importPrices(again, { dryRun: true }))._json).toMatchObject({ created: 0, updated: 2, errors: 0 });
    expect((await importPrices(again))._json).toMatchObject({ created: 0, updated: 2, errors: 0 });
    expect(await stored()).toEqual([['u1', null, 11], [null, null, 12], ['u2', null, 50]]);
    // An update-only import finds the general price too, where it skipped it.
    expect((await importPrices(['A,,,2026-01-01,13'], { writeMode: 'update', skipBlankMatchKey: true }))._json).toMatchObject({ updated: 1, skipped: 0 });
  });

  it('CONTROL: without the key such a row is created again, and with ordered key sets it is refused, as before', async () => {
    saveMapping({ blankKeyFields: undefined });
    for (const amount of [10, 12]) {
      expect((await importPrices([`A,,,2026-01-01,${amount}`]))._json).toMatchObject({ created: 1, updated: 0 });
    }
    saveMapping();
    const sets = await importPrices(['A,,,2026-01-01,1'], { matchFields: [['item', 'customer', 'valid_from']] });
    expect(sets._json.results).toMatchObject([{ action: 'failed', code: 'BLANK_MATCH_KEY' }]);
  });

  it('a key set the request names keeps the list, and drops the names it does not carry', async () => {
    // "channel", which the object fills and the file does not have, would refuse the import if it stayed on the list.
    saveMapping({ upsertKey: ['item', 'customer', 'channel'], blankKeyFields: ['customer', 'channel'] });
    expect((await importPrices(['A,,,2026-01-01,10']))._status).toBe(400);
    for (const [amount, counts] of [[10, { created: 1 }], [12, { updated: 1 }]] as const) {
      expect((await importPrices([`A,,,2026-01-01,${amount}`], { matchFields: ['item', 'customer'] }))._json).toMatchObject({ errors: 0, ...counts });
    }
    // A row blank in every key field has no key, whatever the list names.
    expect((await importPrices([',,,2026-01-01,1'], { matchFields: ['customer'], skipBlankMatchKey: true }))._json).toMatchObject({ skipped: 1 });
  });

  it('an empty text is empty, nullValues make a blank, and two such records are ambiguous', async () => {
    saveMapping({ upsertKey: ['item', 'region'], blankKeyFields: ['region'] });
    await engine.insert('price', { id: 'e', item: 'A', region: '', amount: 1 });
    expect((await importPrices(['A,,n/a,2026-01-01,2'], { nullValues: ['n/a'] }))._json.results).toMatchObject([{ action: 'updated', id: 'e' }]);
    await engine.insert('price', { id: 'n', item: 'A', region: null, amount: 3 });
    expect((await importPrices(['A,,,2026-01-01,4']))._json.results).toMatchObject([{ action: 'failed', code: 'AMBIGUOUS_MATCH' }]);
  });

  it('a customer the file misspells is a failed row, never the price for everybody', async () => {
    saveMapping();
    await engine.insert('price', { id: 'general', item: 'A', valid_from: '2026-01-01', amount: 10 });
    for (const dryRun of [true, false]) {
      const res = await importPrices(['A,张三三,,2026-01-01,1'], { dryRun });
      expect(res._json).toMatchObject({ created: 0, updated: 0, errors: 1 });
      expect(res._json.results).toMatchObject([{ action: 'failed', field: 'customer', code: 'reference_not_found' }]);
    }
    expect(await stored()).toEqual([[null, null, 10]]);
  });

  it('two rows of one file that leave it blank and agree in the rest share a key', async () => {
    saveMapping();
    const res = await importPrices(['A,,,2026-01-01,10', 'A,,,2026-01-01,11', 'A,张三,,2026-01-01,9']);
    expect(res._json.results.map((r: any) => r.code ?? r.action)).toEqual(['DUPLICATE_MATCH_KEY', 'DUPLICATE_MATCH_KEY', 'created']);
  });

  it('refuses a field the object fills itself, and a file without the column, before any row', async () => {
    for (const dryRun of [true, false]) {
      saveMapping({ upsertKey: ['item', 'channel'], blankKeyFields: ['channel'] });
      const filled = await importPrices(['A,web,10'], { dryRun }, 'Item,Channel,Amount');
      expect(filled._status).toBe(400);
      expect(filled._json).toMatchObject({ code: 'INVALID_REQUEST' });
      expect(filled._json.error).toContain('the object fills "channel" (by its default) when a record is created without it');
      saveMapping();
      const absent = await importPrices(['A,张三,2026-01-01,10'], { dryRun }, 'Item,Client,From,Amount');
      expect(absent._status).toBe(400);
      expect(absent._json.error).toContain('no row has a column for "customer" (read from "Customer")');
    }
    expect(await stored()).toEqual([]);
    // The template's mark on a required column, and a JSON null, are the column.
    expect((await importPrices(['A,,2026-01-01,10'], {}, 'Item,Customer *,From,Amount'))._json).toMatchObject({ created: 1 });
    saveMapping({ sourceFormat: 'json' });
    const json = { format: 'json', csv: undefined, rows: [{ Item: 'A', Customer: null, From: '2026-01-01', Amount: 11 }] };
    expect((await importPrices([], json))._json).toMatchObject({ updated: 1, errors: 0 });
  });

  it('refuses exactly the fields the engine fills on a create', async () => {
    const lines = (fn: string) => ({ type: 'summary', summaryOperations: { object: 'tier_line', function: fn, ...(fn === 'count' ? {} : { field: 'qty' }) } });
    const options = [{ label: 'Low', value: 'low' }, { label: 'High', value: 'high', default: true }];
    engine.registry.registerObject({
      name: 'tier', label: 'Tier',
      fields: {
        id: { name: 'id', type: 'text', primaryKey: true }, code: { type: 'text' },
        tenant_id: { type: 'text' }, preset: { type: 'text', defaultValue: 'x' }, marked: { type: 'select', options }, no: { type: 'autonumber', autonumberFormat: 'T-{0000}' },
        line_count: lines('count'), line_sum: lines('sum'),
        // CONTROL: these are blank on the record a create makes.
        line_min: lines('min'), empty_text: { type: 'text', defaultValue: '' }, plain: { type: 'text' },
        unmarked: { type: 'select', options: [{ label: 'Low', value: 'low' }] },
      },
    } as any);
    engine.registry.registerObject({
      name: 'tier_line', label: 'Tier Line', systemFields: false,
      fields: {
        id: { name: 'id', type: 'text', primaryKey: true }, qty: { type: 'number' },
        tier: { type: 'master_detail', reference: 'tier' },
      },
    } as any);
    await engine.syncSchemas();
    await stampAsTheServerDoes();
    const { id } = await engine.insert('tier', { code: 'A' }, { context: { userId: 'u1', tenantId: 'org_default', positions: [], permissions: [], posture: 'MEMBER' } });
    const created = await engine.findOne('tier', { where: { id }, context: { isSystem: true } });
    const stamped = ['id', 'created_at', 'created_by', 'updated_at', 'updated_by', 'owner_id', 'tenant_id'];
    const fields = [...stamped, 'preset', 'marked', 'no', 'line_count', 'line_sum', 'line_min', 'empty_text', 'plain', 'unmarked', 'queue'];
    const refused: string[] = [];
    for (const field of fields) {
      engine.registry.registerItem('mapping', {
        name: 'tiers', targetObject: 'tier', sourceFormat: 'csv', mode: 'upsert', upsertKey: ['code', field], blankKeyFields: [field],
        fieldMapping: [{ source: 'Code', target: 'code' }, { source: 'Field', target: field }],
      } as any, 'name');
      const res = makeRes();
      await route.handler({ params: { object: 'tier' }, body: { format: 'csv', csv: 'Code,Field\nB,', mappingName: 'tiers', dryRun: true } } as any, res);
      if (res._status === 400) {
        expect(res._json.error).toContain(`the object fills "${field}" (`);
        refused.push(field);
      }
    }
    expect(refused).toEqual([...stamped, 'preset', 'marked', 'no', 'line_count', 'line_sum']);
    expect(refused).toEqual(fields.filter((field) => (created[field] ?? '') !== ''));
  });
});
