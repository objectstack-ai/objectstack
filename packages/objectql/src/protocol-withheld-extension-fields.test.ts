// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#34901, #42179] A view, a form, a dataset, a report, a dashboard and a page
 * over a field a DISABLED package contributes, through the real protocol over
 * the real `ObjectQL` engine and an in-memory driver.
 *
 * Package P extends Q's object with `crm_project`; Q's list view names it as a
 * column and as its sort. Disabling P withholds the field from the served
 * object (and the data door refuses it on every axis), while Q's view keeps
 * naming it. Pinned here:
 *
 *  - the served object read says which names are withheld (`_withheldFields`),
 *    the execution face and the layered read do not, and re-enabling P clears
 *    it with no write;
 *  - the view save door judges a view write against the storage fold, so the
 *    view saves into Q's customization pair while P is off, and a typo'd
 *    column is still refused;
 *  - so do a dataset, a report, a dashboard and a page over the field (the
 *    types `JUDGED_AGAINST_STORAGE_FOLD` names, `protocol-authoring-gate.ts`);
 *  - a field the disabled package redeclares is judged as the served object
 *    declares it, and a body refused there is judged once more with the disabled
 *    package's definition: only a body wrong both ways is refused, with the
 *    first refusal.
 *
 * Test-path resolution: the protocol is `@objectstack/metadata-protocol`'s
 * `dist/`, so a change there is read here after that package is rebuilt.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServiceObject } from '@objectstack/spec/data';
import { ObjectStackProtocolImplementation, resetEnvWritableMetadataTypes } from '@objectstack/metadata-protocol';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject } from '@objectstack/metadata-core';
import { ObjectQL } from './engine.js';

const sysMetadataObject: ServiceObject = {
  name: 'sys_metadata', label: 'System Metadata',
  fields: {
    id: { name: 'id', label: 'ID', type: 'text' as const },
    type: { name: 'type', label: 'Type', type: 'text' as const, required: true },
    name: { name: 'name', label: 'Name', type: 'text' as const, required: true },
    organization_id: { name: 'organization_id', label: 'Org', type: 'text' as const },
    package_id: { name: 'package_id', label: 'Package', type: 'text' as const },
    bundle_member: { name: 'bundle_member', label: 'Bundle Member', type: 'text' as const, maxLength: 100 },
    metadata: { name: 'metadata', label: 'Body', type: 'textarea' as const },
    draft_changes: { name: 'draft_changes', label: 'Draft Changes', type: 'textarea' as const },
    checksum: { name: 'checksum', label: 'Checksum', type: 'text' as const, maxLength: 71 },
    state: { name: 'state', label: 'State', type: 'text' as const },
    version: { name: 'version', label: 'Version', type: 'number' as const },
    created_at: { name: 'created_at', label: 'Created', type: 'datetime' as const },
    updated_at: { name: 'updated_at', label: 'Updated', type: 'datetime' as const },
  },
};

function makeMemoryDriver() {
  const stores = new Map<string, Map<string, Record<string, unknown>>>();
  const storeFor = (o: string) => { let s = stores.get(o); if (!s) { s = new Map(); stores.set(o, s); } return s; };
  let nextId = 0;
  const matchesWhere = (row: Record<string, unknown>, where: any): boolean => {
    if (!where || typeof where !== 'object') return true;
    for (const [k, v] of Object.entries(where)) {
      if (k === '$and' && Array.isArray(v)) { if (!v.every((w: any) => matchesWhere(row, w))) return false; continue; }
      if (k === '$or' && Array.isArray(v)) { if (!v.some((w: any) => matchesWhere(row, w))) return false; continue; }
      if (k.startsWith('$')) continue;
      const rowVal = row[k];
      if (v && typeof v === 'object' && Array.isArray((v as any).$in)) { if (!(v as any).$in.includes(rowVal === undefined ? null : rowVal)) return false; continue; }
      const expected = (v && typeof v === 'object' && '$eq' in (v as any)) ? (v as any).$eq : v;
      if ((rowVal === undefined ? null : rowVal) !== (expected === undefined ? null : expected)) return false;
    }
    return true;
  };
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {} as any,
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(o: string, ast: any) { const rows = Array.from(storeFor(o).values()).filter((r) => matchesWhere(r, ast?.where)); return typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows; },
    async findOne(o: string, ast: any) { for (const r of storeFor(o).values()) if (matchesWhere(r, ast?.where)) return r; return null; },
    async create(o: string, data: Record<string, unknown>) { nextId += 1; const id = (data.id as string) ?? `r_${nextId}`; const row = { ...data, id }; storeFor(o).set(id, row); return row; },
    async update(o: string, id: string, data: Record<string, unknown>) { const s = storeFor(o); const cur = s.get(id); if (!cur) throw new Error(`not found ${o}/${id}`); const u = { ...cur, ...data, id }; s.set(id, u); return u; },
    async upsert(o: string, data: Record<string, unknown>) { const id = data.id as string | undefined; if (id && storeFor(o).has(id)) return this.update(o, id, data); return this.create(o, data); },
    async delete(o: string, id: string) { return storeFor(o).delete(id); },
    async count(o: string, ast: any) { return (await this.find(o, ast)).length; },
    async bulkCreate(o: string, rows: Record<string, unknown>[]) { return Promise.all(rows.map((r) => this.create(o, r))); },
    async bulkUpdate() { return []; }, async bulkDelete() {},
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
    async commit() {}, async rollback() {},
  };
  return { driver };
}

const Q = 'com.example.expenses';
const P = 'com.example.projects';
const O = 'crm_expense';
const VIEW = 'crm_expense.all';
const PAIR = `${Q}.custom`;

/** @param redeclared Fields of Q's own that P's extension declares again, beside the `crm_project` it adds. */
async function boot(redeclared: Record<string, unknown> = {}) {
  const engine = new ObjectQL();
  engine.registerDriver(makeMemoryDriver().driver, true);
  await engine.init();
  engine.registry.registerObject(sysMetadataObject, 'test-package');
  for (const o of [SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) engine.registry.registerObject(o as any, 'test-package');
  engine.registerApp({
    id: Q, name: 'expenses', version: '1.0.0', namespace: 'crm', type: 'app',
    objects: [{ name: O, label: 'Expense', fields: { name: { name: 'name', label: 'Name', type: 'text' }, amount: { name: 'amount', label: 'Amount', type: 'number' }, note: { name: 'note', label: 'Note', type: 'text' } } }],
    views: [{
      object: O,
      listViews: {
        all: { label: 'All expenses', type: 'grid', data: { provider: 'object', object: O }, columns: [{ field: 'name' }, { field: 'amount' }, { field: 'crm_project' }], sort: [{ field: 'crm_project', order: 'asc' }] },
        // A code-registered view that never passed a write door, with a typo'd column: the read still warns on it.
        typo: { label: 'Typo', type: 'grid', data: { provider: 'object', object: O }, columns: [{ field: 'name' }, { field: 'crm_projcet' }] },
      },
    }],
    // A form is its own type on major 19 (ADR-0159 D7): the App ships it under `forms:`.
    forms: [{ name: 'crm_expense.main', object: O, label: 'Main', type: 'simple', sections: [{ label: 'Main', columns: 2, fields: ['name', 'crm_project'] }] }],
  } as any);
  engine.registerApp({
    id: P, name: 'projects', version: '1.0.0', namespace: 'crm', type: 'app', dependencies: { [Q]: '^1.0.0' },
    objectExtensions: [{ extend: O, fields: { crm_project: { name: 'crm_project', label: 'Project', type: 'text' }, ...redeclared } }],
  } as any);
  const protocol = new ObjectStackProtocolImplementation(engine, () => new Map());
  await (protocol as any).installPackage({ manifest: { id: PAIR, name: 'expenses-custom', version: '0.1.0', type: 'app', namespace: 'crm_custom', dependencies: { [Q]: '^1' } } });
  return { engine, registry: engine.registry as any, protocol: protocol as any };
}

const savedWritable = process.env.OS_METADATA_WRITABLE;
beforeEach(() => { delete process.env.OS_METADATA_WRITABLE; ObjectStackProtocolImplementation.resetEnvWritableCache(); resetEnvWritableMetadataTypes(); });
afterEach(() => {
  if (savedWritable === undefined) delete process.env.OS_METADATA_WRITABLE; else process.env.OS_METADATA_WRITABLE = savedWritable;
  ObjectStackProtocolImplementation.resetEnvWritableCache(); resetEnvWritableMetadataTypes();
});

/** The served view as the console's read-merge-write holds it, ready to PUT into Q's pair. */
async function servedViewBody(protocol: any, edit: (config: any) => any = (c) => c) {
  const item = (await protocol.getMetaItem({ type: 'view', name: VIEW })).item;
  const { _packageId, _provenance, ...body } = item;
  return { ...body, config: edit(body.config), overrides: { package: Q, basedOn: '1.0.0' } };
}

async function outcome(fn: () => Promise<unknown>) {
  try {
    await fn();
    return { ok: true as const };
  } catch (e: any) {
    const issues = e?.issues ?? e?.details?.issues ?? e?.errors;
    return {
      ok: false as const,
      code: e?.code,
      status: e?.status,
      rules: Array.isArray(issues) ? issues.map((i: any) => i?.rule ?? i?.code) : [],
      paths: Array.isArray(issues) ? issues.map((i: any) => i?.path) : [],
      message: String(e?.message ?? ''),
    };
  }
}

describe('[#34901] a view over a field a disabled package contributes', () => {
  it('the served object read names the withheld field and its package; the execution face does not; re-enable clears it', async () => {
    const { registry, protocol } = await boot();
    const on = (await protocol.getMetaItem({ type: 'object', name: O })).item;
    expect('_withheldFields' in on, 'nothing disabled ⇒ no marker').toBe(false);

    registry.disablePackage(P);
    const off = (await protocol.getMetaItem({ type: 'object', name: O })).item;
    expect(off._withheldFields).toEqual({ crm_project: { packageId: P } });
    expect(Object.keys(off.fields)).not.toContain('crm_project');
    const listed = ((await protocol.getMetaItems({ type: 'object' })).items as any[]).find((o) => o?.name === O);
    expect(listed?._withheldFields, 'the list read carries it too').toEqual({ crm_project: { packageId: P } });
    const execution = (await protocol.getMetaItemForExecution({ type: 'object', name: O }))?.item;
    expect(execution, 'precondition: the execution face answers').toBeTruthy();
    expect('_withheldFields' in execution, 'the execution face is not decorated').toBe(false);

    registry.enablePackage(P);
    const back = (await protocol.getMetaItem({ type: 'object', name: O })).item;
    expect('_withheldFields' in back).toBe(false);
    expect(Object.keys(back.fields)).toContain('crm_project');
  });

  it('the view saves into the pair while P is off, keeping the withheld column and sort, served as saved once P is back', async () => {
    const { registry, protocol } = await boot();
    registry.disablePackage(P);
    const body = await servedViewBody(protocol, (c) => ({ ...c, columns: c.columns.map((col: any) => (col.field === 'name' ? { ...col, width: 240 } : col)) }));
    const saved = await outcome(() => protocol.saveMetaItem({ type: 'view', name: VIEW, item: body, packageId: PAIR }));
    expect(saved).toEqual({ ok: true });

    registry.enablePackage(P);
    const served = (await protocol.getMetaItem({ type: 'view', name: VIEW })).item;
    expect(served.config.columns.map((c: any) => c.field)).toEqual(['name', 'amount', 'crm_project']);
    expect(served.config.columns[0].width).toBe(240);
    expect(served.config.sort).toEqual([{ field: 'crm_project', order: 'asc' }]);
  });

  it('a typo\'d column is still refused while P is off', async () => {
    const { registry, protocol } = await boot();
    registry.disablePackage(P);
    const body = await servedViewBody(protocol, (c) => ({ ...c, columns: [...c.columns, { field: 'crm_projcet' }] }));
    const saved = await outcome(() => protocol.saveMetaItem({ type: 'view', name: VIEW, item: body, packageId: PAIR }));
    expect(saved).toMatchObject({ ok: false, status: 422 });
    // One issue, on the typo's own position: the withheld column beside it is not refused.
    expect((saved as any).rules).toEqual(['list-view-field-unknown']);
    expect((saved as any).message).toContain('config.columns[3].field');
  });

  // [#44030] A page's sort, columns and filters read the field as a view's do.
  it.each<[string, (field: string) => Record<string, unknown>, string]>([
    ['a sort', (field) => ({ interfaceConfig: { source: O, sort: [{ field, order: 'asc' }] } }), 'pages[0].interfaceConfig.sort[0]'],
    ['a column', (field) => ({ interfaceConfig: { source: O, columns: ['name', field] } }), 'pages[0].interfaceConfig.columns[1]'],
    ['a filter', (field) => ({ interfaceConfig: { source: O, filterBy: [{ field, operator: 'equals', value: 'x' }] } }), 'pages[0].interfaceConfig.filterBy[0].field'],
    ['a grid column', (field) => ({ regions: [{ name: 'main', components: [{ type: 'object-grid', properties: { objectName: O, columns: ['name', field] } }] }] }),
      'pages[0].regions[0].components[0].properties.columns[1]'],
  ])('a page naming the withheld field in %s is renamed while P is off; a misspelt name is refused and a served field saves', async (_slot, body, path) => {
    const { registry, protocol } = await boot();
    const save = (field: string, label = 'Expenses') => saveInPair(protocol, 'page', { name: 'crm_custom_expenses', label, type: 'list', object: O, ...body(field) } as { name: string });
    expect(await save('crm_project'), 'precondition: with P on the page saves').toEqual({ ok: true });

    registry.disablePackage(P);
    expect(await save('crm_project', 'Renamed'), 'P off').toEqual({ ok: true });
    expect((await protocol.getMetaItem({ type: 'page', name: 'crm_custom_expenses' })).item.label).toBe('Renamed');
    expect(await save('crm_projcet'), 'P off, typo').toMatchObject({ ok: false, code: 'INVALID_METADATA', status: 422, rules: ['page-field-unknown'], paths: [path] });
    expect(await save('name'), 'control: a served field saves').toEqual({ ok: true });
  });

  // [#34901 L2 N5] Every view rule that reads the object's fields is judged
  // against the same fold, not only the column and the sort. Each position is
  // pinned with its control: the same position spelling a typo is refused,
  // which proves the rule judges that position at all.
  const POSITIONS: Array<[string, (field: string) => (config: any) => any, string]> = [
    ['a filter', (field) => (c) => ({ ...c, filter: [{ field, operator: 'equals', value: 'x' }] }), 'config.filter[0].field'],
    ['a grouping level', (field) => (c) => ({ ...c, grouping: { fields: [{ field }] } }), 'config.grouping.fields[0].field'],
    ['a searchable field', (field) => (c) => ({ ...c, searchableFields: ['name', field] }), 'config.searchableFields[1]'],
  ];
  for (const [label, edit, path] of POSITIONS) {
    it(`${label} naming the withheld field saves while P is off; a typo there is refused`, async () => {
      const { registry, protocol } = await boot();
      registry.disablePackage(P);
      const saved = await outcome(async () => protocol.saveMetaItem({ type: 'view', name: VIEW, item: await servedViewBody(protocol, edit('crm_project')), packageId: PAIR }));
      expect(saved).toEqual({ ok: true });
      const typo = await outcome(async () => protocol.saveMetaItem({ type: 'view', name: VIEW, item: await servedViewBody(protocol, edit('crm_projcet')), packageId: PAIR }));
      expect(typo).toMatchObject({ ok: false, status: 422 });
      expect((typo as any).message).toContain(path);
    });
  }

  // A form section's unknown field is an ADVISORY at the door (`form-field-unknown`
  // never refuses: the field just does not render), carried on the save's 2xx.
  it('a form section naming the withheld field saves while P is off with no advisory on it; a typo is advised', async () => {
    const { registry, protocol } = await boot();
    registry.disablePackage(P);
    const form = async (field: string) => {
      const { _packageId, _provenance, _diagnostics, ...body } = (await protocol.getMetaItem({ type: 'form', name: FORM })).item;
      return { ...body, sections: [{ label: 'Main', columns: 2, fields: ['name', field] }], overrides: { package: Q, basedOn: '1.0.0' } };
    };
    const advised = (result: any) => ((result?.advisories ?? []) as any[]).map((a) => `${a.rule}@${a.path}`);
    const saved = await protocol.saveMetaItem({ type: 'form', name: FORM, item: await form('crm_project'), packageId: PAIR });
    expect(saved.success).toBe(true);
    expect(advised(saved).filter((a) => a.startsWith('form-field-unknown'))).toEqual([]);
    const typo = await protocol.saveMetaItem({ type: 'form', name: FORM, item: await form('crm_projcet'), packageId: PAIR });
    expect(advised(typo).filter((a) => a.startsWith('form-field-unknown')), 'control: the position is judged').toHaveLength(1);
  });
});

/** Every warning a served view's `_diagnostics` carries, as `path: message`. */
function warningsOf(item: any): string[] {
  return ((item?._diagnostics?.warnings ?? []) as any[]).map((w) => `${w.path}: ${w.message}`);
}

const FORM = 'crm_expense.main';

describe('[#34901 L2 S1] a served view judges the withheld field as the save door does', () => {
  it('a view the door accepts reads back with no field warning on the withheld name; a typo still warns', async () => {
    const { registry, protocol } = await boot();
    registry.disablePackage(P);
    const body = await servedViewBody(protocol, (c) => ({
      ...c,
      filter: [{ field: 'crm_project', operator: 'equals', value: 'x' }],
      grouping: { fields: [{ field: 'crm_project' }] },
      searchableFields: ['name', 'crm_project'],
    }));
    expect(await outcome(() => protocol.saveMetaItem({ type: 'view', name: VIEW, item: body, packageId: PAIR }))).toEqual({ ok: true });

    const served = (await protocol.getMetaItem({ type: 'view', name: VIEW })).item;
    expect(served.config.columns.map((c: any) => c.field), 'precondition: the saved view still names it').toContain('crm_project');
    expect(warningsOf(served).filter((w) => w.includes('crm_project'))).toEqual([]);
    expect(warningsOf(served).filter((w) => w.includes('list-view-field-unknown') || w.includes('is not a field'))).toEqual([]);

    const layered = await protocol.getMetaItemLayered({ type: 'view', name: VIEW });
    expect(warningsOf({ _diagnostics: layered._diagnostics }).filter((w) => w.includes('crm_project')), 'the layered read too').toEqual([]);

    const typo = (await protocol.getMetaItem({ type: 'view', name: 'crm_expense.typo' })).item;
    expect(warningsOf(typo).filter((w) => w.includes('crm_projcet')), 'control: a typo still warns').toHaveLength(1);
  });

  it('a form section naming the withheld field reads back with no form-field-unknown; with P on there was none either', async () => {
    const { registry, protocol } = await boot();
    const on = (await protocol.getMetaItem({ type: 'form', name: FORM })).item;
    expect(on.sections[0].fields, 'precondition: the form names it').toContain('crm_project');
    expect(warningsOf(on).filter((w) => w.includes('crm_project'))).toEqual([]);

    registry.disablePackage(P);
    const off = (await protocol.getMetaItem({ type: 'form', name: FORM })).item;
    expect(warningsOf(off).filter((w) => w.includes('crm_project'))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The three analytics readers: a dataset, a report and a dashboard
// ---------------------------------------------------------------------------

const DATASET = 'crm_custom_expense_by_project';

const datasetBody = (label: string, field = 'crm_project') => ({
  name: DATASET, label, object: O,
  dimensions: [{ name: 'project', field, synonyms: ['project'] }],
  measures: [{ name: 'expense_count', aggregate: 'count', synonyms: ['number of expenses'] }],
});
const reportBody = (label: string, field = 'crm_project') => ({
  name: 'crm_custom_expense_report', label, type: 'summary', dataset: DATASET,
  values: ['expense_count'], rows: ['project'], runtimeFilter: { [field]: 'apollo' },
});
const dashboardBody = (label: string, field = 'crm_project') => ({
  name: 'crm_custom_expense_board', label,
  widgets: [{ id: 'kpi', type: 'metric', title: 'Apollo expenses', dataset: DATASET, values: ['expense_count'], filter: { [field]: 'apollo' } }],
});

/** Each analytics reader, its body naming the field, and the rule that refuses its typo. */
const ANALYTICS_READERS: Array<[string, (label: string, field?: string) => { name: string }, string]> = [
  ['dataset', datasetBody, 'dataset-field-unknown'],
  ['report', reportBody, 'report-filter-field-unknown'],
  ['dashboard', dashboardBody, 'widget-filter-field-unknown'],
];

const saveInPair = (protocol: any, type: string, item: { name: string; label?: string }) =>
  outcome(() => protocol.saveMetaItem({ type, name: item.name, item, packageId: PAIR }));

describe('[#42179] a dataset, a report and a dashboard over a field a disabled package contributes', () => {
  for (const [type, body, rule] of ANALYTICS_READERS) {
    it(`a ${type} saved while P was on is renamed while P is off, and its typo is refused by ${rule}; with P on both answers are the same`, async () => {
      const { registry, protocol } = await boot();
      expect(await saveInPair(protocol, 'dataset', datasetBody('By project')), 'precondition: the dataset the readers bind').toEqual({ ok: true });
      const refused = { ok: false, code: 'INVALID_METADATA', status: 422, rules: [rule] };

      expect(await saveInPair(protocol, type, body('First name')), 'P on').toEqual({ ok: true });
      expect(await saveInPair(protocol, type, body('First name', 'crm_projcet')), 'P on, typo').toMatchObject(refused);

      registry.disablePackage(P);
      expect(await saveInPair(protocol, type, body('Renamed')), 'P off').toEqual({ ok: true });
      expect((await protocol.getMetaItem({ type, name: body('').name })).item.label).toBe('Renamed');
      expect(await saveInPair(protocol, type, body('Renamed', 'crm_projcet')), 'P off, typo').toMatchObject(refused);
    });
  }
});

describe('[#42179] a field a disabled package redeclares: the owner\'s definition first, then the package\'s', () => {
  /** P adds `crm_project` AND redeclares Q's own `amount` (a number) as text. */
  const REDECLARED = { amount: { name: 'amount', label: 'Amount', type: 'text' } };
  const sumOf = (field: string) => ({
    name: 'crm_custom_expense_totals', label: 'Totals', object: O,
    dimensions: [{ name: 'project', field: 'crm_project', synonyms: ['project'] }],
    measures: [{ name: 'total', aggregate: 'sum', field, synonyms: ['total'] }],
  });

  it('a sum over the owner\'s number saves while P is off, as the served object and the query read it', async () => {
    const { registry, protocol } = await boot(REDECLARED);
    registry.disablePackage(P);
    const served = (await protocol.getMetaItem({ type: 'object', name: O })).item;
    expect(served.fields.amount.type, 'precondition: the served object carries the owner\'s definition').toBe('number');
    expect(served._withheldFields, 'precondition: the redeclared name is not withheld').toEqual({ crm_project: { packageId: P } });

    expect(await saveInPair(protocol, 'dataset', sumOf('amount'))).toEqual({ ok: true });
    expect(await saveInPair(protocol, 'dataset', sumOf('name')), 'control: a sum over the owner\'s text is refused')
      .toMatchObject({ ok: false, code: 'INVALID_METADATA', status: 422, rules: ['measure-aggregate-field-type-refused'] });
    expect(await saveInPair(protocol, 'dataset', sumOf('crm_project')), 'control: the withheld field is judged by its own type')
      .toMatchObject({ ok: false, code: 'INVALID_METADATA', status: 422, rules: ['measure-aggregate-field-type-refused'] });
  });

  /** P adds `crm_project` AND redeclares Q's own `name` (a text) as a number. */
  const REDECLARED_NAME = { name: { name: 'name', label: 'Name', type: 'number' } };
  const refusedSum = { ok: false, code: 'INVALID_METADATA', status: 422, rules: ['measure-aggregate-field-type-refused'] };

  it('the other direction: a sum over the owner\'s text that P redeclares as a number, saved while P was on, is renamed while P is off', async () => {
    const { registry, protocol } = await boot(REDECLARED_NAME);
    expect(await saveInPair(protocol, 'dataset', sumOf('name')), 'precondition: with P on it is a number and saves').toEqual({ ok: true });
    registry.disablePackage(P);
    const served = (await protocol.getMetaItem({ type: 'object', name: O })).item;
    expect(served.fields.name.type, 'precondition: the served object carries the owner\'s text').toBe('text');

    expect(await saveInPair(protocol, 'dataset', { ...sumOf('name'), label: 'Renamed' })).toEqual({ ok: true });
    expect((await protocol.getMetaItem({ type: 'dataset', name: 'crm_custom_expense_totals' })).item.label).toBe('Renamed');
    expect(await saveInPair(protocol, 'dataset', sumOf('crm_project')), 'control: wrong by both definitions').toMatchObject(refusedSum);
  });

  it('a body wrong by both definitions is refused with the first refusal, the one about the fields as served', async () => {
    const { registry, protocol } = await boot({ ...REDECLARED, ...REDECLARED_NAME });
    const mixed = {
      ...sumOf('name'),
      measures: [
        { name: 'name_total', aggregate: 'sum', field: 'name', synonyms: ['name total'] },
        { name: 'amount_total', aggregate: 'sum', field: 'amount', synonyms: ['amount total'] },
      ],
    };
    const at = (measure: number) => ({ ...refusedSum, paths: [`datasets.crm_custom_expense_totals.measures[${measure}].aggregate`] });
    expect(await saveInPair(protocol, 'dataset', mixed), 'P on: `amount` is P\'s text').toMatchObject(at(1));
    registry.disablePackage(P);
    expect(await saveInPair(protocol, 'dataset', mixed), 'P off: `name` is the owner\'s text').toMatchObject(at(0));
    expect(await saveInPair(protocol, 'dataset', sumOf('name')), 'control: each half alone saves').toEqual({ ok: true });
    expect(await saveInPair(protocol, 'dataset', sumOf('amount')), 'control: each half alone saves').toEqual({ ok: true });
  });

  it('a body the served definitions accept is judged once', async () => {
    const { registry, protocol } = await boot(REDECLARED);
    registry.disablePackage(P);
    const fold = vi.spyOn(registry, 'foldObjectExtendersOnto');
    const storageFolds = () => fold.mock.calls.filter(([name, , options]: any[]) => name === O && options?.includeDisabledExtensions === true).length;
    expect(await saveInPair(protocol, 'dataset', sumOf('amount'))).toEqual({ ok: true });
    expect(storageFolds(), 'accepted on the first reading: the second is never asked').toBe(1);
    expect(await saveInPair(protocol, 'dataset', sumOf('crm_project')), 'refused').toMatchObject(refusedSum);
    expect(storageFolds(), 'refused on the first reading: the second is asked').toBe(3);
  });

  it('a warning is the one of the reading that accepted the body', async () => {
    /** A board of lanes by `name`, warned when `name` is not a field with options. */
    const lanesByName = async (protocol: any, summed?: string) => {
      const item = await servedViewBody(protocol, (config) => ({
        ...config, type: 'kanban', kanban: { groupByField: 'name', columns: ['name'], ...(summed ? { summary: { type: 'sum', field: summed } } : {}) },
      }));
      const saved = await protocol.saveMetaItem({ type: 'view', name: VIEW, item, packageId: PAIR });
      return (saved.advisories ?? []).map((advisory: any) => advisory.rule);
    };
    const uncategorical = 'list-view-kanban-group-field-uncategorical';
    const { registry, protocol } = await boot({
      name: { name: 'name', label: 'Name', type: 'select', options: [{ label: 'Travel', value: 'travel' }] },
      note: { name: 'note', label: 'Note', type: 'number' },
    });
    expect(await lanesByName(protocol), 'P on: `name` is P\'s select').not.toContain(uncategorical);
    registry.disablePackage(P);
    expect(await lanesByName(protocol), 'P off, accepted as served: `name` is the owner\'s text').toContain(uncategorical);
    expect(await lanesByName(protocol, 'note'), 'P off, accepted only by P\'s definitions').not.toContain(uncategorical);
  });

  it('with P on, the redeclared definition is the served one and is what the door judges', async () => {
    const { protocol } = await boot(REDECLARED);
    expect((await protocol.getMetaItem({ type: 'object', name: O })).item.fields.amount.type).toBe('text');
    expect(await saveInPair(protocol, 'dataset', sumOf('amount')))
      .toMatchObject({ ok: false, code: 'INVALID_METADATA', status: 422, rules: ['measure-aggregate-field-type-refused'] });
  });
});
