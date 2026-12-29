// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46524] A reference check reads the referenced row once where the caller's
 * own read door has already shown it in the caller's organization, and twice
 * everywhere else.
 *
 * The door answers "may this caller read it"; the elevated, tenant-scoped look
 * behind it answers "does it exist inside the caller's organization". A row the
 * door returned with the caller's own organization in its tenant column answers
 * both. The second look stays for every row that does not show it plainly:
 * another organization's, one with no organization, one whose tenant column the
 * door withholds or masks, an object outside tenancy, a posture that reaches
 * over several organizations, and a write that names no organization.
 *
 * The door in this rig is deliberately WIDER than the tenant scope (it reads
 * the store unscoped, as an engine with no wall of its own would), so a row of
 * another organization passes it and only the second look can refuse it.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { isAskedByAWrite } from '@objectstack/core';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { ObjectQL } from './engine.js';

const PACKAGE_ID = 'com.example.reference-check-rounds';
const OWN = 'org_own';
const OTHER = 'org_other';
const CALLER = { userId: 'u_1', tenantId: OWN } as ExecutionContext;
const PARTY = 'rcr_party';
const COUNTRY = 'rcr_country';
const REMOTE = 'rcr_remote';
const BODY = 'sys_metadata';
const TASK = 'rcr_task';

const text = (name: string) => ({ name, label: name, type: 'text' as const });
const OBJECTS: any[] = [
  { name: PARTY, label: 'Party', fields: { name: text('name') } },
  { name: COUNTRY, label: 'Country', tenancy: { enabled: false }, fields: { name: text('name') } },
  { name: REMOTE, label: 'Remote', external: { remoteName: 'party' }, fields: { name: text('name'), organization_id: text('organization_id') } },
  { name: BODY, label: 'Metadata', fields: { type: text('type'), metadata: text('metadata') } },
  {
    name: TASK, label: 'Task',
    fields: {
      title: text('title'),
      party: { name: 'party', label: 'Party', type: 'lookup' as const, reference: PARTY },
      country: { name: 'country', label: 'Country', type: 'lookup' as const, reference: COUNTRY },
      remote: { name: 'remote', label: 'Remote', type: 'lookup' as const, reference: REMOTE },
      body: { name: 'body', label: 'Body', type: 'lookup' as const, reference: BODY },
    },
  },
];

type Row = Record<string, any>;

function matches(row: Row, where: any): boolean {
  return Object.entries(where ?? {}).every(([key, cond]) => {
    if (key === '$and') return (cond as any[]).every((w) => matches(row, w));
    if (key === '$or') return (cond as any[]).some((w) => matches(row, w));
    if (key.startsWith('$')) throw new Error(`double does not understand ${key}`);
    if (cond && typeof cond === 'object') {
      if ('$in' in cond) return (cond as any).$in.includes(row[key]);
      if ('$nin' in cond) return !(cond as any).$nin.includes(row[key]);
      throw new Error(`double does not understand ${JSON.stringify(cond)}`);
    }
    return (row[key] ?? null) === (cond ?? null);
  });
}

describe('[#46524] how often a reference check reads the referenced row', () => {
  let engine: ObjectQL;
  let posture: 'single' | 'group' | 'isolated';
  let stores: Map<string, Map<string, Row>>;
  /** The reads of a referenced object, `door` or `elevated`, with what the door was asked for. */
  let reads: string[];
  let projections: unknown[];
  /** Whether each question to the caller's door was asked on the write's behalf. */
  let onTheWritesBehalf: boolean[];
  /** What the caller's door does to a row it serves: field-level security's place. */
  let door: (row: Row) => Row | undefined;

  const store = (object: string) => {
    if (!stores.has(object)) stores.set(object, new Map());
    return stores.get(object)!;
  };

  beforeEach(async () => {
    posture = 'isolated';
    stores = new Map();
    reads = [];
    projections = [];
    onTheWritesBehalf = [];
    door = (row) => row;
    engine = new ObjectQL();
    engine.setTenancyPostureProvider(() => posture);
    const scoped = (row: Row, options: any) => {
      if (!options?.tenantId || row.organization_id == null) return true;
      const several = options.tenantIds as string[] | undefined;
      return several?.length ? several.includes(row.organization_id) : row.organization_id === options.tenantId;
    };
    const driver: any = {
      name: 'memory', version: '0.0.0', supports: {},
      async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
      async find(object: string, ast: any, options: any) {
        // `wide` marks the caller's door: it reads past the tenant scope.
        const rows = [...store(object).values()].filter((row) => (wide || scoped(row, options)) && matches(row, ast?.where));
        return typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows;
      },
      async findOne(object: string, ast: any, options: any) { return (await this.find(object, ast, options))[0] ?? null; },
      async count(object: string, ast: any, options: any) { return (await this.find(object, ast, options)).length; },
      async create(object: string, data: Row) { store(object).set(data.id, { ...data }); return { ...data }; },
      async update(object: string, id: string, data: Row) {
        const next = { ...store(object).get(id), ...data, id };
        store(object).set(id, next);
        return next;
      },
      async delete(object: string, id: string) { return store(object).delete(id); },
      async bulkCreate(object: string, rows: Row[]) { return Promise.all(rows.map((row) => this.create(object, row))); },
      async beginTransaction() { return {}; }, async commit() {}, async rollback() {}, async syncSchema() {},
    };
    let wide = false;
    engine.registerDriver(driver, true);
    await engine.init();
    for (const object of OBJECTS) engine.registry.registerObject(object, PACKAGE_ID);
    engine.registerMiddleware(async (op: any, next: () => Promise<void>) => {
      if (![PARTY, COUNTRY, REMOTE, BODY].includes(op.object) || !['find', 'findOne'].includes(op.operation)) return next();
      const elevated = op.context?.isSystem === true;
      reads.push(elevated ? 'elevated' : 'door');
      if (elevated) return next();
      projections.push(op.ast?.fields);
      onTheWritesBehalf.push(isAskedByAWrite());
      wide = true;
      try { await next(); } finally { wide = false; }
      if (Array.isArray(op.result)) op.result = op.result.map((row: Row) => door({ ...row })).filter(Boolean);
    });
    store(PARTY).set('own', { id: 'own', organization_id: OWN });
    store(PARTY).set('other', { id: 'other', organization_id: OTHER });
    store(PARTY).set('none', { id: 'none', organization_id: null });
    store(COUNTRY).set('fr', { id: 'fr', organization_id: OWN });
    store(BODY).set('meta', { id: 'meta', organization_id: OWN, type: 'view', metadata: '{}' });
    store(REMOTE).set('far', { id: 'far', organization_id: OWN });
  });

  let next = 0;
  const create = (values: Row, context: ExecutionContext = CALLER) =>
    engine.insert(TASK, { id: `t_${++next}`, title: 't', ...values }, { context } as any);
  const refused = { code: 'VALIDATION_FAILED' };

  it('a row the door shows in the caller\'s organization is read once, by insert and by update', async () => {
    const task: any = await create({ party: 'own' });
    expect(reads).toEqual(['door']);
    expect(projections[0]).toEqual(expect.arrayContaining(['id', 'organization_id']));
    store(PARTY).set('own_2', { id: 'own_2', organization_id: OWN });
    reads.length = 0;
    await engine.update(TASK, { party: 'own_2' }, { where: { id: task.id }, context: CALLER } as any);
    expect(reads).toEqual(['door']);
    expect(store(TASK).get(task.id)!.party).toBe('own_2');
  });

  it('the `single` posture reads it once too', async () => {
    posture = 'single';
    await create({ party: 'own' });
    expect(reads).toEqual(['door']);
  });

  it('another organization\'s row is looked at twice and refused', async () => {
    await expect(create({ party: 'other' })).rejects.toMatchObject(refused);
    expect(reads).toEqual(['door', 'elevated']);
  });

  it('a row with no organization is looked at twice', async () => {
    await create({ party: 'none' });
    expect(reads).toEqual(['door', 'elevated']);
  });

  it('a row the door does not serve is refused at once', async () => {
    door = () => undefined;
    await expect(create({ party: 'own' })).rejects.toMatchObject(refused);
    expect(reads).toEqual(['door']);
  });

  it.each([
    ['withholds', (row: Row) => { const { organization_id: _hidden, ...rest } = row; return rest; }],
    ['masks', (row: Row) => ({ ...row, organization_id: '***' })],
    ['empties', (row: Row) => ({ ...row, organization_id: '' })],
  ])('a door that %s the organization leaves the answer to the second look', async (_word, applied) => {
    door = applied;
    await create({ party: 'own' });
    expect(reads).toEqual(['door', 'elevated']);
    reads.length = 0;
    await expect(create({ party: 'other' })).rejects.toMatchObject(refused);
    expect(reads).toEqual(['door', 'elevated']);
  });

  it('the `group` posture keeps the second look, whose scope is the membership set', async () => {
    posture = 'group';
    await create({ party: 'own' });
    expect(reads).toEqual(['door', 'elevated']);
  });

  it('an object outside tenancy and a federated one keep it, whatever their rows carry', async () => {
    await create({ country: 'fr' });
    expect(reads).toEqual(['door', 'elevated']);
    reads.length = 0;
    await create({ remote: 'far' });
    expect(reads).toEqual(['door', 'elevated']);
  });

  it('a table of stored metadata bodies keeps it, and is asked for `id` alone', async () => {
    await create({ body: 'meta' });
    expect(reads).toEqual(['door', 'elevated']);
    expect(projections).toEqual([['id']]);
  });

  it('a write that names no organization keeps it', async () => {
    posture = 'single';
    await create({ party: 'own' }, { userId: 'u_1' } as ExecutionContext);
    expect(reads).toEqual(['door', 'elevated']);
  });

  it('a system write asks no door', async () => {
    await create({ party: 'other' }, { isSystem: true, tenantId: OWN } as ExecutionContext);
    expect(reads).toEqual([]);
  });

  it('a row that left the organization between two writes is judged by a fresh read', async () => {
    await create({ party: 'own' });
    store(PARTY).set('own', { id: 'own', organization_id: OTHER });
    await expect(create({ party: 'own' })).rejects.toMatchObject(refused);
    store(PARTY).delete('own');
    await expect(create({ party: 'own' })).rejects.toMatchObject(refused);
  });

  it('the caller\'s door is asked on the write\'s behalf, with one read and with two', async () => {
    await create({ party: 'own' });
    await create({ country: 'fr' });
    expect(reads).toEqual(['door', 'door', 'elevated']);
    expect(onTheWritesBehalf).toEqual([true, true]);
  });
});
