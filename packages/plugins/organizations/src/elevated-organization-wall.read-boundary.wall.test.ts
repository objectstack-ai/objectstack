// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An elevated read is held to its caller's organization wall at the read
 * executor boundary, after every before-hook (ADR-0095 D1, ADR-0123 D2).
 *
 * - a caller the wall DENIES (no active organization under `isolated`) reads
 *   nothing through an elevated read, on a tenant object and on a federated
 *   one, whatever the read's before-hooks hand back;
 * - a caller with an active organization reads that organization's rows and
 *   no other's, through an elevated read and through its plain read, on a
 *   tenant object and on a federated one, whatever the read's before-hooks
 *   hand back — the query, or tenant keys on its options.
 *
 * The engine-level pins of the same rule (`findOne`, a planned read) are
 * `packages/objectql/src/engine-driver-options.test.ts`.
 *
 * ## What is real
 *
 * `bootStack` (`@objectstack/verify`): an `ObjectKernel` over in-process
 * SQLite, the real `AuthPlugin`, `SecurityPlugin`, `AppPlugin` (actions, a
 * sandboxed `beforeFind` hook bound from the bundle, and a federated object
 * served by a driver the bundle registers) and THIS package's
 * `OrganizationsPlugin`, under `OS_TENANCY_POSTURE=isolated`, as
 * `elevated-organization-wall.wall.test.ts` boots it. Every action is invoked
 * through `POST /api/v1/actions/...`.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { OrganizationsPlugin } from './organizations-plugin.js';

const WALLED_BOOT_ENV = [
  ['OS_TENANCY_POSTURE', 'isolated'],
  ['OS_AUTH_MEMBERSHIP_POLICY', 'invite-only'],
] as const;

const TASK = 'erb_task';
const BAG = 'erb_bag_task';
const BAG_CFG = 'erb_bag_cfg';
const REMOTE_DS = 'erb_remote_ds';
const REMOTE = 'erb_remote';
const ASKED = 'no-such-row';

/**
 * A `beforeFind` body that hands back a fresh query and the option bag stored
 * on the one `BAG_CFG` row.
 */
const BAG_BEFORE_FIND = [
  `const rows = await ctx.api.object('${BAG_CFG}').find({ where: {} });`,
  "const options = rows.length > 0 ? JSON.parse(rows[0].options) : {};",
  `return { ast: { object: '${BAG}', where: {} }, options };`,
].join('\n');

/** A `beforeFind` body that hands back a fresh query. */
const beforeFind = (object: string) => `return { ast: { object: '${object}', where: {} } };`;

const BODY_READ = `const rows = await ctx.api.object('${TASK}').find({ where: { name: '${ASKED}' } }); return { seen: rows.map((r) => r.name).sort() };`;
const bodyFindOne = (object: string) =>
  `const row = await ctx.api.object('${object}').findOne({ where: { name: '${ASKED}' } }); return { one: row ? row.name : null };`;

type Row = Record<string, unknown>;
const remoteRows: Row[] = [];

function matches(row: Row, where: unknown): boolean {
  if (where === undefined || where === null) return true;
  if (typeof where !== 'object' || Array.isArray(where)) throw new Error(`erb remote: a non-object where: ${JSON.stringify(where)}`);
  for (const [key, cond] of Object.entries(where as Record<string, unknown>)) {
    if (key === '$and') {
      if (!(cond as unknown[]).every((w) => matches(row, w))) return false;
      continue;
    }
    if (key.startsWith('$')) throw new Error(`erb remote: unsupported combinator ${key}`);
    if (cond !== null && typeof cond === 'object' && !Array.isArray(cond)) {
      for (const [op, value] of Object.entries(cond as Record<string, unknown>)) {
        if (op === '$eq') { if (row[key] !== value) return false; continue; }
        if (op === '$ne') { if (row[key] === value) return false; continue; }
        if (op === '$in') { if (!(value as unknown[]).includes(row[key])) return false; continue; }
        throw new Error(`erb remote: unsupported operator ${op} on ${key}`);
      }
      continue;
    }
    if (row[key] !== cond) return false;
  }
  return true;
}

/** The remote's rows, the second organization's first. */
const ordered = (): Row[] => [...remoteRows].sort((a, b) => String(b.name).localeCompare(String(a.name)));

const project = (row: Row, fields: unknown): Row => {
  if (!Array.isArray(fields)) return { ...row };
  const out: Row = { id: row.id };
  for (const f of fields) if (typeof f === 'string') out[f] = row[f];
  return out;
};

const remoteDriver = {
  name: REMOTE_DS,
  version: '0.0.1',
  supports: { transactionsUnsupported: true },
  async connect() {},
  async disconnect() {},
  async checkHealth() { return true; },
  async find(_object: string, query: any = {}) {
    const rows = ordered().filter((r) => matches(r, query.where));
    const page = typeof query?.limit === 'number' ? rows.slice(0, query.limit) : rows;
    return page.map((r) => project(r, query.fields));
  },
  async findOne(_object: string, query: any = {}) {
    const hit = ordered().find((r) => matches(r, query.where));
    return hit ? project(hit, query.fields) : null;
  },
  async count(_object: string, query: any = {}) {
    return remoteRows.filter((r) => matches(r, query.where)).length;
  },
  async syncSchema() {},
};

const APP = {
  manifest: { id: 'com.example.erb', namespace: 'erb', version: '0.0.1', type: 'app', name: 'Elevated Read Boundary Fixture' },
  requires: ['automation', 'triggers'],
  datasources: [
    {
      name: REMOTE_DS,
      label: 'Remote system',
      driver: REMOTE_DS,
      schemaMode: 'external',
      config: {},
      external: { allowWrites: false, validation: { onMismatch: 'fail', checkOnBoot: false } },
    },
  ],
  plugins: [
    {
      name: 'com.example.erb.remote-driver',
      version: '1.0.0',
      init: async (ctx: any) => {
        ctx.registerService(`driver.${REMOTE_DS}`, remoteDriver);
      },
    },
  ],
  objects: [
    {
      name: BAG_CFG,
      label: 'Bag options',
      tenancy: { enabled: false },
      sharingModel: 'public_read_write',
      fields: { options: { type: 'text', label: 'Options' } },
    },
    {
      name: BAG,
      label: 'Bag task',
      sharingModel: 'public_read_write',
      fields: { name: { type: 'text', label: 'Name' } },
    },
    {
      name: REMOTE,
      label: 'Remote',
      datasource: REMOTE_DS,
      external: { remoteName: REMOTE },
      sharingModel: 'public_read_write',
      fields: {
        name: { type: 'text', label: 'Name' },
        organization_id: { type: 'text', label: 'Organization' },
      },
    },
    {
      name: TASK,
      label: 'Task',
      sharingModel: 'public_read_write',
      fields: { name: { type: 'text', label: 'Name' } },
    },
  ],
  actions: [
    { name: 'erb_find', label: 'Find', objectName: TASK, type: 'script', target: 'erbFind' },
    { name: 'erb_body_find_one', label: 'Body find one', objectName: TASK, type: 'script', body: { language: 'js', source: bodyFindOne(TASK), capabilities: ['api.read'] } },
    { name: 'erb_remote_find', label: 'Remote find', objectName: TASK, type: 'script', target: 'erbRemoteFind' },
    { name: 'erb_remote_body_find_one', label: 'Remote body find one', objectName: TASK, type: 'script', body: { language: 'js', source: bodyFindOne(REMOTE), capabilities: ['api.read'] } },
    {
      name: 'erb_body_read',
      label: 'Body read',
      objectName: TASK,
      type: 'script',
      body: { language: 'js', source: BODY_READ, capabilities: ['api.read'] },
    },
  ],
  hooks: [
    { name: 'erb_bag_before_find', label: 'Bag before find', object: BAG, events: ['beforeFind'], body: { language: 'js', source: BAG_BEFORE_FIND, capabilities: ['api.read'] }, onError: 'abort' },
    { name: 'erb_task_before_find', label: 'Task before find', object: TASK, events: ['beforeFind'], body: { language: 'js', source: beforeFind(TASK), capabilities: [] }, onError: 'abort' },
    { name: 'erb_remote_before_find', label: 'Remote before find', object: REMOTE, events: ['beforeFind'], body: { language: 'js', source: beforeFind(REMOTE), capabilities: [] }, onError: 'abort' },
  ],
};

const SYS = { context: { isSystem: true } } as const;
const names = (rows: any[]) => (rows ?? []).map((r: any) => r.name).sort();

describe('an elevated read is held to its caller’s organization wall after every before-hook', () => {
  const restoreEnv: Array<[string, string | undefined]> = [];
  let stack: VerifyStack;
  let ql: any;
  let alice: string;
  let orgA: string;
  let orgB: string;

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await stack.apiAs(alice, method, path, body);
    return { status: res.status, body: (await res.json().catch(() => undefined)) as any };
  };
  const run = (action: string) => call('POST', `/actions/${TASK}/${action}`, { params: {} });
  const activate = async (organizationId: string | null) => {
    expect((await call('POST', '/auth/organization/set-active', { organizationId })).status).toBe(200);
  };

  beforeAll(async () => {
    for (const [name, value] of WALLED_BOOT_ENV) {
      restoreEnv.push([name, process.env[name]]);
      process.env[name] = value;
    }
    stack = await bootStack(APP as never, { extraPlugins: [new OrganizationsPlugin()], automation: true });
    ql = await stack.kernel.getServiceAsync('objectql');
    ql.registerAction(TASK, 'erbFind', async (ctx: any) => ({ seen: names(await ctx.engine.find(TASK, { where: { name: ASKED } })) }));
    ql.registerAction(TASK, 'erbRemoteFind', async (ctx: any) => ({ seen: names(await ctx.engine.find(REMOTE, { where: { name: ASKED } })) }));

    alice = await stack.signUp('erb-alice@verify.test');
    const bob = await stack.signUp('erb-bob@verify.test');
    const a = await stack.apiAs(alice, 'POST', '/auth/organization/create', { name: 'Org A', slug: 'erb-org-a' });
    const b = await stack.apiAs(bob, 'POST', '/auth/organization/create', { name: 'Org B', slug: 'erb-org-b' });
    expect([a.status, b.status]).toEqual([200, 200]);
    orgA = ((await a.json()) as { id: string }).id;
    orgB = ((await b.json()) as { id: string }).id;
    remoteRows.push({ id: 'rem_b1', name: 'RB1', organization_id: orgB }, { id: 'rem_a1', name: 'RA1', organization_id: orgA });
    await ql.insert(TASK, { name: 'B1' }, { context: { isSystem: true, tenantId: orgB } });
    await ql.insert(TASK, { name: 'A1' }, { context: { isSystem: true, tenantId: orgA } });
    await ql.insert(BAG, { name: 'B1' }, { context: { isSystem: true, tenantId: orgB } });
    await ql.insert(BAG, { name: 'A1' }, { context: { isSystem: true, tenantId: orgA } });
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
    for (const [name, value] of restoreEnv.reverse()) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it('PREMISE: both organizations’ rows are stored, and a system read reaches them', async () => {
    expect(((await ql.find(TASK, { where: {} }, SYS)) as any[]).map((r) => r.name).sort()).toEqual(['A1', 'B1']);
  });

  describe('a caller the wall denies', () => {
    beforeAll(async () => {
      await activate(null);
    });

    it('PREMISE: the session carries no active organization', async () => {
      const session = await call('GET', '/auth/get-session');
      expect(session.body?.session?.activeOrganizationId ?? null).toBeNull();
    });

    for (const [action, answer] of [
      ['erb_find', { seen: [] }],
      ['erb_body_read', { seen: [] }],
      ['erb_body_find_one', { one: null }],
    ] as const) {
      it(`an elevated read (${action}) answers nothing, whatever a before-hook hands back`, async () => {
        const r = await run(action);
        expect(r.status, JSON.stringify(r.body)).toBe(200);
        expect(r.body.data).toEqual(answer);
      });
    }

    for (const [action, answer] of [
      ['erb_remote_find', { seen: [] }],
      ['erb_remote_body_find_one', { one: null }],
    ] as const) {
      it(`an elevated read of a federated object (${action}) answers nothing, whatever a before-hook hands back`, async () => {
        const r = await run(action);
        expect(r.status, JSON.stringify(r.body)).toBe(200);
        expect(r.body.data).toEqual(answer);
      });
    }
  });

  describe('a caller with an active organization', () => {
    beforeAll(async () => {
      await activate(orgA);
    });

    it('an elevated read reads that organization’s rows and no other’s', async () => {
      for (const [action, answer] of [
        ['erb_find', { seen: ['A1'] }],
        ['erb_body_read', { seen: ['A1'] }],
        ['erb_body_find_one', { one: 'A1' }],
      ] as const) {
        const r = await run(action);
        expect(r.status, JSON.stringify(r.body)).toBe(200);
        expect(r.body.data, action).toEqual(answer);
      }
    });

    it('an elevated read of a federated object reads that organization’s rows and no other’s, whatever a before-hook hands back', async () => {
      for (const [action, answer] of [
        ['erb_remote_find', { seen: ['RA1'] }],
        ['erb_remote_body_find_one', { one: 'RA1' }],
      ] as const) {
        const r = await run(action);
        expect(r.status, JSON.stringify(r.body)).toBe(200);
        expect(r.body.data, action).toEqual(answer);
      }
    });

    it('a plain read of a federated object reads that organization’s rows and no other’s, whatever a before-hook hands back', async () => {
      const r = await call('GET', `/data/${REMOTE}?limit=50`);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(names(r.body.records)).toEqual(['RA1']);
    });

    it('a plain read reads only the caller’s organization, whatever tenant keys a before-hook leaves on its options', async () => {
      const cfg = (await ql.insert(BAG_CFG, { options: '{}' }, SYS)) as { id: string };
      for (const [options, answer] of [
        [{ tenantId: orgB }, []],
        [{ tenantIds: [orgA, orgB] }, ['A1']],
        [{ tenantId: '' }, ['A1']],
      ] as const) {
        await ql.update(BAG_CFG, { id: cfg.id, options: JSON.stringify(options) }, SYS);
        const r = await call('GET', `/data/${BAG}?limit=50`);
        expect(r.status, JSON.stringify(r.body)).toBe(200);
        expect(names(r.body.records), JSON.stringify(options)).toEqual(answer);
      }
    });
  });
});
