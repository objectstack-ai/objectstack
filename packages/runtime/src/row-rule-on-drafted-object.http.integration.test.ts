// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46713] A row rule on an object that is itself a draft is judged on that
 * draft: at the MCP and REST draft doors, at "Publish all", and as the first
 * read after the publish answers it.
 *
 * The verdict is the engine's own filter admission (`IObjectQLEngine.judgeFilter`).
 * It used to read the live registry alone, so a rule reading a formula of an
 * object drafted beside it was called publishable and answered `INVALID_FILTER`
 * on the first read, and a rule reading a stored field a live object only gains
 * in the same publish was refused although it runs.
 *
 * Real: the HTTP server, the `/meta`, `/packages` and `/data` doors, the MCP
 * authoring registry over the same protocol, ObjectQL, the security plugin that
 * composes the row rule into the read, and sqlite.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { HonoServerPlugin } from '@objectstack/plugin-hono-server';
import { createRestApiPlugin } from '@objectstack/rest';
import { AuthPlugin } from '@objectstack/plugin-auth';
import { SecurityPlugin, appSecurityPluginOptions } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects/plugin';
import { AppPlugin } from './app-plugin.js';
import { DefaultDatasourcePlugin } from './default-datasource-plugin.js';
import { createDispatcherPlugin } from './dispatcher-plugin.js';
import { createOpenAuthoringRegistry, type OpenAuthoringProtocol } from './domains/mcp-authoring.js';
// Paid during collection, not inside a clocked case: `app-plugin.ts` loads it lazily.
import '@objectstack/metadata';

const BOOT_TIMEOUT = 180_000;
const ORIGIN = 'http://localhost:3000/api/v1';
const ADMIN = { email: 'admin@objectos.ai', password: 'admin123' };
const APP: any = {
  manifest: { id: 'com.pin.rrd', name: 'Row rule on a draft pins', version: '1.0.0', namespace: 'rrd' },
  objects: [{ name: 'rrd_note', label: 'Note', fields: { title: { type: 'text', label: 'Title' } } }],
};
const RULE = 'rls-predicate-unenforceable';

let kernel: any;
let app: any;
let httpServer: any;
let protocol: any;
let engine: any;
let token: string | undefined;
let prevNodeEnv: string | undefined;

async function call(method: string, path: string, payload?: unknown): Promise<{ status: number; body: any }> {
  const res: Response = await app.request(`${ORIGIN}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
  });
  const body = await res.text();
  try { return { status: res.status, body: JSON.parse(body) }; } catch { return { status: res.status, body }; }
}

beforeAll(async () => {
  prevNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development'; // the dev-admin seed, as `objectstack dev` arms it
  kernel = new ObjectKernel();
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new DefaultDatasourcePlugin({ driver: 'sqlite-wasm', config: { filename: ':memory:' } }));
  await kernel.use(new HonoServerPlugin({ port: 0 }));
  await kernel.use(new AppPlugin(APP));
  await kernel.use(new PlatformObjectsPlugin());
  await kernel.use(new AuthPlugin({ secret: 'row-rule-on-drafted-object-http-secret' }));
  await kernel.use(new SecurityPlugin(appSecurityPluginOptions(APP)));
  await kernel.use(new SharingServicePlugin());
  await kernel.use(createRestApiPlugin({}));
  await kernel.use(createDispatcherPlugin({}));
  await kernel.bootstrap();
  httpServer = await kernel.getServiceAsync('http-server');
  app = httpServer.getRawApp();
  protocol = await kernel.getServiceAsync('protocol');
  engine = await kernel.getServiceAsync('objectql');
  const signedIn = await call('POST', '/auth/sign-in/email', ADMIN);
  token = signedIn.body?.token;
  expect(token, JSON.stringify(signedIn.body)).toBeTruthy();
}, BOOT_TIMEOUT);

afterAll(async () => {
  try { await httpServer?.close?.(); } catch { /* best-effort */ }
  try { await kernel?.shutdown?.(); } catch { /* best-effort */ }
  if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = prevNodeEnv;
}, 60_000);

/** The MCP draft tools, over the kernel's own protocol. */
async function tool(toolName: string, input: unknown): Promise<any> {
  const registry = createOpenAuthoringRegistry({
    admitted: true,
    userId: 'u1',
    getProtocol: async () => protocol as OpenAuthoringProtocol,
    readGate: (p) => ({
      resolveCaller: async () => ({ userId: 'u1', systemPermissions: ['manage_metadata'], mayWriteItem: true }),
      resolveSecurityService: async () => undefined,
      listMetaItems: (type) => p.getMetaItems?.({ type }),
      serviceProbe: () => null,
      navPruneLogged: new Set<string>(),
    }),
    writer: { userTextLocales: ['en-US'], writeVerdict: async () => ({ allowed: true }), itemSaveRefusal: async () => undefined },
    logger: { warn: () => {} },
  });
  const result = await registry.execute(
    { toolCallId: 't', toolName, input },
    { door: 'mcp', principal: { userId: 'u1' }, environmentId: 'env_1' },
  );
  return JSON.parse(result.output.value);
}

/** One package of its own: an object, and permission sets with one row rule each. */
async function workspace(ns: string) {
  const pkg = `com.pin.${ns}`;
  const created = await call('POST', '/packages', { manifest: { id: pkg, name: ns, version: '1.0.0', type: 'app', namespace: ns } });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const object = `${ns}_request`;
  const objectBody = (more: Record<string, unknown> = {}) => ({
    name: object, label: 'Request', sharingModel: 'private',
    fields: {
      title: { type: 'text', label: 'Title' },
      amount: { type: 'number', label: 'Amount' },
      ...more,
    },
  });
  const setBody = (name: string, using: string) => ({
    name, label: name,
    objects: { [object]: { allowRead: true, allowCreate: true, readScope: 'org' } },
    rowLevelSecurity: [{ name: 'only', object, operation: 'select', using }],
  });
  const mcp = async (type: string, name: string, item: unknown) => {
    const answer = await tool('save_metadata_draft', { type, name, item, package: pkg });
    return { publishable: answer.verdict?.publishable, rules: answer.verdict?.refusals?.map((r: any) => r.rule), answer };
  };
  return {
    object, objectBody,
    setName: (short: string) => `${ns}_${short}`,
    draftObject: (more?: Record<string, unknown>) => mcp('object', object, objectBody(more)),
    draftSet: (short: string, using: string) => mcp('permission', `${ns}_${short}`, setBody(`${ns}_${short}`, using)),
    putObject: (body: unknown, query = '') => call('PUT', `/meta/object/${object}?package=${pkg}${query}`, body),
    putSet: (short: string, using: string) => call('PUT', `/meta/permission/${ns}_${short}?package=${pkg}`, setBody(`${ns}_${short}`, using)),
    dropSetDraft: (short: string) => tool('delete_metadata_draft', { type: 'permission', name: `${ns}_${short}`, package: pkg }),
    listed: async () => Object.fromEntries((await tool('list_drafts', { package: pkg })).drafts.map((d: any) => [d.name, d.verdict?.publishable])),
    readDraft: async (short: string) => {
      const read = await call('GET', `/meta/permission/${ns}_${short}?state=draft&package=${pkg}`);
      return (read.body?.item ?? read.body?.data?.item ?? read.body?.data)?._diagnostics;
    },
    /** The outcome, and the items that failed as the door answers them. */
    publishAll: async () => {
      const { status, body } = await call('POST', `/packages/${pkg}/publish-drafts`, {});
      expect(status, JSON.stringify(body)).toBe(200);
      return { outcome: body.data.outcome, failed: JSON.stringify(body.data.failed) };
    },
    publishOne: (short: string) => call('POST', `/meta/permission/${ns}_${short}/publish?package=${pkg}`, {}),
    /** What a holder of the set reads, through the security plugin: titles, or the refusal's code. */
    readAs: async (short: string, userId = 'u_reader') => {
      const context = { userId, permissions: [`${ns}_${short}`] };
      return engine.find(object, {}, { context }).then(
        (rows: any[]) => rows.map((r) => r.title).sort(),
        (e: { code?: string }) => e.code ?? String(e),
      );
    },
    insert: (row: Record<string, unknown>) => engine.insert(object, row, { context: { isSystem: true } }),
  };
}

const IS_BIG = { is_big: { type: 'formula', label: 'Big', returnType: 'boolean', expression: 'record.amount > 100' } };

describe('a new object and its permission sets in one package', () => {
  it('a rule on a formula field is refused at every draft door and by "Publish all"; without it the package publishes and the other rules read', async () => {
    const ws = await workspace('rrda');
    expect(await ws.draftObject(IS_BIG)).toMatchObject({ publishable: true, rules: [] });
    expect(await ws.draftSet('big', 'record.is_big == true')).toMatchObject({ publishable: false, rules: [RULE] });
    expect(await ws.draftSet('text_on_number', "record.amount.contains('5')")).toMatchObject({ publishable: false, rules: [RULE] });
    expect(await ws.draftSet('stored', 'record.amount > 100')).toMatchObject({ publishable: true, rules: [] });
    // A column registration injects, which the draft does not write.
    expect(await ws.draftSet('own', 'record.owner_id == current_user.id')).toMatchObject({ publishable: true, rules: [] });

    // The object is not charged with what a set says about it.
    expect(await ws.listed()).toEqual({
      rrda_request: true, rrda_big: false, rrda_text_on_number: false, rrda_stored: true, rrda_own: true,
    });
    const refused = await ws.readDraft('big');
    expect(refused.valid).toBe(false);
    expect(refused.errors).toEqual([expect.objectContaining({ path: 'rowLevelSecurity.0.using', code: RULE })]);
    expect((await ws.readDraft('stored')).valid).toBe(true);

    const blocked = await ws.publishAll();
    expect(blocked.outcome).toBe('refused');
    expect(blocked.failed).toContain(RULE);
    expect(engine.registry.getObject(ws.object), 'nothing of the batch lands').toBeUndefined();

    await ws.dropSetDraft('big');
    await ws.dropSetDraft('text_on_number');
    expect(await ws.publishAll()).toEqual({ outcome: 'published', failed: '[]' });
    await ws.insert({ title: 'small', amount: 5, owner_id: 'u_reader' });
    await ws.insert({ title: 'large', amount: 500, owner_id: 'u_other' });
    expect(await ws.readAs('stored')).toEqual(['large']);
    expect(await ws.readAs('own')).toEqual(['small']);
  }, 60_000);
});

describe('a live object that a draft of the same package changes', () => {
  it('a formula and a stored field it only gains there are each judged as they will be', async () => {
    const ws = await workspace('rrdb');
    await ws.draftObject();
    expect(await ws.publishAll()).toEqual({ outcome: 'published', failed: '[]' });
    await ws.insert({ title: 'before', amount: 500 });

    // Beside a live object no draft touches, the live definition answers.
    expect(await ws.draftSet('early', "record.region == 'north'")).toMatchObject({ publishable: false });
    await ws.dropSetDraft('early');

    expect(await ws.draftObject({ ...IS_BIG, region: { type: 'text', label: 'Region' } })).toMatchObject({ publishable: true });
    expect(await ws.draftSet('formula', 'record.is_big == true')).toMatchObject({ publishable: false, rules: [RULE] });
    expect(await ws.draftSet('region', "record.region == 'north'")).toMatchObject({ publishable: true, rules: [] });
    expect((await ws.readDraft('region')).valid).toBe(true);

    // One item's own publish has no batch: the live object lacks the field.
    const alone = await ws.publishOne('region');
    expect(alone.status, JSON.stringify(alone.body)).toBe(422);
    expect(JSON.stringify(alone.body)).toContain('rls-predicate-unknown-field');

    await ws.dropSetDraft('formula');
    expect(await ws.publishAll()).toEqual({ outcome: 'published', failed: '[]' });
    await ws.insert({ title: 'after', amount: 1, region: 'north' });
    expect(await ws.readAs('region')).toEqual(['after']);
  }, 60_000);
});

describe('a permission set saved live, with no draft beside it', () => {
  it('is judged on the live object, as before', async () => {
    const ws = await workspace('rrdc');
    await ws.draftObject(IS_BIG);
    expect(await ws.publishAll()).toEqual({ outcome: 'published', failed: '[]' });
    const formula = await ws.putSet('formula', 'record.is_big == true');
    expect(formula.status, JSON.stringify(formula.body)).toBe(422);
    expect(JSON.stringify(formula.body)).toContain(RULE);
    const stored = await ws.putSet('stored', 'record.amount > 100');
    expect(stored.status, JSON.stringify(stored.body)).toBe(200);
  }, 60_000);
});

describe('an object saved live with a row scope or a membership key of its own', () => {
  it('has them judged on the body being saved, not on the one it replaces', async () => {
    const ws = await workspace('rrdd');
    const scoped = (using: string, more: Record<string, unknown>) =>
      ({ ...ws.objectBody(more), defaultRowScope: { name: 'mine', operation: 'select', using } });
    const REGION = { region: { type: 'text', label: 'Region' } };
    const refused = async (body: unknown, query?: string) => {
      const { status, body: answer } = await ws.putObject(body, query);
      expect(status, JSON.stringify(answer)).toBe(422);
      expect(answer.issues.map((i: any) => i.rule)).toEqual([RULE]);
    };
    const saved = async (body: unknown, query?: string) => {
      const { status, body: answer } = await ws.putObject(body, query);
      expect(status, JSON.stringify(answer)).toBe(200);
    };

    await refused(scoped('record.is_big == true', IS_BIG));
    const keyed = (filter: string) =>
      ({
        ...ws.objectBody({ ...IS_BIG, parent: { type: 'lookup', label: 'Parent', reference: ws.object } }),
        membershipKeys: { rrdd_parents: { userField: 'owner_id', valueField: 'parent', filter } },
      });
    await refused(keyed('is_big == true'));
    await saved(keyed('amount > 100'));
    await saved(scoped('record.amount > 100', IS_BIG), '&force=true');
    // The live object has no `region` yet.
    await saved(scoped("record.region == 'north'", REGION));
    // And it has a stored one here, which this save makes a formula.
    await refused(
      scoped("record.region == 'north'", { region: { type: 'formula', label: 'Region', returnType: 'text', expression: 'record.title' } }),
      '&force=true',
    );
  }, 60_000);
});
