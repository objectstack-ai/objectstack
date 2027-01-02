// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Which apps a person is offered, on a real boot: an app whose menu leaves them
// nothing to open is not in `GET /me/apps`, the list the launcher narrows by;
// the person who may open something in it, and the administrator, are offered it.
//
// The rule row by row is `packages/rest/src/app-offer.test.ts`. Here: the
// services it is asked through are really there, and the reads it makes are the
// security service's own, for a member, an external member, an administrator
// without a position and an agent acting for a person.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const SYS = { isSystem: true } as const;
const HOST = 'com.qa.offerhost';
const hostManifest = { id: HOST, name: 'offerhost', namespace: 'offerhost', version: '1.0.0', type: 'app' };

/** One package: an object, a dashboard over it, a set that reads it, and an app with the given menu. */
const pack = (ns: string, navigation?: object[], manifest: object = {}) => ({
  manifest: {
    id: `com.qa.${ns}`, name: ns, namespace: ns, version: '1.0.0', type: 'module', dependencies: { [HOST]: '*' },
    objects: [{ name: `${ns}_rec`, label: 'Record', nameField: 'title', sharingModel: 'public_read_write', fields: { title: { type: 'text', label: 'Title' } } }],
    datasets: [{ name: `${ns}_ds`, label: 'Records', object: `${ns}_rec`, dimensions: [], measures: [{ name: 'cnt', label: 'Count', aggregate: 'count' }] }],
    dashboards: [{ name: `${ns}_board`, label: 'Board', widgets: [{ id: 'w1', type: 'metric', title: 'Records', dataset: `${ns}_ds`, values: ['cnt'], layout: { x: 0, y: 0, w: 3, h: 2 } }] }],
    permissions: [{ name: `${ns}_reader`, label: 'Reader', objects: { [`${ns}_rec`]: { allowRead: true } } }],
    apps: [{ name: `${ns}_app`, label: ns, ...(navigation ? { navigation } : {}) }],
    ...manifest,
  },
});
const records = (ns: string) => ({ id: 'n_rec', type: 'object', label: 'Records', objectName: `${ns}_rec` });
const board = (ns: string) => ({ id: 'n_board', type: 'dashboard', label: 'Board', dashboardName: `${ns}_board` });
const link = { id: 'n_link', type: 'url', label: 'Site', url: 'https://example.com' };

const PACKAGES = [
  pack('onlyobj', [records('onlyobj')]),
  pack('onlydash', [board('onlydash')]),
  pack('objlink', [records('objlink'), link]),
  pack('nomenu'),
  // Declares no menu; another package puts a link into it.
  pack('filled'),
  pack('filler', [records('filler')], { navigationContributions: [{ app: 'filled_app', items: [link] }] }),
];
const ALL = PACKAGES.map(({ manifest }) => manifest.apps[0]!.name).sort();
const OURS = new Set(ALL);
/** What is left for a person who was granted nothing. */
const FOR_NOBODY = ['filled_app', 'objlink_app'];

describe('GET /me/apps offers the apps a person can open something in', () => {
  let stack: VerifyStack;
  let root: string;
  let ql: any;
  let organization = '';
  let admin = '';
  const people: Record<string, { id: string; token: string }> = {};

  const appsAt = async (token: string, path: '/me/apps' | '/meta/app'): Promise<any[]> => {
    const res = await stack.apiAs(token, 'GET', path);
    expect(res.status).toBe(200);
    const body: any = await res.json();
    return (body.apps ?? body.items).filter((app: any) => OURS.has(app.name));
  };
  const offered = async (token: string) => (await appsAt(token, '/me/apps')).map((app) => app.name).sort();
  const grant = (who: string, set: string) => ql.insert(
    'sys_user_permission_set', { user_id: people[who]!.id, permission_set: set, organization_id: organization }, { context: SYS });

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'app-offer-'));
    vi.stubEnv('OS_HOME', join(root, 'home'));
    writeFileSync(join(root, 'objectstack.json'), JSON.stringify({
      manifest: hostManifest, objects: [], views: [], apps: [], flows: [], requires: [], packages: [{ manifest: hostManifest }, ...PACKAGES],
    }));
    stack = await bootStack({ manifest: hostManifest } as never, { hostRoot: root, artifact: 'objectstack.json', orgContext: true } as never);
    admin = await stack.signIn();
    ql = await stack.kernel.getServiceAsync('objectql');
    organization = String((await ql.find('sys_organization', { limit: 1, context: SYS }))[0].id);
    for (const [who, role] of [['without', 'member'], ['reader', 'member'], ['later', 'member'], ['external', 'external']] as const) {
      const email = `${who}.offer@verify.test`;
      const token = await stack.signUp(email);
      const id = String((await ql.find('sys_user', { where: { email }, limit: 1, context: SYS }))[0].id);
      const [member] = await ql.find('sys_member', { where: { user_id: id }, limit: 1, context: SYS });
      if (member) await ql.update('sys_member', { id: member.id, role }, { context: SYS });
      else await ql.insert('sys_member', { user_id: id, organization_id: organization, role }, { context: SYS });
      people[who] = { id, token };
    }
    await grant('reader', 'onlyobj_reader');
    await grant('reader', 'onlydash_reader');
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });

  it('a member with the set that reads the object is offered the app; a member without it is not', async () => {
    expect(await offered(people.reader!.token)).toEqual([...FOR_NOBODY, 'onlydash_app', 'onlyobj_app'].sort());
    expect(await offered(people.without!.token)).toEqual(FOR_NOBODY);
  });

  it('an administrator who holds none of the sets is offered every app, the one without a menu included', async () => {
    expect(await offered(admin)).toEqual(ALL);
  });

  it('an external member is asked the same question', async () => {
    const permissions: any = await (await stack.apiAs(people.external!.token, 'GET', '/auth/me/permissions')).json();
    expect(permissions.positions).toContain('org_external');
    expect(await offered(people.external!.token)).toEqual(FOR_NOBODY);
    await grant('external', 'onlyobj_reader');
    expect(await offered(people.external!.token)).toEqual([...FOR_NOBODY, 'onlyobj_app'].sort());
  });

  it('a set granted now is seen by the next request', async () => {
    expect(await offered(people.later!.token)).toEqual(FOR_NOBODY);
    await grant('later', 'onlyobj_reader');
    expect(await offered(people.later!.token)).toContain('onlyobj_app');
  });

  it('not offered is not refused: the app still opens by its address, and its list is refused by its own right', async () => {
    const { token } = people.without!;
    expect((await appsAt(token, '/meta/app')).map((app) => app.name)).toContain('onlyobj_app');
    expect((await stack.apiAs(token, 'GET', '/meta/app/onlyobj_app')).status).toBe(200);
    expect((await stack.apiAs(token, 'GET', '/data/onlyobj_rec')).status).toBe(403);
  });

  it('an agent acting for a person is offered no app the person is not, nor one only the person can read', async () => {
    // `GET /me/apps` admits a session only, so no agent reaches it: the judge is asked directly.
    const judge: any = await stack.kernel.getServiceAsync('app-offer');
    const apps = await appsAt(admin, '/me/apps');
    const ask = async (who: string, permissions: string[]) => {
      const userId = people[who]!.id;
      const caller = {
        userId, tenantId: organization, principalKind: 'agent', positions: [], permissions, systemPermissions: [],
        onBehalfOf: { userId, principalKind: 'human' },
      };
      const answer = await judge.offeredApps({ apps, caller, resolveService: (name: string) => stack.kernel.getServiceAsync(name).catch(() => undefined) });
      return answer.map((app: any) => app.name).sort();
    };
    expect(await ask('reader', ['onlyobj_reader'])).toContain('onlyobj_app');
    expect(await ask('reader', [])).not.toContain('onlyobj_app');
    expect(await ask('without', ['onlyobj_reader'])).not.toContain('onlyobj_app');
  });
});
