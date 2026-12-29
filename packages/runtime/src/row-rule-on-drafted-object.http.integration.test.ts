// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46713] A row rule on an object that is itself a draft is judged on that
 * draft: at the MCP and REST draft doors, at "Publish all", and as the first
 * read after the publish answers it. The draft is judged as it will be served:
 * with the fields other packages' published extensions add to the object.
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

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
// Which packages are disabled is kept under OS_HOME, and one case disables one.
const prevHome = process.env.OS_HOME;
const home = mkdtempSync(join(tmpdir(), 'os-46713-home-'));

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
  process.env.OS_HOME = home;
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
  if (prevHome === undefined) delete process.env.OS_HOME;
  else process.env.OS_HOME = prevHome;
  rmSync(home, { recursive: true, force: true });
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
    /** A second package that extends this one's object: its extension, saved live or as a draft, and its own sets. */
    extender: async (short: string) => {
      const from = `${pkg}${short}`;
      const answer = await call('POST', '/packages', {
        manifest: { id: from, name: `${ns}${short}`, version: '1.0.0', type: 'app', namespace: `${ns}${short}`, dependencies: { [pkg]: '^1.0.0' } },
      });
      expect(answer.status, JSON.stringify(answer.body)).toBe(201);
      const put = async (extension: Record<string, unknown>, query = '') => {
        const { status, body } = await call('PUT', `/meta/object_extension/${object}?package=${from}${query}`, { extend: object, ...extension });
        expect(status, JSON.stringify(body)).toBe(200);
      };
      return {
        pkg: from,
        extend: (extension: Record<string, unknown>) => put(extension),
        draftExtension: (extension: Record<string, unknown>) => put(extension, '&mode=draft&force=true'),
        draftSet: async (name: string, using: string) => {
          const { verdict } = await tool('save_metadata_draft', {
            type: 'permission', name: `${ns}${short}_${name}`, item: setBody(`${ns}${short}_${name}`, using), package: from,
          });
          return { publishable: verdict?.publishable, rules: verdict?.refusals?.map((r: any) => r.rule) };
        },
      };
    },
    /** The types the object is served with, for the named fields; `undefined` where it has none. */
    served: (...names: string[]) => names.map((name) => engine.registry.getObject(object)?.fields?.[name]?.type),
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

const text = (label: string) => ({ type: 'text', label });
const formula = (label: string) => ({ type: 'formula', label, returnType: 'text', expression: 'record.title' });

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

// The registry lays the fields of every enabled package's extension over the
// owner's, so what a drafted body declares is not always what is served.
describe('an object that another package\'s published extension adds fields to', () => {
  const REFUSED = { publishable: false, rules: [RULE] };
  const ACCEPTED = { publishable: true, rules: [] };

  it('a redraft of its owner is judged with that extension on it, and reads as judged once published', async () => {
    const ws = await workspace('rrde');
    await ws.draftObject();
    expect(await ws.publishAll()).toEqual({ outcome: 'published', failed: '[]' });
    const other = await ws.extender('q');
    await other.extend({ fields: { region: text('Region'), code: text('Code'), computed: formula('Computed'), only: text('Only') } });

    expect(await ws.draftObject({
      region: formula('Own region'), code: { type: 'number', label: 'Own code' }, computed: text('Own computed'), local: formula('Local'),
    })).toMatchObject(ACCEPTED);
    // The extension's definition is the one served, whichever way they differ.
    expect(await ws.draftSet('region', "record.region == 'north'")).toMatchObject(ACCEPTED);
    expect(await ws.draftSet('code', "record.code.contains('5')")).toMatchObject(ACCEPTED);
    expect(await ws.draftSet('computed', "record.computed == 'x'")).toMatchObject(REFUSED);
    // A field only the extension adds, and one only the draft does.
    expect(await ws.draftSet('only', "record.only == 'x'")).toMatchObject(ACCEPTED);
    expect(await ws.draftSet('local', "record.local == 'x'")).toMatchObject(REFUSED);
    await ws.dropSetDraft('computed');
    await ws.dropSetDraft('local');

    expect(await ws.publishAll()).toEqual({ outcome: 'published', failed: '[]' });
    expect(ws.served('region', 'code', 'computed', 'only', 'local')).toEqual(['text', 'text', 'formula', 'text', 'formula']);
    await ws.insert({ title: 'hit', region: 'north', code: '15', only: 'x' });
    await ws.insert({ title: 'miss', region: 'south', code: '20', only: 'y' });
    for (const set of ['region', 'code', 'only']) expect(await ws.readAs(set), set).toEqual(['hit']);
  }, 60_000);

  it('a disabled package\'s extension does not count', async () => {
    const ws = await workspace('rrdf');
    await ws.draftObject();
    expect(await ws.publishAll()).toEqual({ outcome: 'published', failed: '[]' });
    const other = await ws.extender('q');
    await other.extend({ fields: { region: text('Region') } });
    await ws.draftObject({ region: formula('Own region') });
    expect(await ws.draftSet('region', "record.region == 'north'")).toMatchObject(ACCEPTED);
    expect((await call('PATCH', `/packages/${other.pkg}/disable`, {})).status).toBe(200);
    expect(await ws.draftSet('region', "record.region == 'north'")).toMatchObject(REFUSED);
  }, 60_000);

  it('a draft of the extension takes the live one\'s place, and `priority` decides between two packages', async () => {
    const ws = await workspace('rrdg');
    await ws.draftObject();
    expect(await ws.publishAll()).toEqual({ outcome: 'published', failed: '[]' });
    const first = await ws.extender('a');
    const second = await ws.extender('b');
    await first.extend({ priority: 300, fields: { region: text('Region') } });
    await second.extend({ fields: { gone: text('Gone') } });

    await second.draftExtension({ priority: 350, fields: { region: formula('Second region'), fresh: text('Fresh') } });
    expect(await second.draftSet('region', "record.region == 'north'")).toEqual(REFUSED);
    expect(await second.draftSet('fresh', "record.fresh == 'x'")).toEqual(ACCEPTED);
    expect(await second.draftSet('gone', "record.gone == 'x'")).toEqual({ publishable: false, rules: ['rls-predicate-unknown-field'] });

    await second.draftExtension({ priority: 250, fields: { gone: text('Gone'), region: formula('Second region') } });
    expect(await second.draftSet('region', "record.region == 'north'")).toEqual(ACCEPTED);
    expect(await second.draftSet('gone', "record.gone == 'x'")).toEqual(ACCEPTED);
  }, 60_000);

  it('an object and its own package\'s extension of it, drafted together, are judged as one', async () => {
    const ws = await workspace('rrdh');
    await ws.draftObject();
    expect(await ws.publishAll()).toEqual({ outcome: 'published', failed: '[]' });
    const drafted = await call('PUT', `/meta/object_extension/${ws.object}?package=com.pin.rrdh&mode=draft`, {
      extend: ws.object, fields: { code: text('Code'), region: text('Region') },
    });
    expect(drafted.status, JSON.stringify(drafted.body)).toBe(200);
    await ws.draftObject({ code: { type: 'number', label: 'Own code' } });
    expect(await ws.draftSet('code', "record.code.contains('5')")).toMatchObject(ACCEPTED);
    expect(await ws.draftSet('region', "record.region == 'north'")).toMatchObject(ACCEPTED);
    expect(await ws.publishAll()).toEqual({ outcome: 'published', failed: '[]' });
    expect(ws.served('code', 'region')).toEqual(['text', 'text']);
  }, 60_000);

  it('a row scope saved with the object is judged on the served field too', async () => {
    const ws = await workspace('rrdi');
    await ws.draftObject();
    expect(await ws.publishAll()).toEqual({ outcome: 'published', failed: '[]' });
    await (await ws.extender('q')).extend({ fields: { region: text('Region') } });
    const saved = await ws.putObject({
      ...ws.objectBody({ region: formula('Own region') }),
      defaultRowScope: { name: 'mine', operation: 'select', using: "record.region == 'north'" },
    }, '&force=true');
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(ws.served('region')).toEqual(['text']);
  }, 60_000);
});

describe('a rollback of an object', () => {
  it('is accepted when its row scope reads a field the rollback brings back', async () => {
    const ws = await workspace('rrdj');
    const versions = [
      { ...ws.objectBody({ region: text('Region') }), defaultRowScope: { name: 'mine', operation: 'select', using: "record.region == 'north'" } },
      ws.objectBody(),
    ];
    for (const body of versions) {
      const saved = await ws.putObject(body, '&force=true');
      expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    }
    expect(ws.served('region')).toEqual([undefined]);
    const back = await call('POST', `/meta/object/${ws.object}/rollback`, { toVersion: 1 });
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    expect(ws.served('region')).toEqual(['text']);
  }, 60_000);
});
