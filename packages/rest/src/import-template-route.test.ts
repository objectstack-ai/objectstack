// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `GET /data/:object/export?template=true` through the REAL route, driven by a
 * REAL {@link ObjectQL} engine + {@link ObjectStackProtocolImplementation} on a
 * better-sqlite3 `:memory:` driver — the stack `export-integration.test.ts`
 * boots. Objects here keep the registry's system fields ON, so the columns the
 * registry injects onto every object are really there to be excluded.
 *
 * Also here: the proof that WITHOUT `?template=true` the export is byte for
 * byte what it was before the mode existed — see the last describe block —
 * and that the template is judged by the IMPORT door's gates, never the
 * export's (#20896 ruling A).
 */

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import { RestServer } from './rest-server';
import { parseXlsxToRows } from './import-prepare.js';
import { SysUnit } from '@objectstack/platform-objects/system';
import { fr, zhCN, zhHant } from '@objectstack/platform-objects/apps';
import { STANDARD_UNITS } from '@objectstack/spec/data';
import { TEMPLATE_READER_CLAIMS, isTemplateRequired, templateInsertDefault } from './import-template.js';
import { loadXlsxWorkbook } from './xlsx-test-loader.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

function makeSqliteDriver() {
  return new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
}

const liveEngines: ObjectQL[] = [];
afterEach(async () => {
  vi.useRealTimers();
  while (liveEngines.length) {
    try { await liveEngines.pop()?.destroy(); } catch { /* noop */ }
  }
});

function createMockServer() {
  const noop = () => {};
  return { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
}

/** Collects what the handler writes: status, headers, JSON body, binary chunks. */
function makeRes() {
  const chunks: Buffer[] = [];
  const headers: Record<string, string> = {};
  let status = 200;
  let json: any;
  const res: any = {
    write: (c: any) => { chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c))); return true; },
    end: () => {},
    header: (n: string, v: string) => { headers[n] = v; return res; },
    status: (s: number) => { status = s; return res; },
    json: (b: any) => { json = b; return res; },
  };
  return { res, headers, body: () => Buffer.concat(chunks), status: () => status, json: () => json };
}

// ---------------------------------------------------------------------------
// Objects — registry system fields ON (the default), one field per rule.
// ---------------------------------------------------------------------------

const ACCOUNT = {
  name: 'account', label: '客户',
  fields: { name: { name: 'name', type: 'text', label: 'Account name' } },
};

const LINE = {
  name: 'line', label: 'Line',
  fields: {
    name: { name: 'name', type: 'text' },
    deal: { name: 'deal', type: 'master_detail', reference: 'deal' },
    qty: { name: 'qty', type: 'number' },
  },
};

const DEAL = {
  name: 'deal', label: 'Deal',
  fields: {
    title: { name: 'title', type: 'text', label: 'Title', required: true },
    approval: {
      name: 'approval', type: 'select', label: 'Approval', readonly: true, defaultValue: 'draft',
      options: [{ label: 'Draft', value: 'draft' }, { label: 'Approved', value: 'approved' }],
    },
    stage: {
      name: 'stage', type: 'select', label: 'Stage',
      options: [{ label: 'Open', value: 'open' }, { label: 'Won', value: 'won' }],
    },
    secret_note: { name: 'secret_note', type: 'text', label: 'Hidden note', hidden: true },
    classified: { name: 'classified', type: 'text', label: 'System flagged', system: true },
    amount: { name: 'amount', type: 'currency', label: 'Amount' },
    doubled: { name: 'doubled', type: 'formula', label: 'Doubled', expression: 'amount * 2' },
    total_qty: { name: 'total_qty', type: 'summary', label: 'Total qty', summaryOperations: { object: 'line', field: 'qty', function: 'sum' } },
    code: { name: 'code', type: 'autonumber', label: 'Code', autonumberFormat: 'D-{0000}' },
    hot: { name: 'hot', type: 'boolean', label: 'Hot' },
    tags: {
      name: 'tags', type: 'multiselect', label: 'Tags',
      options: [{ label: 'VIP', value: 'vip' }, { label: 'New', value: 'new' }],
    },
    close_date: { name: 'close_date', type: 'date', label: 'Close date' },
    account: { name: 'account', type: 'lookup', label: 'Account', reference: 'account' },
    salary: { name: 'salary', type: 'number', label: 'Salary' },
  },
};

/** The six columns the registry injects onto every object (the card's table). */
const INJECTED = ['organization_id', 'created_at', 'created_by', 'updated_at', 'updated_by', 'owner_id'];

/**
 * A security service's `explain` answering "may create" for every object —
 * the caller half of the import door's gates on `?template=true` (#20896).
 */
const MAY_CREATE = async (request: { operation: string }) => ({ allowed: request.operation === 'create' });

interface BootOptions {
  security?: Record<string, unknown>;
}

async function boot(opts: BootOptions = {}) {
  const engine = new ObjectQL();
  liveEngines.push(engine);
  engine.registerDriver(makeSqliteDriver(), true);
  await engine.init();
  for (const o of [ACCOUNT, LINE, DEAL]) engine.registry.registerObject(o as any);
  await engine.syncSchemas();
  // A real `single` install's Default Organization: the system writes below
  // derive it (ADR-0131 D9), as a fresh NOT NULL tenant column requires (D1).
  await installDefaultOrganization(engine);
  await engine.insert('account', { id: 'a1', name: 'Acme' });
  // [#21516] The protocol reads the stored-metadata family; the engine refuses a
  // name its registry does not hold, so the harness registers the family as a boot
  // does — after the DDL, so an unprovisioned store still answers "no such table".
  for (const o of [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
    if (!engine.registry.getObject(o.name)) engine.registry.registerObject(o as any);
  }
  const protocol = new ObjectStackProtocolImplementation(engine as any);
  const findData = vi.spyOn(protocol as any, 'findData');
  const rest = new RestServer(createMockServer() as any, protocol as any, { api: { requireAuth: false } } as any);
  (rest as any).resolveExecCtx = async () => ({ userId: 'test-user', timezone: 'UTC' });
  if (opts.security) (rest as any).resolveSecurityService = async () => opts.security;
  rest.registerRoutes();
  const route = (method: string, path: string) => rest.getRoutes().find((r: any) => r.method === method && r.path === path)!;
  const exportRoute = route('GET', '/api/v1/data/:object/export');
  const importRoute = route('POST', '/api/v1/data/:object/import');
  const get = async (query: Record<string, unknown>, object = 'deal', headers: Record<string, string> = {}) => {
    const out = makeRes();
    await exportRoute.handler({ params: { object }, query, headers } as any, out.res);
    return out;
  };
  return { engine, protocol, findData, get, importRoute, rest };
}

/**
 * A workbook as this file reads it: sheet names and cell values, never the
 * dropdowns. exceljs's reader expands each range-keyed `<dataValidation>` into
 * one entry per covered cell, and the template covers `TEMPLATE_VALIDATED_ROWS`
 * (50 000) rows per dropdown column: measured on the `deal` template, 100 000
 * entries and 39 ms a parse in full, 4 ms with the node skipped, every sheet's
 * values identical. No case here asserts on a dropdown; `import-template.test.ts`
 * pins them, read in full. The one case that writes a workbook back for the
 * import door reads it in full, so the file it imports carries its dropdowns.
 */
const readWorkbook = (bytes: Buffer) => loadXlsxWorkbook(bytes, { ignoreNodes: ['dataValidations'] });

const headerRow = async (bytes: Buffer, sheet = 0) => {
  const wb = await readWorkbook(bytes);
  return { wb, header: (wb.worksheets[sheet].getRow(1).values as unknown[]).slice(1) as string[] };
};

/**
 * The process's first loads, paid during collection rather than inside the
 * first cases' clocks (AGENTS.md: clocked windows measure behaviour, never
 * loading). The route `import()`s `exceljs` lazily (`xlsx-module.ts`), and
 * each path the cases take — the SQL driver, the template writer in both
 * locales, the workbook reader and writer, both import formats, the three
 * export formats — runs cold the first time. One throwaway engine walks each
 * path once and is destroyed before the first case runs. No case sees its
 * engine, its rows or its spies: every case boots an engine of its own.
 */
async function warmUpFirstLoads(): Promise<void> {
  const { engine, get, importRoute } = await boot();
  liveEngines.splice(liveEngines.indexOf(engine), 1);
  try {
    const bytes = (await get({ template: 'true' })).body();
    await parseXlsxToRows(bytes);
    const wb = await loadXlsxWorkbook(bytes);
    const headers = (wb.worksheets[0].getRow(1).values as unknown[]).slice(1) as string[];
    const fields = (wb.worksheets[1].getColumn(2).values as unknown[]).slice(5, 5 + headers.length) as string[];
    const mapping = Object.fromEntries(headers.map((h, i) => [h, fields[i]]));
    await importRows(importRoute, 'deal', { format: 'xlsx', xlsxBase64: bytes.toString('base64'), mapping });
    await importRows(importRoute, 'deal', { format: 'json', rows: [{ title: 'warm-up' }] });
    await wb.xlsx.writeBuffer();
    await readWorkbook((await get({ template: 'true', locale: 'zh-CN' })).body());
    for (const format of ['xlsx', 'csv', 'json']) await get({ format });
  } finally {
    await engine.destroy();
  }
}

// At module scope, never in a hook: vitest clocks a hook as it clocks a test.
await warmUpFirstLoads();

// ---------------------------------------------------------------------------

describe('?template=true — the import template, through the real stack', () => {
  it('answers an xlsx template without reading a single row', async () => {
    const { get, findData } = await boot();
    const out = await get({ template: 'true' });
    expect(out.status()).toBe(200);
    expect(out.headers['Content-Type']).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(out.headers['X-Export-Template']).toBe('true');
    // No security service composed: no field-level projection applies.
    expect(out.headers['X-Export-Template-Projection']).toBe('none');
    expect(out.headers['Content-Disposition']).toMatch(/^attachment; filename="deal-template-\d{8}-\d{6}\.xlsx"/);
    expect(findData).not.toHaveBeenCalled();
    const { wb } = await headerRow(out.body());
    expect(wb.worksheets[0].actualRowCount).toBe(2); // header + example, zero data rows
  });

  it('[#46199] fileNamePrefix names the template file too', async () => {
    const { get } = await boot();
    const out = await get({ template: 'true', fileNamePrefix: 'Q4 deals' });
    expect(out.status()).toBe(200);
    expect(out.headers['Content-Disposition'].replace(/\d{8}-\d{6}/g, 'NOW'))
      .toBe(`attachment; filename="Q4_deals-NOW.xlsx"; filename*=UTF-8''Q4%20deals-NOW.xlsx`);
  });

  it('none of the registry-injected columns is a template column — on an object that has all seven', async () => {
    const { get, protocol } = await boot();
    const schema: any = (await (protocol as any).getMetaItem({ type: 'object', name: 'deal' })).item;
    for (const f of INJECTED) expect(Object.keys(schema.fields), `${f} is injected`).toContain(f);
    const { header } = await headerRow((await get({ template: 'true' })).body());
    const wb = await readWorkbook((await get({ template: 'true' })).body());
    const fieldColumn = (wb.worksheets[1].getColumn(2).values as unknown[]).slice(5).filter(Boolean);
    for (const f of INJECTED) expect(fieldColumn, f).not.toContain(f);
    expect(header).not.toContain('Owner');
  });

  it('keeps exactly the writable declared fields, in declaration order, the required one marked', async () => {
    const { get } = await boot();
    const out = await get({ template: 'true' });
    const { wb, header } = await headerRow(out.body());
    // `secret_note` is `hidden: true` and writable, so it is a column.
    expect(header).toEqual(['Title *', 'Stage', 'Hidden note', 'Amount', 'Hot', 'Tags', 'Close date', 'Account', 'Salary']);
    const fields = (wb.worksheets[1].getColumn(2).values as unknown[]).slice(5, 5 + header.length);
    expect(fields).toEqual(['title', 'stage', 'secret_note', 'amount', 'hot', 'tags', 'close_date', 'account', 'salary']);
  });

  it('the lookup column names its target by the target object\'s label', async () => {
    const { get } = await boot();
    const wb = await readWorkbook((await get({ template: 'true' })).body());
    const howToFill = String(wb.worksheets[1].getCell('E12').value);
    expect(wb.worksheets[1].getCell('B12').value).toBe('account');
    expect(howToFill).toContain('客户');
  });

  it('?fields= is honoured as asked', async () => {
    const { get } = await boot();
    const { header } = await headerRow((await get({ template: 'true', fields: 'code,title' })).body());
    expect(header).toEqual(['Code', 'Title *']);
  });

  it('?locale=zh-CN answers the Chinese sheets', async () => {
    const { get } = await boot();
    const wb = await readWorkbook((await get({ template: 'true', locale: 'zh-CN' })).body());
    expect(wb.worksheets.map((w) => w.name)).toEqual(['模板', '填写说明']);
  });

  it('an Accept-Language of zh-CN answers the Chinese sheets too', async () => {
    const { get } = await boot();
    const wb = await readWorkbook((await get({ template: 'true' }, 'deal', { 'accept-language': 'zh-CN,zh;q=0.9' })).body());
    expect(wb.worksheets.map((w) => w.name)).toEqual(['模板', '填写说明']);
  });

  it('with no locale at all the sheets are English', async () => {
    const { get } = await boot();
    const wb = await readWorkbook((await get({ template: 'true' })).body());
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Template', 'Instructions']);
  });

  it('format=xlsx is accepted beside it', async () => {
    const { get } = await boot();
    expect((await get({ template: 'true', format: 'xlsx' })).status()).toBe(200);
  });
});

describe('?template=true — what the app says about a field (#47115)', () => {
  const RATE = {
    name: 'rate', label: 'Rate',
    fields: {
      week: { name: 'week', type: 'text', label: 'Week', description: 'ISO week, as 2026-W46' },
      price: { name: 'price', type: 'number', label: 'Price', inlineHelpText: 'CNY per tonne, excluding tax.', description: 'Source: contract' },
      margin: { name: 'margin', type: 'number', label: 'Margin', description: 'For managers' },
    },
  };
  const BUNDLE = { 'zh-CN': { objects: { rate: { label: '价格', fields: {
    week: { label: '周', help: 'ISO 周,例如 2026-W46' }, price: { label: '单价', help: '人民币/吨,不含税' },
  } } } } };

  async function descriptions(query: Record<string, unknown>, security?: Record<string, unknown>) {
    const { get, engine, rest } = await boot({ security });
    engine.registry.registerObject(RATE as any);
    (rest as any).resolveI18nService = async () => ({
      getLocales: () => Object.keys(BUNDLE), getTranslations: (locale: string) => (BUNDLE as any)[locale], getDefaultLocale: () => 'en',
    });
    const out = await get({ template: 'true', ...query }, 'rate');
    expect(out.status(), JSON.stringify(out.json())).toBe(200);
    const guide = (await readWorkbook(out.body())).worksheets[1];
    const names = (guide.getColumn(2).values as unknown[]).slice(5) as string[];
    return Object.fromEntries(names.map((name, i) => [name, guide.getCell(5 + i, 6).value]));
  }

  it('is on the instructions sheet in the caller\'s language', async () => {
    expect(await descriptions({ locale: 'en' })).toEqual({
      week: 'ISO week, as 2026-W46', price: 'CNY per tonne, excluding tax.', margin: 'For managers',
    });
    expect(await descriptions({ locale: 'zh-CN' })).toEqual({
      week: 'ISO 周,例如 2026-W46', price: '人民币/吨,不含税', margin: 'For managers',
    });
  });

  it('is shown only for a field the caller may read, whether ?fields= names it or they may only write it', async () => {
    const all = ['week', 'price', 'margin'];
    const security = (readable: string[] | undefined) => ({
      explain: MAY_CREATE, getWritableFields: async () => all, getReadableFields: async () => readable,
    });
    const shown = { week: 'ISO week, as 2026-W46', margin: 'For managers' };
    expect(await descriptions({ fields: 'week,margin' })).toEqual(shown);
    expect(await descriptions({ fields: 'week,margin' }, security(all))).toEqual(shown);
    expect(await descriptions({ fields: 'week,margin' }, security(['week', 'price']))).toEqual({ ...shown, margin: null });
    expect(await descriptions({}, security(['week']))).toEqual({ week: shown.week, price: null, margin: null });
    expect(await descriptions({ fields: 'week,margin' }, security(undefined))).toEqual({ week: null, margin: null });
  });

  it.each([{ fields: 'week,margin' }, {}])('a failed answer about the readable fields shows none, and the file is served: %j', async (query) => {
    expect(await descriptions(query, {
      explain: MAY_CREATE, getWritableFields: async () => ['week', 'margin'], getReadableFields: async () => { throw new Error('store down'); },
    })).toEqual({ week: null, margin: null });
  });
});

describe('?template=true — field-level security: the WRITE projection', () => {
  // `salary` is readable and NOT editable for this caller; `amount` is neither.
  const READABLE = ['title', 'stage', 'secret_note', 'hot', 'tags', 'close_date', 'account', 'salary'];
  const WRITABLE = ['title', 'stage', 'secret_note', 'hot', 'tags', 'close_date', 'account'];

  it('a field the caller may read but not edit is absent, and the response names the write projection', async () => {
    const { get } = await boot({
      security: { explain: MAY_CREATE, getReadableFields: async () => READABLE, getWritableFields: async () => WRITABLE },
    });
    const out = await get({ template: 'true' });
    const { wb, header } = await headerRow(out.body());
    expect(header).not.toContain('Salary');
    expect(header).not.toContain('Amount');
    expect(header).toContain('Account');
    expect(out.headers['X-Export-Template-Projection']).toBe('writable');
    expect(wb.worksheets[1].getCell(3, 1).value).toBeNull();
  });

  it('a security service without getWritableFields: narrowed by the read projection, and the response says so', async () => {
    const { get } = await boot({ security: { explain: MAY_CREATE, getReadableFields: async () => READABLE } });
    const out = await get({ template: 'true' });
    const { wb, header } = await headerRow(out.body());
    expect(header).toContain('Salary');
    expect(header).not.toContain('Amount');
    expect(out.headers['X-Export-Template-Projection']).toBe('readable');
    expect(String(wb.worksheets[1].getCell(3, 1).value)).toContain('cannot say which fields you can edit');
  });

  it('a security service that answers neither projection fails the request instead of an unnarrowed header', async () => {
    const { get } = await boot({
      security: { explain: MAY_CREATE, getWritableFields: async () => undefined, getReadableFields: async () => undefined },
    });
    const out = await get({ template: 'true' });
    expect(out.status()).toBe(500);
    expect(out.json()?.error?.code ?? out.json()?.code).toBe('INTERNAL_ERROR');
    expect(out.body().length).toBe(0);
  });
});

describe('?template=true — the IMPORT door\'s gates decide, not the export\'s (#20896 ruling A)', () => {
  // The template carries no records, so it answers to whoever may import:
  // the object's `import` exposure, then the caller's create permission. The
  // export gates (`export` exposure, `canExport`) neither admit nor refuse it.
  const noCreate = async () => ({ allowed: false });

  it('create on the object and no allowExport → 200 and the workbook', async () => {
    const canExport = vi.fn(async () => false);
    const explain = vi.fn(MAY_CREATE);
    const { get } = await boot({ security: { canExport, explain, getWritableFields: async () => ['title', 'stage'] } });
    const out = await get({ template: 'true' });
    expect(out.status()).toBe(200);
    expect(out.headers['Content-Type']).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(out.headers['X-Export-Template']).toBe('true');
    expect((await headerRow(out.body())).header).toEqual(['Title *', 'Stage']);
    expect(explain).toHaveBeenCalledWith({ object: 'deal', operation: 'create' }, expect.objectContaining({ userId: 'test-user' }));
    expect(canExport).not.toHaveBeenCalled();
  });

  it('no create → 403 PERMISSION_DENIED from the import door, and the template builder is never called', async () => {
    const getWritableFields = vi.fn(async () => ['title']);
    const { get, rest } = await boot({ security: { canExport: async () => false, explain: noCreate, getWritableFields } });
    const builder = vi.spyOn(rest as any, 'answerImportTemplate');
    const out = await get({ template: 'true' });
    expect(out.status()).toBe(403);
    expect(out.json()).toMatchObject({ success: false, error: { code: 'PERMISSION_DENIED', details: { object: 'deal' } } });
    expect(out.body().length).toBe(0);
    expect(builder).not.toHaveBeenCalled();
    expect(getWritableFields).not.toHaveBeenCalled();
  });

  it('allowExport and no create → 403 on template=true — the export permission admits no template', async () => {
    const canExport = vi.fn(async () => true);
    const getWritableFields = vi.fn(async () => ['title']);
    const { get, rest } = await boot({ security: { canExport, explain: noCreate, getWritableFields } });
    const builder = vi.spyOn(rest as any, 'answerImportTemplate');
    const out = await get({ template: 'true' });
    expect(out.status()).toBe(403);
    expect(out.json()).toMatchObject({ success: false, error: { code: 'PERMISSION_DENIED', details: { object: 'deal' } } });
    expect(out.body().length).toBe(0);
    expect(builder).not.toHaveBeenCalled();
    expect(getWritableFields).not.toHaveBeenCalled();
    expect(canExport).not.toHaveBeenCalled();
  });

  it('a create verdict that throws is a denial, never a grant', async () => {
    const { get } = await boot({
      security: { explain: async () => { throw new Error('permission sets did not resolve'); }, getWritableFields: async () => ['title'] },
    });
    const out = await get({ template: 'true' });
    expect(out.status()).toBe(403);
    expect(out.json()?.error?.code).toBe('PERMISSION_DENIED');
    expect(out.body().length).toBe(0);
  });

  it('an object exposing create but not export serves the template — its export exposure no longer stands in front', async () => {
    const { get, engine } = await boot();
    engine.registry.registerObject({
      // `export` is derived from `list`; `import` from `create ∨ update`.
      name: 'intake', label: 'Intake', enable: { apiMethods: ['create'] },
      fields: { title: { name: 'title', type: 'text', label: 'Title' } },
    } as any);
    const out = await get({ template: 'true' }, 'intake');
    expect(out.status()).toBe(200);
    expect((await headerRow(out.body())).header).toEqual(['Title']);
  });

  it('an object exposing export but neither create nor update is refused 405 before the template', async () => {
    const { get, engine, rest } = await boot();
    engine.registry.registerObject({
      name: 'ledger', label: 'Ledger', enable: { apiMethods: ['get', 'list'] },
      fields: { title: { name: 'title', type: 'text' } },
    } as any);
    const builder = vi.spyOn(rest as any, 'answerImportTemplate');
    const out = await get({ template: 'true' }, 'ledger');
    expect(out.status()).toBe(405);
    expect(out.json()).toMatchObject({ code: 'OBJECT_API_METHOD_NOT_ALLOWED' });
    expect(out.body().length).toBe(0);
    expect(builder).not.toHaveBeenCalled();
  });
});

describe('?template= — refusals (nested VALIDATION_ERROR, nothing written)', () => {
  const refused = async (query: Record<string, unknown>) => {
    const { get, findData } = await boot();
    const out = await get(query);
    expect(out.status(), JSON.stringify(query)).toBe(400);
    expect(out.json()?.error?.code).toBe('VALIDATION_ERROR');
    expect(out.body().length).toBe(0);
    expect(findData).not.toHaveBeenCalled();
    return String(out.json()?.error?.message);
  };

  it('a value other than true / false', async () => {
    expect(await refused({ template: 'yes' })).toContain('takes true or false');
  });

  it('a row parameter beside template=true', async () => {
    expect(await refused({ template: 'true', limit: '5' })).toContain('"limit"');
  });

  it('a non-xlsx format beside template=true', async () => {
    expect(await refused({ template: 'true', format: 'csv' })).toContain('format "csv"');
  });

  it('template supplied twice', async () => {
    expect(await refused({ template: ['true', 'true'] })).toContain('template');
  });

  it('an unknown object answers 404, not a template', async () => {
    const { get } = await boot();
    const out = await get({ template: 'true' }, 'no_such_object');
    expect(out.status()).toBe(404);
    expect(out.body().length).toBe(0);
  });
});

describe('?template=true — the template filled in and imported back', () => {
  it('the example row imports through the real import door with no coercion error', async () => {
    const { get, importRoute, engine } = await boot();
    const bytes = (await get({ template: 'true' })).body();
    // What the import reader sees, and the column mapping a client builds
    // from the header (the `*` stripped) — objectui's wizard does the same.
    const rows = await parseXlsxToRows(bytes);
    expect(rows).toHaveLength(1);
    const wb = await readWorkbook(bytes);
    const headers = (wb.worksheets[0].getRow(1).values as unknown[]).slice(1) as string[];
    const fields = (wb.worksheets[1].getColumn(2).values as unknown[]).slice(5, 5 + headers.length) as string[];
    const mapping = Object.fromEntries(headers.map((h, i) => [h, fields[i]]));

    const out = makeRes();
    await importRoute.handler({
      params: { object: 'deal' },
      body: { format: 'xlsx', xlsxBase64: bytes.toString('base64'), mapping },
    } as any, out.res);
    const report = out.json();
    const codes = (report?.results ?? []).map((r: any) => r.code).filter(Boolean);
    expect(codes, JSON.stringify(report)).toEqual([]);
    expect(report).toMatchObject({ total: 1, ok: 1, errors: 0, created: 1 });

    const [stored] = await engine.find('deal', {});
    expect(stored).toMatchObject({
      title: 'Sample', stage: 'open', secret_note: 'Sample', amount: 1, hot: true, tags: ['vip', 'new'], salary: 1,
    });
    expect(String(stored.close_date)).toContain('2026-01-31');
  });
});

// ---------------------------------------------------------------------------
// The `*`: starred exactly when the engine refuses a blank
// ---------------------------------------------------------------------------

/** A required select whose option is marked `default: true` — the showcase task's `status` shape. */
const TICKET = {
  name: 'ticket', label: 'Ticket',
  fields: {
    title: { name: 'title', type: 'text', label: 'Title', required: true },
    status: {
      name: 'status', type: 'select', label: 'Status', required: true,
      options: [{ label: 'Backlog', value: 'backlog', default: true }, { label: 'Done', value: 'done' }],
    },
  },
};

/** Import rows through the real door and return the report. */
async function importRows(importRoute: any, object: string, body: Record<string, unknown>) {
  const out = makeRes();
  await importRoute.handler({ params: { object }, body } as any, out.res);
  return out.json();
}

describe('?template=true — a required field the engine fills from its option default', () => {
  it('is not starred, its instructions row says not required, and a blank cell imports to the default', async () => {
    const { get, importRoute, engine } = await boot();
    engine.registry.registerObject(TICKET as any);
    await engine.syncSchemas();
    // A real `single` install's Default Organization: the system writes below
    // derive it (ADR-0131 D9), as a fresh NOT NULL tenant column requires (D1).
    await installDefaultOrganization(engine);

    const bytes = (await get({ template: 'true' }, 'ticket')).body();
    const wb = await loadXlsxWorkbook(bytes);
    const headers = (wb.worksheets[0].getRow(1).values as unknown[]).slice(1) as string[];
    expect(headers).toEqual(['Title *', 'Status']);
    const guide = wb.worksheets[1];
    expect([guide.getCell('A6').value, guide.getCell('B6').value, guide.getCell('D6').value]).toEqual(['Status', 'status', 'No']);
    expect([guide.getCell('A5').value, guide.getCell('D5').value]).toEqual(['Title *', 'Yes']);

    // Fill the template the way a user does: a title, the Status cell left blank.
    const sheet = wb.worksheets[0];
    sheet.getCell('A2').value = 'Blank status';
    sheet.getCell('B2').value = null;
    const filled = Buffer.from(await wb.xlsx.writeBuffer());
    const report = await importRows(importRoute, 'ticket', {
      format: 'xlsx', xlsxBase64: filled.toString('base64'), mapping: { 'Title *': 'title', Status: 'status' },
    });
    expect(report, JSON.stringify(report)).toMatchObject({ total: 1, ok: 1, errors: 0, created: 1 });
    const [stored] = await engine.find('ticket', {});
    expect(stored).toMatchObject({ title: 'Blank status', status: 'backlog' });
  });
});

describe('?template=true — the filled template imports through a saved mapping (#44464)', () => {
  const ITEM = {
    name: 'item', label: 'Item',
    fields: {
      code: { name: 'code', type: 'text', label: 'Code', required: true },
      title: { name: 'title', type: 'text', label: 'Name', required: true },
      brand: { name: 'brand', type: 'text', label: 'Brand' },
    },
  };
  const ZH_LABELS = { objects: { item: { label: '物料', fields: { code: { label: '编码' }, title: { label: '名称' }, brand: { label: '品牌' } } } } };
  /** The three source names a mapping reads the item's fields from. */
  const mappingOf = (name: string, [code, title, brand]: readonly [string, string, string]) => ({
    name, label: name, targetObject: 'item', mode: 'upsert', upsertKey: ['code'],
    fieldMapping: [
      { source: code, target: 'code' },
      { source: title, target: 'title' },
      { source: brand, target: 'brand', transform: 'uppercase' },
    ],
  });

  /** Download the template in `locale`, fill one row, import it by `mappingName`. */
  async function importFilled(locale: string, sources?: readonly [string, string, string]) {
    const { engine, get, importRoute, rest } = await boot();
    engine.registry.registerObject(ITEM as any);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    (rest as any).resolveI18nService = async () => ({
      getLocales: () => ['en', 'zh-CN'], getDefaultLocale: () => 'en', t: (key: string) => key,
      getTranslations: (l: string) => (l === 'zh-CN' ? ZH_LABELS : {}),
    });
    if (sources) engine.registry.registerItem('mapping', mappingOf('item_feed', sources) as any, 'name');

    const wb = await loadXlsxWorkbook((await get({ template: 'true', locale }, 'item')).body());
    const sheet = wb.worksheets[0];
    const header = (sheet.getRow(1).values as unknown[]).slice(1) as string[];
    ['a-1', 'Bracket', 'Acme'].forEach((value, i) => { sheet.getCell(2, i + 1).value = value; });
    const report = await importRows(importRoute, 'item', {
      format: 'xlsx', xlsxBase64: Buffer.from(await wb.xlsx.writeBuffer()).toString('base64'),
      ...(sources ? { mappingName: 'item_feed' } : { mapping: { [header[0]]: 'code', [header[1]]: 'title', [header[2]]: 'brand' } }),
    });
    return { header, report, stored: await engine.find('item', {}) };
  }

  it.each([
    ['en', ['Code', 'Name', 'Brand'], ['Code *', 'Name *', 'Brand']],
    ['zh-CN', ['编码', '名称', '品牌'], ['编码 *', '名称 *', '品牌']],
  ] as const)('%s: a mapping whose sources are the column labels creates the row, transforms applied', async (locale, sources, written) => {
    const { header, report, stored } = await importFilled(locale, sources);
    expect(header).toEqual(written);
    expect(report, JSON.stringify(report)).toMatchObject({ total: 1, ok: 1, errors: 0, created: 1 });
    expect(stored).toEqual([expect.objectContaining({ code: 'a-1', title: 'Bracket', brand: 'ACME' })]);
  });

  it.each(['en', 'zh-CN'])('%s: without a saved mapping the row is created as before', async (locale) => {
    const { report, stored } = await importFilled(locale);
    expect(report, JSON.stringify(report)).toMatchObject({ total: 1, ok: 1, errors: 0, created: 1 });
    expect(stored).toEqual([expect.objectContaining({ code: 'a-1', title: 'Bracket', brand: 'Acme' })]);
  });

  it('a mapping whose own sources end in the mark still reads them', async () => {
    const { report, stored } = await importFilled('en', ['Code *', 'Name *', 'Brand']);
    expect(report, JSON.stringify(report)).toMatchObject({ total: 1, ok: 1, errors: 0, created: 1 });
    expect(stored).toEqual([expect.objectContaining({ code: 'a-1', title: 'Bracket', brand: 'ACME' })]);
  });

  it('CONTROL: a mapping that names other columns is refused, for the match key no column fills (#45166)', async () => {
    const { report, stored } = await importFilled('en', ['Item No', 'Description', 'Maker']);
    expect(report).toMatchObject({ code: 'INVALID_REQUEST', error: expect.stringContaining('upsertKey names "code", but no column') });
    expect(stored).toEqual([]);
  });
});

/**
 * [#47115] The template shows a field's placeholder as the example exactly when
 * the import takes it: each field here is asked twice, by the template and
 * through the real import door, on a row that fills it with its placeholder.
 */
const WEEK_RULE = { type: 'format', regex: '^\\d{4}-W\\d{2}$', message: 'A week is written as 2026-W46.' };
const EXAMPLE_FIELDS: Record<string, { def: Record<string, unknown>; rule?: Record<string, unknown>; shown: boolean }> = {
  value: { def: { type: 'text', placeholder: '2026-W46' }, shown: true },
  instruction: { def: { type: 'textarea', placeholder: 'Describe the cargo' }, shown: true },
  rule_kept: { def: { type: 'text', placeholder: '2026-W46' }, rule: WEEK_RULE, shown: true },
  rule_broken: { def: { type: 'text', placeholder: 'e.g. 2026-W46' }, rule: WEEK_RULE, shown: false },
  rule_off: { def: { type: 'text', placeholder: 'Week' }, rule: { ...WEEK_RULE, active: false }, shown: true },
  rule_warns: { def: { type: 'text', placeholder: 'Week' }, rule: { ...WEEK_RULE, severity: 'warning' }, shown: true },
  rule_on_update: { def: { type: 'text', placeholder: 'Week' }, rule: { ...WEEK_RULE, events: ['update'] }, shown: true },
  rule_email: { def: { type: 'text', placeholder: 'Your address' }, rule: { type: 'format', format: 'email', message: 'x' }, shown: false },
  rule_url: { def: { type: 'text', placeholder: 'acme.com' }, rule: { type: 'format', format: 'url', message: 'x' }, shown: false },
  rule_phone: { def: { type: 'text', placeholder: '12345' }, rule: { type: 'format', format: 'phone', message: 'x' }, shown: false },
  rule_bad_pattern: { def: { type: 'text', placeholder: 'Week' }, rule: { type: 'format', regex: '(', format: 'email', message: 'x' }, shown: true },
  rule_json: { def: { type: 'text', placeholder: '{"a":1}' }, rule: { type: 'format', format: 'json', message: 'x' }, shown: true },
  too_long: { def: { type: 'text', maxLength: 5, placeholder: '2026-W46' }, shown: false },
  too_short: { def: { type: 'text', minLength: 9, placeholder: '2026-W46' }, shown: false },
  country: { def: { type: 'text', valueDomain: 'iso_3166_alpha2', placeholder: 'France' }, shown: false },
  country_code: { def: { type: 'text', valueDomain: 'iso_3166_alpha2', placeholder: 'FR' }, shown: true },
  email: { def: { type: 'email', placeholder: 'ada@acme.com' }, shown: true },
  email_words: { def: { type: 'email', placeholder: 'Your email' }, shown: false },
  url: { def: { type: 'url', placeholder: 'acme.com' }, shown: true },
  url_too_long_once_stored: { def: { type: 'url', maxLength: 15, placeholder: 'acme.example' }, shown: false },
  url_long_enough_once_stored: { def: { type: 'url', minLength: 15, placeholder: 'acme.example' }, shown: true },
  url_rule: { def: { type: 'url', placeholder: 'acme.com' }, rule: { type: 'format', format: 'url', message: 'x' }, shown: true },
  url_words: { def: { type: 'url', placeholder: 'Your site' }, shown: false },
  phone: { def: { type: 'phone', placeholder: '12345' }, shown: true },
  phone_words: { def: { type: 'phone', placeholder: 'Mobile' }, shown: false },
};

describe('?template=true — the example the app gives (#47115)', () => {
  it('is the placeholder of the field exactly when the import takes that value', async () => {
    const { get, importRoute, engine } = await boot();
    const entries = Object.entries(EXAMPLE_FIELDS);
    engine.registry.registerObject({
      name: 'sampled', label: 'Sampled',
      fields: Object.fromEntries(entries.map(([name, { def }]) => [name, { name, label: name, ...def }])),
      validations: entries.flatMap(([field, { rule }]) => (rule ? [{ name: `${field}_rule`, field, ...rule }] : [])),
    } as any);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);

    const sheet = (await readWorkbook((await get({ template: 'true' }, 'sampled')).body())).worksheets[0];
    const shown = Object.fromEntries(entries.map(([name, { def }], i) => {
      expect(sheet.getRow(1).getCell(i + 1).value).toBe(name);
      return [name, sheet.getRow(2).getCell(i + 1).value === def.placeholder];
    }));
    const report = await importRows(importRoute, 'sampled', { format: 'json', rows: entries.map(([name, { def }]) => ({ [name]: def.placeholder })) });
    const taken = Object.fromEntries(entries.map(([name], i) => [name, report.results.find((r: any) => r.row === i + 1)?.ok]));
    const expected = Object.fromEntries(entries.map(([name, { shown: s }]) => [name, s]));
    expect(taken).toEqual(expected);
    expect(shown).toEqual(expected);
  });

  it('is in the caller\'s language, and stays away for a field the caller may not read', async () => {
    const bundle: any = { 'zh-CN': { objects: { cargo: { fields: { name: { placeholder: '铁矿石' } } } } } };
    const example = async (locale: string, security?: Record<string, unknown>) => {
      const { get, engine, rest } = await boot({ security });
      engine.registry.registerObject({ name: 'cargo', label: 'Cargo', fields: { name: { name: 'name', type: 'text', label: 'Name', placeholder: 'Iron ore' } } } as any);
      (rest as any).resolveI18nService = async () => ({
        getLocales: () => Object.keys(bundle), getTranslations: (l: string) => bundle[l], getDefaultLocale: () => 'en',
      });
      return (await readWorkbook((await get({ template: 'true', locale }, 'cargo')).body())).worksheets[0].getCell('A2').value;
    };
    expect(await example('en')).toBe('Iron ore');
    expect(await example('zh-CN')).toBe('铁矿石');
    const security = (readable: string[]) => ({ explain: MAY_CREATE, getWritableFields: async () => ['name'], getReadableFields: async () => readable });
    expect(await example('zh-CN', security(['name']))).toBe('铁矿石');
    expect(await example('zh-CN', security([]))).toBe('示例');
  });
});

/**
 * `isTemplateRequired` mirrors the engine's insert-time default
 * (`ObjectQL.applyFieldDefaults` + `resolveOptionDefault`, both private, so
 * the template cannot call them). This battery holds the mirror to the engine:
 * for every shape, the template's own header is starred exactly when the real
 * import door refuses a blank cell, and a filled blank stores the default the
 * mirror predicts.
 */
const OPTS = [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }, { label: 'C', value: 'c' }];
const mark = (...values: string[]) => OPTS.map((o) => (values.includes(o.value) ? { ...o, default: true } : o));

/**
 * A shared picklist whose option is marked `default: true`. A field bound to it
 * authors NO options of its own — the registry resolves the list onto the
 * served field — so the template's object read and the engine's registry
 * schema must BOTH see the resolved options, or the template would unstar a
 * column the engine still refuses blank. `served` is that resolved field, for
 * the direct mirror check below (which reads a field def, not the registry).
 */
const PARITY_PICKLIST = { name: 'pty_list', label: 'List', options: mark('b') };

const PARITY: Record<string, { def: Record<string, unknown>; blank: 'refused' | 'accepted'; stored?: unknown; served?: Record<string, unknown> }> = {
  plain: { def: { type: 'text' }, blank: 'refused' },
  default_value: { def: { type: 'text', defaultValue: 'x' }, blank: 'accepted', stored: 'x' },
  default_value_false: { def: { type: 'boolean', defaultValue: false }, blank: 'accepted', stored: false },
  option_default: { def: { type: 'select', options: mark('b') }, blank: 'accepted', stored: 'b' },
  option_default_first_wins: { def: { type: 'select', options: mark('a', 'c') }, blank: 'accepted', stored: 'a' },
  option_default_multiselect: { def: { type: 'multiselect', options: mark('a', 'c') }, blank: 'accepted', stored: ['a', 'c'] },
  option_default_select_multiple: { def: { type: 'select', multiple: true, options: mark('b') }, blank: 'accepted', stored: ['b'] },
  option_default_any_type: { def: { type: 'text', options: [{ label: 'X', value: 'x', default: true }] }, blank: 'accepted', stored: 'x' },
  no_marked_option: { def: { type: 'select', options: OPTS }, blank: 'refused' },
  marked_option_without_value: { def: { type: 'select', options: [{ label: 'A', default: true }, { label: 'B', value: 'b' }] }, blank: 'refused' },
  non_canonical_flag: { def: { type: 'select', options: OPTS.map((o) => ({ ...o, default: 'true' })) }, blank: 'refused' },
  default_value_null: { def: { type: 'text', defaultValue: null }, blank: 'refused' },
  default_value_null_option_default: { def: { type: 'select', defaultValue: null, options: mark('c') }, blank: 'accepted', stored: 'c' },
  default_value_beats_option: { def: { type: 'select', defaultValue: 'a', options: mark('b') }, blank: 'accepted', stored: 'a' },
  default_value_empty_string: { def: { type: 'text', defaultValue: '' }, blank: 'refused' },
  default_value_empty_array: { def: { type: 'multiselect', defaultValue: [], options: mark('a') }, blank: 'refused' },
  readonly: { def: { type: 'text', readonly: true }, blank: 'accepted' },
  system: { def: { type: 'text', system: true }, blank: 'accepted' },
  autonumber: { def: { type: 'autonumber', autonumberFormat: 'N-{0000}' }, blank: 'accepted' },
  // An address field that names parts: a default is refused like a typed address, for the part it leaves out.
  address_parts: { def: { type: 'address', requiredParts: ['city'] }, blank: 'refused' },
  address_parts_default_misses_one: { def: { type: 'address', requiredParts: ['city'], defaultValue: { street: '1 Main Street' } }, blank: 'refused' },
  address_parts_default_blank_part: { def: { type: 'address', requiredParts: ['city'], defaultValue: { street: '1 Main Street', city: ' ' } }, blank: 'refused' },
  address_parts_default_full: {
    def: { type: 'address', requiredParts: ['city'], defaultValue: { city: 'Springfield' } }, blank: 'accepted', stored: { city: 'Springfield' },
  },
  address_no_parts_default: {
    def: { type: 'address', defaultValue: { street: '1 Main Street' } }, blank: 'accepted', stored: { street: '1 Main Street' },
  },
  // The default is refused whatever the field's own `required` says.
  address_parts_optional: { def: { type: 'address', required: false, requiredParts: ['city'] }, blank: 'accepted' },
  address_parts_optional_default_misses_one: {
    def: { type: 'address', required: false, requiredParts: ['city'], defaultValue: { street: '1 Main Street' } }, blank: 'refused',
  },
  address_parts_optional_default_empty: { def: { type: 'address', required: false, requiredParts: ['city'], defaultValue: { street: '' } }, blank: 'accepted' },
  address_parts_readonly_default_misses_one: {
    def: { type: 'address', readonly: true, requiredParts: ['city'], defaultValue: { street: '1 Main Street' } }, blank: 'accepted',
  },
  address_parts_system_default_misses_one: {
    def: { type: 'address', system: true, requiredParts: ['city'], defaultValue: { street: '1 Main Street' } }, blank: 'accepted',
  },
  // An expression is evaluated at insert time, so its envelope is not read as an address.
  address_parts_expression_default: {
    def: { type: 'address', requiredParts: ['city'], defaultValue: { dialect: 'cel', source: "{'city': 'Springfield'}" } }, blank: 'accepted',
  },
  picklist_option_default: {
    def: { type: 'select', picklist: 'pty_list' }, blank: 'accepted', stored: 'b',
    served: { type: 'select', picklist: 'pty_list', options: mark('b') },
  },
};

/**
 * The parity case's own budget (#21428): {@link PARITY_MS_PER_SHAPE} per shape,
 * so it grows with the battery. Vitest's default 5000ms is one budget for the
 * whole case, and this case is a loop. It ran past 5000ms twice on a loaded
 * Test Core shard.
 *
 * Measured with phase timers in a throwaway copy of this file, on a 4-vCPU box
 * that other jobs shared. The whole file ran each time, so this case ran after
 * the 25 cases above it, as it does in CI.
 *
 *   load                         whole case    boot     register+sync  loop
 *   idle, 5 runs                 941-1085ms    5-6ms    14-15ms        920-1063ms
 *   2 runs of the file at once   1105-1671ms   5-7ms    15-21ms        1084-1642ms
 *   8 busy loops, 3 runs         2232-2632ms   9-10ms   31-46ms        2190-2576ms
 *   24 busy loops, 3 runs        7654-8371ms   36-44ms  91-142ms       7525-8165ms
 *
 * The loop is 98% of the case under every load, and its cost is the work this
 * case asserts on. Each shape builds a template through the real route, parses
 * the workbook, and imports a row through the real import door, about a third
 * of the loop each. The engine boot is already warm at this point in the file,
 * and boot plus registering and syncing the 20 objects is 2% of the case, so
 * moving the boot into a `beforeAll` would not fix this. The parse has since
 * stopped reading the dropdowns (`readWorkbook` above), so its share is smaller
 * than the table measured. The budget below is unchanged.
 *
 * The budget per shape: the slowest per-shape cost measured above is 419ms
 * (8371ms / 20, at 24 busy loops). 1000ms is about 2.4x that, and about 18x the
 * slowest idle cost (1085ms / 20 = 54ms). For the 20 shapes here the case gets
 * 20000ms.
 */
const PARITY_MS_PER_SHAPE = 1_000;

describe('the `*` agrees with the engine: starred exactly when the import door refuses a blank', () => {
  it('for every shape of default the engine reads', async () => {
    const { get, importRoute, engine } = await boot();
    const objectOf = (key: string) => `pty_${key}`;
    engine.registry.registerItem('picklist', PARITY_PICKLIST, 'name', 'com.test.parity');
    for (const [key, { def }] of Object.entries(PARITY)) {
      engine.registry.registerObject({
        name: objectOf(key), label: key,
        fields: { title: { name: 'title', type: 'text' }, f: { name: 'f', label: 'F', required: true, ...def } },
      } as any);
    }
    await engine.syncSchemas();
    // A real `single` install's Default Organization: the system writes below
    // derive it (ADR-0131 D9), as a fresh NOT NULL tenant column requires (D1).
    await installDefaultOrganization(engine);

    const disagreements: string[] = [];
    for (const [key, { def: authored, blank, stored, served }] of Object.entries(PARITY)) {
      // The mirror reads a field def; a picklist-bound one is judged as the registry serves it.
      const def = served ?? authored;
      const object = objectOf(key);
      // The template's own verdict — its header, via `?fields=` so every shape is a column.
      const wb = await readWorkbook((await get({ template: 'true', fields: 'f' }, object)).body());
      const starred = wb.worksheets[0].getCell('A1').value === 'F *';
      expect(wb.worksheets[1].getCell('D5').value, key).toBe(starred ? 'Yes' : 'No');
      expect(isTemplateRequired({ required: true, ...def }), key).toBe(starred);

      // The engine's verdict — a blank cell through the real import door.
      const report = await importRows(importRoute, object, { format: 'json', rows: [{ title: key, f: '' }] });
      const refused = report?.errors === 1;
      if (refused) expect(report.results?.[0], key).toMatchObject({ ok: false, field: 'f', code: 'required' });
      else expect(report, `${key}: ${JSON.stringify(report)}`).toMatchObject({ ok: 1, errors: 0, created: 1 });

      if (starred !== refused) disagreements.push(`${key}: template ${starred ? 'starred' : 'unstarred'}, engine ${refused ? 'refused' : 'accepted'} the blank`);
      expect(refused ? 'refused' : 'accepted', key).toBe(blank);
      if (!refused && stored !== undefined) {
        const [row] = await engine.find(object, {});
        expect(row?.f, key).toEqual(stored);
        expect(templateInsertDefault({ required: true, ...def }), key).toEqual(stored);
      }
    }
    expect(disagreements).toEqual([]);
  }, Object.keys(PARITY).length * PARITY_MS_PER_SHAPE);

  it.each([true, false])('an address whose default leaves out a part (required: %s): the row the instructions ask for is stored', async (required) => {
    const { get, importRoute, engine } = await boot();
    engine.registry.registerObject({
      name: 'site', label: 'Site',
      fields: {
        title: { name: 'title', type: 'text' },
        f: { name: 'f', label: 'F', type: 'address', required, requiredParts: ['city'], defaultValue: { street: '1 Main Street' } },
      },
    } as any);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    const wb = await readWorkbook((await get({ template: 'true', fields: 'f' }, 'site')).body());
    expect(wb.worksheets[1].getCell('E5').value).toMatch(/Fill f\.city on every row: without it the row is refused\.$/);

    const report = await importRows(importRoute, 'site', { format: 'csv', csv: 'title,f.city\nBlank,\nFilled,Springfield' });
    expect(report).toMatchObject({ total: 2, ok: 1, errors: 1 });
    expect(report.results.find((r: any) => !r.ok)).toMatchObject({ row: 1, field: 'f', code: 'required' });
    expect(await engine.find('site', {})).toEqual([expect.objectContaining({ title: 'Filled', f: { city: 'Springfield' } })]);
  });
});

// ---------------------------------------------------------------------------
// Without ?template=true: byte for byte the pre-change output
// ---------------------------------------------------------------------------

/**
 * The export's output BEFORE `?template=` existed, captured by running these
 * same eight requests against these same fixtures on `origin/main` at
 * 6bff748bbd (the branch point), with `Date` frozen at the instant below and
 * the business timezone resolved to UTC — which makes every byte, the xlsx zip
 * and the `Content-Disposition` stamp included, reproducible on any host
 * (measured identical under TZ=Asia/Shanghai and TZ=America/New_York).
 * `bytes` + `sha256` cover the whole body; the text bodies are also kept
 * verbatim so a difference reads as a diff. `X-Export-Limit` alone is newer:
 * without `limit` it says 1000000 since #45725, over the same bytes.
 */
const FROZEN_NOW = '2026-09-29T12:34:56.000Z';
const STAMP = '20260929-123456';
const disposition = (ext: string) => `attachment; filename="task-${STAMP}.${ext}"; filename*=UTF-8''Task-${STAMP}.${ext}`;
const headersFor = (ext: string, contentType: string, limit: string, styles?: string) => ({
  'Content-Type': contentType,
  'Content-Disposition': disposition(ext),
  'X-Export-Format': ext,
  'X-Export-Limit': limit,
  ...(styles ? { 'X-Export-Styles': styles } : {}),
  'Cache-Control': 'no-store',
});
const CSV = 'text/csv; charset=utf-8';
const JSON_TYPE = 'application/json; charset=utf-8';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/**
 * [#34163] A csv export with content opens with one UTF-8 byte-order mark
 * (EF BB BF). The csv bodies below are the pre-change capture with that mark
 * in front: `bytes` is the capture's count + 3 and `sha256` covers the marked
 * body. The empty csv writes nothing, so it carries no mark and is unchanged.
 */
const CSV_MARK = '\uFEFF';

const PRE_CHANGE: Record<string, {
  query: Record<string, string>;
  headers: Record<string, string>;
  sha256: string;
  bytes: number;
  text?: string;
}> = {
  csvDefault: {
    query: {},
    headers: headersFor('csv', CSV, '1000000'),
    sha256: 'f5287f81628967bd16e3dda468e3ff457fbbf7526432d3dc1fc5b8e63e7050fd',
    bytes: 126,
    text: CSV_MARK + 'ID,标题,完成,优先级,截止,负责人\r\n1,写代码,是,高,2026-06-30,张三\r\n2,写文档,否,低,2026-07-01,李四\r\n',
  },
  json: {
    query: { format: 'json' },
    headers: headersFor('json', JSON_TYPE, '1000000'),
    sha256: '6bb52c02c92995b7a80767a6aae481a0ede2cf57acf01f945cbab24f6cbbfc91',
    bytes: 355,
    text: '[{"id":"1","created_at":"2026-09-29T12:34:56.000Z","updated_at":"2026-09-29T12:34:56.000Z","title":"写代码","done":"是","priority":"高","due":"2026-06-30","owner":"张三"},{"id":"2","created_at":"2026-09-29T12:34:56.000Z","updated_at":"2026-09-29T12:34:56.000Z","title":"写文档","done":"否","priority":"低","due":"2026-07-01","owner":"李四"}]',
  },
  xlsxStyled: {
    query: { format: 'xlsx' },
    headers: headersFor('xlsx', XLSX, '1000000', 'applied'),
    sha256: '4f90c3cc545cad6f21f2df21eed705ac9e12fce6122fc0795ddad1d5203d9eaa',
    bytes: 6206,
  },
  xlsxUnstyled: {
    query: { format: 'xlsx', limit: '20000' },
    headers: headersFor('xlsx', XLSX, '20000', 'dropped'),
    sha256: 'ed02f9dfba285b0a16a11f079c51b790839f578de11830e5b14b2e5ca9d03315',
    bytes: 6137,
  },
  csvFields: {
    query: { format: 'csv', fields: 'title,owner' },
    headers: headersFor('csv', CSV, '1000000'),
    sha256: 'af30704ae43a9fe7e9acd573263506e0106c90533180381ac22e3fa15b277fdc',
    bytes: 57,
    text: CSV_MARK + '标题,负责人\r\n写代码,张三\r\n写文档,李四\r\n',
  },
  csvNoHeader: {
    query: { format: 'csv', header: 'false' },
    headers: headersFor('csv', CSV, '1000000'),
    sha256: '696b5d73315034609fdcdead91aee26f538cce8b953d6ee3cc3dc96947bc40d9',
    bytes: 81,
    text: CSV_MARK + '1,写代码,是,高,2026-06-30,张三\r\n2,写文档,否,低,2026-07-01,李四\r\n',
  },
  csvEmptyNoProjection: {
    query: { format: 'csv', filter: '{"title":"nope"}' },
    headers: headersFor('csv', CSV, '1000000'),
    sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    bytes: 0,
    text: '',
  },
  xlsxEmptyExplicitFields: {
    query: { format: 'xlsx', fields: 'id,title', filter: '{"title":"nope"}' },
    headers: headersFor('xlsx', XLSX, '1000000', 'applied'),
    sha256: '8bcba0e24aa4e17c410831c7ed31041bc94b4075bbe511dbefde5e17f4709c3b',
    bytes: 5934,
  },
};

/**
 * `export-integration.test.ts`'s fixtures: `systemFields: false`, two rows. An
 * optional security service is composed the way `boot` composes one.
 */
async function bootExportFixture(security?: Record<string, unknown>) {
  const engine = new ObjectQL();
  liveEngines.push(engine);
  engine.registerDriver(makeSqliteDriver(), true);
  await engine.init();
  engine.registry.registerObject({
    name: 'user', label: 'User', systemFields: false,
    fields: { id: { name: 'id', type: 'text', primaryKey: true }, name: { name: 'name', type: 'text', label: '姓名' } },
  } as any);
  engine.registry.registerObject({
    name: 'task', label: 'Task', systemFields: false,
    fields: {
      id: { name: 'id', type: 'text', primaryKey: true, label: 'ID' },
      title: { name: 'title', type: 'text', label: '标题' },
      done: { name: 'done', type: 'boolean', label: '完成' },
      priority: {
        name: 'priority', type: 'select', label: '优先级',
        options: [{ label: '高', value: 'high', color: '#e11d48' }, { label: '低', value: 'low', color: '#3ab' }],
      },
      due: { name: 'due', type: 'date', label: '截止' },
      owner: { name: 'owner', type: 'lookup', label: '负责人', reference: 'user', displayField: 'name' },
    },
  } as any);
  await engine.syncSchemas();
  // A real `single` install's Default Organization: the system writes below
  // derive it (ADR-0131 D9), as a fresh NOT NULL tenant column requires (D1).
  await installDefaultOrganization(engine);
  await engine.insert('user', { id: 'u1', name: '张三' });
  await engine.insert('user', { id: 'u2', name: '李四' });
  await engine.insert('task', { id: '1', title: '写代码', done: true, priority: 'high', due: '2026-06-30T00:00:00.000Z', owner: 'u1' });
  await engine.insert('task', { id: '2', title: '写文档', done: false, priority: 'low', due: '2026-07-01T00:00:00.000Z', owner: 'u2' });
  // [#21516] The protocol reads the stored-metadata family; the engine refuses a
  // name its registry does not hold, so the harness registers the family as a boot
  // does — after the DDL, so an unprovisioned store still answers "no such table".
  for (const o of [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
    if (!engine.registry.getObject(o.name)) engine.registry.registerObject(o as any);
  }
  const protocol = new ObjectStackProtocolImplementation(engine as any);
  const findData = vi.spyOn(protocol as any, 'findData');
  const rest = new RestServer(createMockServer() as any, protocol as any, { api: { requireAuth: false } } as any);
  (rest as any).resolveExecCtx = async () => ({ userId: 'test-user', timezone: 'UTC' });
  if (security) (rest as any).resolveSecurityService = async () => security;
  rest.registerRoutes();
  const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === '/api/v1/data/:object/export')!;
  return { route, findData };
}

async function exportOnce(query: Record<string, string>, security?: Record<string, unknown>) {
  vi.useFakeTimers({ now: new Date(FROZEN_NOW), toFake: ['Date'] });
  try {
    const { route, findData } = await bootExportFixture(security);
    const out = makeRes();
    // [#24945] A Chinese caller: a boolean cell follows the caller's language
    // now, and the recorded bytes below are this Chinese fixture's `是` / `否`
    // file — the bytes every caller got before, and a zh-CN caller still gets.
    await route.handler({ params: { object: 'task' }, query, headers: { 'accept-language': 'zh-CN' } } as any, out.res);
    return { ...out, findData };
  } finally {
    vi.useRealTimers();
  }
}

describe('without ?template=true the export is byte-identical to the pre-change output', () => {
  for (const [name, expected] of Object.entries(PRE_CHANGE)) {
    it(`${name}: ${JSON.stringify(expected.query)}`, async () => {
      const out = await exportOnce(expected.query);
      const body = out.body();
      expect(out.status()).toBe(200);
      expect(out.headers).toEqual(expected.headers);
      if (expected.text !== undefined) expect(body.toString('utf8')).toBe(expected.text);
      expect(body.length).toBe(expected.bytes);
      expect(createHash('sha256').update(body).digest('hex')).toBe(expected.sha256);
    });
  }

  it('template=false is the export itself, byte for byte', async () => {
    const plain = await exportOnce({});
    const off = await exportOnce({ template: 'false' });
    expect(off.status()).toBe(200);
    expect(off.headers).toEqual(plain.headers);
    expect(off.body().equals(plain.body())).toBe(true);
    expect(off.body().toString('utf8')).toBe(PRE_CHANGE.csvDefault.text);
  });

  // [#20896] The template's gate swap reaches no export request: the export
  // is still judged by `canExport`, and the create verdict is never asked.
  it('without allowExport: 403 EXPORT_NOT_PERMITTED before a row is read, whatever the caller may create', async () => {
    const explain = vi.fn(MAY_CREATE);
    const out = await exportOnce({}, { canExport: async () => false, explain });
    expect(out.status()).toBe(403);
    expect(out.json()).toMatchObject({ code: 'EXPORT_NOT_PERMITTED', object: 'task' });
    expect(out.body().length).toBe(0);
    expect(out.findData).not.toHaveBeenCalled();
    expect(explain).not.toHaveBeenCalled();
  });

  it('with allowExport and without create: the pre-change bytes, the create verdict never asked', async () => {
    const explain = vi.fn(async () => ({ allowed: false }));
    const out = await exportOnce({}, { canExport: async () => true, explain });
    const body = out.body();
    expect(out.status()).toBe(200);
    expect(out.headers).toEqual(PRE_CHANGE.csvDefault.headers);
    expect(body.toString('utf8')).toBe(PRE_CHANGE.csvDefault.text);
    expect(createHash('sha256').update(body).digest('hex')).toBe(PRE_CHANGE.csvDefault.sha256);
    expect(explain).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// [#44370] Unit, currency and address columns: what the sheet says imports
// ---------------------------------------------------------------------------

const SPARE_PART = {
  name: 'spare_part', label: 'Spare part',
  fields: {
    title: { name: 'title', type: 'text', label: 'Title', required: true },
    base_unit: { name: 'base_unit', type: 'text', label: 'Base unit', unitConfig: { unitMode: 'code' } },
    weight: {
      name: 'weight', type: 'number', label: 'Weight',
      unitConfig: { unitMode: 'record', unitField: 'weight_unit', unitDimension: 'mass' },
    },
    weight_unit: { name: 'weight_unit', type: 'text', label: 'Weight unit' },
    price: {
      name: 'price', type: 'currency', label: 'Price',
      currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' },
    },
    currency_code: { name: 'currency_code', type: 'text', label: 'Currency', valueDomain: 'iso_4217_currency' },
    made_at: { name: 'made_at', type: 'address', label: 'Made at' },
  },
};

describe('?template=true — unit, currency and address columns (#44370)', () => {
  // A deployment whose value shapes are verified refuses a malformed address.
  beforeEach(() => { vi.stubEnv('OS_DATA_VALUE_SHAPE_STRICT_ENABLED', '1'); });
  afterEach(() => { vi.unstubAllEnvs(); });

  async function bootParts(withUnits = true) {
    const ctx = await boot();
    ctx.engine.registry.registerObject(SPARE_PART as any);
    if (withUnits) ctx.engine.registry.registerObject(SysUnit as any);
    await ctx.engine.syncSchemas();
    await installDefaultOrganization(ctx.engine);
    (ctx.rest as any).resolveExecCtx = async () => ({ userId: 'test-user', timezone: 'UTC', tenantId: DEFAULT_ORGANIZATION_ID });
    const rows = (body: Array<Record<string, unknown>>) => importRows(ctx.importRoute, 'spare_part', { format: 'json', rows: body });
    return { ...ctx, rows };
  }

  it.each(['en', 'zh-CN'])('the example row imports with no refused row, in %s', async (locale) => {
    const { get, importRoute, engine } = await bootParts();
    const bytes = (await get({ template: 'true', locale }, 'spare_part')).body();
    const wb = await readWorkbook(bytes);
    const headers = (wb.worksheets[0].getRow(1).values as unknown[]).slice(1) as string[];
    const fields = (wb.worksheets[1].getColumn(2).values as unknown[]).slice(5, 5 + headers.length) as string[];
    expect(fields).toEqual(Object.keys(SPARE_PART.fields));
    const report = await importRows(importRoute, 'spare_part', {
      format: 'xlsx', xlsxBase64: bytes.toString('base64'), mapping: Object.fromEntries(headers.map((h, i) => [h, fields[i]])),
    });
    expect(report, JSON.stringify(report)).toMatchObject({ total: 1, ok: 1, errors: 0, created: 1 });
    const [stored] = await engine.find('spare_part', {});
    expect(stored).toMatchObject({ base_unit: 'H87', weight: 1, weight_unit: 'KGM', price: 1, currency_code: 'USD' });
    expect(stored.made_at ?? null).toBeNull();
  });

  it('every code the sheet lists is stored as written; every spelling it refuses is refused', async () => {
    const { rows, engine } = await bootParts();
    await engine.getDriverForObject('sys_unit')!.create('sys_unit', {
      id: 'u1', organization_id: DEFAULT_ORGANIZATION_ID, code: 'SACK_50', label: 'Sack', dimension: 'mass', ratio: 50, retired: false,
    });
    const mass = Object.keys(STANDARD_UNITS).filter((code) => STANDARD_UNITS[code].dimension === 'mass');
    const { accepted, refused } = TEMPLATE_READER_CLAIMS.currency;
    const good = await rows([
      ...mass.map((weight_unit) => ({ title: 't', weight: 1, weight_unit })),
      ...accepted.map((currency_code) => ({ title: 't', price: 1, currency_code })),
    ]);
    expect(good, JSON.stringify(good)).toMatchObject({ ok: mass.length + accepted.length, errors: 0 });

    const bad = await rows([
      { title: 'a name of two units', base_unit: 'sack' },
      { title: 'lower case', base_unit: 'kgm' },
      { title: 'another dimension', weight: 1, weight_unit: 'MTR' },
      { title: 'no unit', weight: 1 },
      { title: 'no currency', price: 1 },
      { title: 'one-cell address', made_at: '1 Main Street, Springfield' },
      ...refused.map((currency_code) => ({ title: currency_code, currency_code })),
    ]);
    expect(bad.results.map((r: any) => [r.ok, r.field]), JSON.stringify(bad)).toEqual([
      'base_unit', 'base_unit', 'weight_unit', 'weight_unit', 'currency_code', 'made_at', ...refused.map(() => 'currency_code'),
    ].map((field) => [false, field]));
  });

  it('a unit\'s name, and an organization\'s own unit by code or name, are accepted, as the sheet says', async () => {
    const { rows, engine } = await bootParts();
    await engine.getDriverForObject('sys_unit')!.create('sys_unit', {
      id: 'u1', organization_id: DEFAULT_ORGANIZATION_ID, code: 'SACK_50', label: 'Sack', dimension: 'mass', ratio: 50, retired: false,
    });
    expect(await rows([
      { title: 't', base_unit: 'piece' }, { title: 't', weight: 1, weight_unit: 'kg' },
      { title: 't', weight: 1, weight_unit: 'SACK_50' }, { title: 't', weight: 1, weight_unit: 'sack' },
    ])).toMatchObject({ ok: 4, errors: 0 });
  });

  it.each([
    ['zh-CN', zhCN, 'KGM 或 千克'], ['zh-Hant', zhHant, 'KGM 或 公斤'], ['fr', fr, 'KGM or kilogramme'], ['zh-CN', undefined, 'KGM 或 kilogram'],
  ] as const)('the unit name the sheet shows is one the same caller\'s import reads: %s', async (locale, bundle, shown) => {
    const { get, rows, rest } = await bootParts();
    (rest as any).resolveExecCtx = async () => ({ userId: 'test-user', timezone: 'UTC', tenantId: DEFAULT_ORGANIZATION_ID, locale });
    if (bundle) {
      const t = (key: string) => (bundle.messages as Record<string, string>)[key.replace('messages.', '')] ?? key;
      (rest as any).resolveI18nService = async () => ({ t });
    }
    const wb = await readWorkbook((await get({ template: 'true', locale }, 'spare_part')).body());
    const howTo = (wb.worksheets[1].getColumn(2).values as unknown[]).indexOf('weight_unit');
    expect((wb.worksheets[1].getRow(howTo).values as unknown[]).join('\n')).toContain(shown);
    expect(await rows([{ title: 't', weight: 1, weight_unit: shown.split(' ').at(-1) }])).toMatchObject({ ok: 1, errors: 0 });
  });

  it.each([
    ['an import that names no organization', { userId: 'test-user', timezone: 'UTC' }, undefined],
    ['a caller who may not read the units', undefined, Object.assign(new Error('refused'), { code: 'PERMISSION_DENIED', status: 403 })],
    ['a host without sys_unit', undefined, 'unregistered'],
  ] as const)('the sheet asks for a code only where the same caller\'s import reads no unit name: %s', async (_name, execCtx, units) => {
    const { get, rows, rest, protocol, findData } = await bootParts(units !== 'unregistered');
    if (execCtx) (rest as any).resolveExecCtx = async () => execCtx;
    if (units instanceof Error) {
      findData.mockImplementation(async (request: any) => {
        if (request.object === 'sys_unit') throw units;
        return ObjectStackProtocolImplementation.prototype.findData.call(protocol, request);
      });
    }
    const wb = await readWorkbook((await get({ template: 'true', locale: 'en' }, 'spare_part')).body());
    const howTo = (wb.worksheets[1].getColumn(2).values as unknown[]).indexOf('weight_unit');
    const sentence = (wb.worksheets[1].getRow(howTo).values as unknown[]).join('\n');
    expect(sentence).toContain("A unit code in capital letters, not the unit's name: KGM (kilogram)");
    expect(sentence).not.toContain('symbol');
    expect((await rows([
      { title: 't', weight: 1, weight_unit: 'KGM' }, { title: 't', weight: 1, weight_unit: 'kilogram' }, { title: 't', weight: 1, weight_unit: 'kg' },
    ])).results.map((r: any) => r.ok)).toEqual([true, false, false]);
  });

  it('an address imports in parts, through a saved mapping whose targets the sheet names', async () => {
    const { engine, importRoute } = await bootParts();
    const { parts } = TEMPLATE_READER_CLAIMS.address;
    engine.registry.registerItem('mapping', {
      name: 'spare_part_feed', targetObject: 'spare_part', sourceFormat: 'json',
      fieldMapping: [{ source: 'Title', target: 'title' }, ...parts.map(([part]) => ({ source: part, target: `made_at.${part}` }))],
    } as any, 'name');
    const report = await importRows(importRoute, 'spare_part', {
      format: 'json', mappingName: 'spare_part_feed', rows: [{ Title: 't', ...Object.fromEntries(parts) }],
    });
    expect(report, JSON.stringify(report)).toMatchObject({ ok: 1, errors: 0 });
    const [stored] = await engine.find('spare_part', {});
    expect(stored.made_at).toEqual(Object.fromEntries(parts));
  });
});
