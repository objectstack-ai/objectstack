// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The `defaultDatasource` of a package created over HTTP, in a deployment that
// keeps organizations apart (`posture-only`, a real `isolated` posture), and
// after a restart on the same files. The judge of where a package's records are
// has no organization, so a record of any of them must keep its object in place.
//
//  - a package without records: what both organizations save is in its datasource;
//  - a package in which one organization has a record: nothing moves, and the
//    package's answer says so to the deployment administrator, and not to an
//    organization administrator who reads the same package;
//  - an uninstall drops the table in that datasource, and names one it cannot reach.
//
// Which cases the judge tells apart is pinned with the real plugins in
// `packages/runtime/src/package-default-datasource-api-48003.test.ts`.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DatasourceAdminServicePlugin, createDefaultDatasourceDriverFactory, registerDatasourceAdminRoutes } from '@objectstack/service-datasource';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const app = {
  manifest: { id: 'com.dogfood.placement', namespace: 'plc', version: '0.0.0', type: 'app', name: 'Placement' },
  objects: [],
} as unknown as Parameters<typeof bootStack>[0];

const FRESH = { id: 'app.fresh', object: 'fresh_note' };
const USED = { id: 'app.used', object: 'used_note' };
const DATASOURCE = 'packages_own_db';

describe('the default datasource of a package created over HTTP, organizations kept apart', () => {
  let stack: VerifyStack;
  let admin: string;
  let dir: string;

  const routes = {
    name: 'dogfood.datasource-admin-routes',
    version: '1.0.0',
    optionalDependencies: ['com.objectstack.server.hono'],
    init: async (ctx: { getService?: (name: string) => unknown }) => {
      registerDatasourceAdminRoutes(ctx.getService?.('http.server') as never, ctx as never, '/api/v1');
    },
  };
  const boot = async () => {
    stack = await bootStack(app, {
      multiTenant: 'posture-only',
      databaseFile: join(dir, 'main.db'),
      // The harness composes the datasource service only for an app that declares a datasource.
      extraPlugins: [new DatasourceAdminServicePlugin({ driverFactory: createDefaultDatasourceDriverFactory() }), routes as never],
    });
    admin = await stack.signIn();
  };
  const call = async (method: string, path: string, body?: unknown, expected = [200, 201]): Promise<any> => {
    const res = await stack.apiAs(admin, method, path, body);
    const text = await res.text();
    expect(expected, `${method} ${path}: ${res.status} ${text}`).toContain(res.status);
    return JSON.parse(text);
  };
  const inOrganization = (slug: string) => call('POST', '/auth/organization/set-active', { organizationSlug: slug });
  const create = async ({ id, object }: typeof FRESH) => {
    await call('POST', '/packages', { manifest: { id, name: id, version: '0.1.0', type: 'app', namespace: object.split('_')[0], defaultDatasource: DATASOURCE } });
    await call('PUT', `/meta/object/${object}?package=${id}`, {
      name: object, label: object, sharingModel: 'public_read_write', fields: { title: { type: 'text', label: 'Title' } },
    });
  };
  const notFollowed = async (id: string) => {
    const { data } = await call('GET', `/packages/${id}`);
    return (data.package ?? data).defaultDatasourceNotFollowed;
  };
  /** The titles a database holds, of every organization; `own` is the package's datasource. */
  const stored = async (object: string, own: boolean): Promise<string[]> => {
    const ql: any = await stack.kernel.getServiceAsync('objectql');
    const driver = ql.getDriverByName(own ? DATASOURCE : ql.getDefaultDriverName());
    if ((await driver.listPhysicalColumns(object)).length === 0) return [];
    return (await driver.find(object, {}, { bypassTenantAudit: true })).map((row: any) => row.title).sort();
  };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'dogfood-package-datasource-'));
    await boot();
    for (const slug of ['plc-a', 'plc-b']) await call('POST', '/auth/organization/create', { name: slug, slug });
  }, 180_000);
  afterAll(async () => {
    await stack?.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  it('a package with a record of one organization stays whole, one without follows, and a restart changes neither', async () => {
    await create(USED);
    await inOrganization('plc-a');
    await call('POST', `/data/${USED.object}`, { title: 'before' });

    await call('POST', '/packages', { manifest: { id: 'app.holder', name: 'Holder', version: '0.1.0', type: 'app', namespace: 'holder' } });
    await call('POST', '/datasources', {
      name: DATASOURCE, label: 'Own', driver: 'sqlite', config: { filename: join(dir, 'own.db') }, package: 'app.holder',
    });
    await create(FRESH);

    const save = async (title: string) => {
      for (const slug of ['plc-a', 'plc-b']) {
        await inOrganization(slug);
        for (const object of [USED.object, FRESH.object]) await call('POST', `/data/${object}`, { title: `${title} ${slug}` });
      }
    };
    const check = async (used: string[], fresh: string[]) => {
      await vi.waitFor(async () => expect(await notFollowed(USED.id)).toMatchObject({ datasource: DATASOURCE, objects: [USED.object] }));
      expect(await notFollowed(FRESH.id)).toBeUndefined();
      expect({ main: await stored(USED.object, false), own: await stored(USED.object, true) }).toEqual({ main: used, own: [] });
      expect({ main: await stored(FRESH.object, false), own: await stored(FRESH.object, true) }).toEqual({ main: [], own: fresh });
    };
    await save('first');
    await check(['before', 'first plc-a', 'first plc-b'], ['first plc-a', 'first plc-b']);

    await stack.stop();
    await boot();
    await save('second');
    await check(
      ['before', 'first plc-a', 'first plc-b', 'second plc-a', 'second plc-b'],
      ['first plc-a', 'first plc-b', 'second plc-a', 'second plc-b'],
    );
    // Each record carries its organization in the package's own database too.
    const ql: any = await stack.kernel.getServiceAsync('objectql');
    const rows = await ql.getDriverByName(DATASOURCE).find(FRESH.object, {}, { bypassTenantAudit: true });
    const organizations = new Map<string, Set<string>>();
    for (const row of rows) {
      const slug = row.title.split(' ')[1];
      organizations.set(slug, (organizations.get(slug) ?? new Set()).add(row.organization_id));
    }
    const [[a], [b]] = [[...organizations.get('plc-a')!], [...organizations.get('plc-b')!]];
    expect([...organizations.values()].map((ids) => ids.size)).toEqual([1, 1]);
    expect(a).toBeTruthy();
    expect(b).toBeTruthy();
    expect(a).not.toBe(b);
  }, 240_000);

  it('the field is answered to a deployment administrator, and not to an organization administrator', async () => {
    const token = await stack.signUp('plc-reader@dogfood.test');
    const as = async (method: string, path: string, body?: unknown) => {
      const res = await stack.apiAs(token, method, path, body);
      const text = await res.text();
      expect(res.status, `${method} ${path}: ${text}`).toBe(200);
      return text;
    };
    const organization = JSON.parse(await as('POST', '/auth/organization/create', { name: 'plc-c', slug: 'plc-c' })).id;
    await as('POST', '/auth/organization/set-active', { organizationSlug: 'plc-c' });
    await call('PUT', '/meta/permission/fresh_reader?package=app.fresh', { name: 'fresh_reader', label: 'Reader', objects: {}, systemPermissions: ['setup.access'] });
    const ql: any = await stack.kernel.getServiceAsync('objectql');
    const system = { isSystem: true, positions: [], permissions: [] };
    const [user] = await ql.find('sys_user', { where: { email: 'plc-reader@dogfood.test' }, limit: 1, context: system });
    await ql.insert('sys_user_permission_set', { user_id: user.id, permission_set: 'fresh_reader', organization_id: organization },
      { context: { ...system, tenantId: organization } });

    expect(await notFollowed(USED.id)).toMatchObject({ datasource: DATASOURCE, objects: [USED.object] });
    for (const path of [`/packages/${USED.id}`, '/packages', `/meta/package/${USED.id}`, '/meta/package']) {
      const text = await as('GET', path);
      expect(text, path).toContain(USED.id);
      expect(text, path).not.toContain('defaultDatasourceNotFollowed');
    }
  }, 120_000);

  it('[#48252] an uninstall drops the table in the package\'s datasource, and names one it cannot reach', async () => {
    const own = [{ id: 'app.gone', object: 'gone_note' }, { id: 'app.left', object: 'left_note' }] as const;
    await inOrganization('plc-a');
    for (const each of own) {
      await create(each);
      await call('POST', `/data/${each.object}`, { title: 'old' });
      expect(await stored(each.object, true)).toEqual(['old']);
    }
    const ql: any = await stack.kernel.getServiceAsync('objectql');
    const { data: dropped } = await call('DELETE', `/packages/${own[0].id}`);
    expect(dropped).not.toHaveProperty('advisories');
    expect(await ql.getDriverByName(DATASOURCE).listPhysicalColumns(own[0].object)).toEqual([]);

    await call('PATCH', `/datasources/${DATASOURCE}`, { active: false });
    const { data: left } = await call('DELETE', `/packages/${own[1].id}`);
    expect(left.advisories).toEqual([expect.objectContaining({
      rule: 'object-storage-left', severity: 'warning', userMessage: expect.stringMatching(/left_note.*packages_own_db/),
    })]);
    await call('PATCH', `/datasources/${DATASOURCE}`, { active: true });
    expect(await stored(own[1].object, true)).toEqual(['old']);
  }, 240_000);
});
