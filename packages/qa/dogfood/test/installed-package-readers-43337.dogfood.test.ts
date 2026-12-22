// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#43337] The readers that asked the metadata service for a served item, each
// driven through its real door on a real boot across the package acts an
// administrator makes on a running server:
//
//   - `GET /meta/TYPE/NAME/published`,
//   - `POST /calendar-feeds` and the anonymous feed a link reads,
//   - the approval timeline's label of a position nobody holds.
//
// The metadata service holds what the booted artifact shipped, and no package
// door writes to it (`object` excepted; measured in
// `metadata-facade-doc-install-doors-40488.dogfood.test.ts`). So the published
// read and the calendar link refused an installed package's items, a link kept
// serving a disabled package's view, and the timeline showed an installed
// position by its machine name. Each now answers what the plain read
// `GET /meta/TYPE/NAME` answers, so every step below asserts both, side by side.
//
// Two packages: GAMMA is installed and uninstalled over HTTP, BETA is a module
// of the booted artifact, the one kind of booted package the disable door
// admits. Both are disabled and enabled over HTTP.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';
import { ApprovalsServicePlugin } from '@objectstack/plugin-approvals';
import { RecordChangeTriggerPlugin } from '@objectstack/trigger-record-change';
import type { IMetadataService } from '@objectstack/spec/contracts';
import { UNSTAFFED_POSITION, adminRescueSecurity, adminRescueStack } from './fixtures/admin-rescue-slate-fixture.js';

const ROUTE = '/marketplace/install-local';
const HOST = 'com.qa.host';
/** Shipped by the booted artifact. */
const BETA = 'com.qa.beta';
/** Installed and uninstalled over HTTP. */
const GAMMA = 'com.qa.gamma';
const host = { id: HOST, name: 'host', namespace: 'host', version: '1.0.0', type: 'app' };

/** The disable door records its choice under OS_HOME, never this machine's. */
function useOsHome(dir: string): () => void {
  const saved = process.env.OS_HOME;
  process.env.OS_HOME = dir;
  return () => {
    if (saved === undefined) delete process.env.OS_HOME;
    else process.env.OS_HOME = saved;
  };
}

const calendar = (object: string, label: string, extra: Record<string, unknown> = {}) => ({
  label, type: 'calendar', data: { provider: 'object', object }, columns: ['title'], calendar: { startDateField: 'starts_on' }, ...extra,
});

/** One package's contents: an object with a calendar of its own, calendar views beside it, and one item of each other type. */
const packageOf = (ns: string) => {
  const object = `${ns}_visit`;
  return {
    id: `com.qa.${ns}`, name: ns, namespace: ns, version: '1.0.0', type: 'module', dependencies: { [HOST]: '*' },
    objects: [{
      name: object, label: 'Visit', nameField: 'title', sharingModel: 'public_read_write',
      fields: { title: { type: 'text', label: 'Title' }, starts_on: { type: 'date', label: 'Starts' } },
      listViews: { own: calendar(object, `${ns} own`) },
    }],
    views: [{
      name: object, object,
      list: { type: 'grid', data: { provider: 'object', object }, columns: ['title'] },
      listViews: { plan: calendar(object, `${ns} plan`), tuned: calendar(object, `${ns} tuned`), managers: calendar(object, `${ns} managers`, { requiredPermissions: ['setup.access'] }) },
    }],
    dashboards: [{ name: `${ns}_board`, label: `${ns} board`, widgets: [] }],
    docs: [{ name: `${ns}_guide`, label: `${ns} guide`, content: `# ${ns}` }],
    positions: [{ name: `${ns}_lead`, label: `${ns} lead` }],
    apps: [{ name: `${ns}_app`, label: `${ns} app`, navigation: [{ id: 'nav_visit', type: 'object', label: 'Visits', objectName: object }] }],
  };
};
/** The published read's items: every one a package's, and so gone with it. */
const itemsOf = (ns: string): ReadonlyArray<readonly [type: string, name: string]> => [
  ['view', `${ns}_visit.plan`], ['dashboard', `${ns}_board`], ['doc', `${ns}_guide`], ['position', `${ns}_lead`], ['app', `${ns}_app`], ['object', `${ns}_visit`],
];

describe('dogfood: published reads and calendar links follow a package installed, disabled, enabled and uninstalled on a running server', () => {
  let stack: VerifyStack;
  let root: string;
  let restoreHome: () => void;
  let admin: string;
  let member: string;

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'dogfood-installed-package-readers-'));
    restoreHome = useOsHome(join(root, 'home'));
    const { id, name, namespace, version, type, dependencies, ...contents } = packageOf('beta');
    writeFileSync(join(root, 'objectstack.json'), JSON.stringify({
      manifest: host, objects: [], views: [], apps: [], flows: [], requires: [],
      packages: [{ manifest: host }, { manifest: { id, name, namespace, version, type, dependencies, ...contents } }],
    }));
    stack = await bootStack({ manifest: host }, {
      hostRoot: root,
      artifact: 'objectstack.json',
      orgContext: true,
      extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: join(root, 'installed') })],
    });
    admin = await stack.signIn();
    member = await stack.signUp('readers-43337-member@verify.test');
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
    restoreHome?.();
    if (root) rmSync(root, { recursive: true, force: true });
  });

  const act = async (method: string, path: string, body?: unknown, token = admin) => {
    const res = await stack.apiAs(token, method, path, body);
    return { status: res.status, body: await res.json().catch(() => null) as any };
  };
  const land = async (method: string, path: string, body?: unknown) => {
    const answer = await act(method, path, body);
    expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body)}`).toBeLessThan(300);
    return answer;
  };
  const install = () => land('POST', ROUTE, { manifest: packageOf('gamma') });

  /** The published read of each item of `ns` answers `status`, and so does the plain read, for the administrator and the member alike. */
  const expectPublished = async (when: string, ns: string, status: number) => {
    for (const [type, name] of itemsOf(ns)) {
      for (const [who, token] of [['admin', admin], ['member', member]] as const) {
        const plain = await act('GET', `/meta/${type}/${name}`, undefined, token);
        const published = await act('GET', `/meta/${type}/${name}/published`, undefined, token);
        expect([when, who, type, plain.status, published.status], JSON.stringify(published.body)).toEqual([when, who, type, plain.status, plain.status]);
        if (who === 'admin') expect([when, type, plain.status]).toEqual([when, type, status]);
        if (plain.status === 200) expect([when, who, type, published.body?.name, published.body?.label]).toEqual([when, who, type, name, plain.body?.item?.label]);
      }
    }
  };

  const createLink = (object: string, view: string, token = admin) => act('POST', '/calendar-feeds', { object, view }, token);
  const linkFor = async (object: string, view: string, token = admin): Promise<string> => {
    const created = await createLink(object, view, token);
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    return String(created.body.data.path).replace('/api/v1', '');
  };
  /** The feed, read with no credential at all. */
  const feed = async (path: string) => {
    const res = await stack.api(path);
    return { status: res.status, body: await res.text() };
  };
  const expectFeeds = async (when: string, paths: readonly string[], status: number) => {
    for (const path of paths) {
      const answer = await feed(path);
      expect([when, answer.status], answer.body).toEqual([when, status]);
      if (status === 200) expect(answer.body, when).toContain('SUMMARY:Site visit');
      else expect(answer.body, when).not.toContain('VCALENDAR');
    }
  };
  const addVisit = async (object: string) => {
    const starts_on = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    await land('POST', `/data/${object}`, { title: 'Site visit', starts_on });
  };
  /** The premise: the metadata service holds the booted package's view and never the installed one's. */
  const facadeHolds = async (name: string) =>
    (await stack.kernel.getService<IMetadataService>('metadata').get('view', name)) !== undefined;

  it('an installed package: both serve after the install, stop at the disable, return at the enable, and are gone after the uninstall', async () => {
    await expectPublished('before the install', 'gamma', 404);
    expect((await createLink('gamma_visit', 'plan')).status).toBe(400);

    await install();
    expect(await facadeHolds('gamma_visit.plan')).toBe(false);
    await expectPublished('installed', 'gamma', 200);
    await addVisit('gamma_visit');
    // A calendar view of the package's, and one of its object's own list views.
    const links = [await linkFor('gamma_visit', 'plan'), await linkFor('gamma_visit', 'own')];
    await expectFeeds('installed', links, 200);

    await land('PATCH', `/packages/${GAMMA}/disable`);
    await expectPublished('disabled', 'gamma', 404);
    await expectFeeds('disabled', links, 404);
    expect((await createLink('gamma_visit', 'plan', member)).status).toBe(400);

    await land('PATCH', `/packages/${GAMMA}/enable`);
    await expectPublished('enabled', 'gamma', 200);
    await expectFeeds('enabled', links, 200);

    await land('DELETE', `${ROUTE}/${GAMMA}`);
    await expectPublished('uninstalled', 'gamma', 404);
    await expectFeeds('uninstalled', links, 404);
    expect((await createLink('gamma_visit', 'plan', member)).status).toBe(400);
  }, 60_000);

  it('a booted module: an old link stops at the disable, though the metadata service still holds its view, and returns at the enable', async () => {
    await addVisit('beta_visit');
    const links = [await linkFor('beta_visit', 'plan'), await linkFor('beta_visit', 'own')];
    await expectPublished('at boot', 'beta', 200);
    await expectFeeds('at boot', links, 200);

    await land('PATCH', `/packages/${BETA}/disable`);
    expect(await facadeHolds('beta_visit.plan')).toBe(true);
    await expectPublished('disabled', 'beta', 404);
    await expectFeeds('disabled', links, 404);

    await land('PATCH', `/packages/${BETA}/enable`);
    await expectPublished('enabled', 'beta', 200);
    await expectFeeds('enabled', links, 200);
  }, 60_000);

  it('a customization of a view, saved on the running server, is the view its links read: its filter, then its audience', async () => {
    await install();
    await addVisit('gamma_visit');
    const link = await linkFor('gamma_visit', 'tuned');
    await expectFeeds('as shipped', [link], 200);
    const shipped = (await act('GET', '/meta/view/gamma_visit.tuned')).body.item;
    // The package's customizations go into its App's pair (ADR-0146 D3).
    const pair = (await land('POST', `/packages/${GAMMA}/ensure-customization`)).body.data.packageId;
    const customize = (config: Record<string, unknown>) => land('PUT', `/meta/view/gamma_visit.tuned?package=${pair}`, {
      name: shipped.name, object: shipped.object, viewKind: shipped.viewKind, label: shipped.label, config: { ...shipped.config, ...config },
      overrides: { package: GAMMA, basedOn: '1.0.0' },
    });

    await customize({ filter: [{ field: 'title', operator: 'equals', value: 'Another visit' }] });
    const filtered = await feed(link);
    expect([filtered.status, filtered.body.includes('BEGIN:VCALENDAR'), filtered.body.includes('SUMMARY:')], filtered.body).toEqual([200, true, false]);

    // An audience the link's owner does not hold.
    await customize({ requiredPermissions: ['qa.held_by_nobody'] });
    expect((await act('GET', '/meta/view/gamma_visit.tuned')).status).toBe(403);
    await expectFeeds('for an audience its owner is not in', [link], 404);
    await land('DELETE', `${ROUTE}/${GAMMA}`);
  }, 60_000);

  it('an installed calendar view\'s audience: a member who does not hold it is refused the view, its published version and a link', async () => {
    await install();
    const read = (token: string, path = '') => act('GET', `/meta/view/gamma_visit.managers${path}`, undefined, token);
    expect([(await read(member)).status, (await read(member, '/published')).status]).toEqual([403, 403]);
    expect((await createLink('gamma_visit', 'managers', member)).status).toBe(400);
    // CONTROL: the administrator holds it, and the member is served the view that names no audience.
    expect([(await read(admin)).status, (await read(admin, '/published')).status]).toEqual([200, 200]);
    expect((await createLink('gamma_visit', 'managers')).status).toBe(201);
    expect((await createLink('gamma_visit', 'plan', member)).status).toBe(201);
    await land('DELETE', `${ROUTE}/${GAMMA}`);
  }, 60_000);
});

describe('dogfood: the approval timeline names an unheld position by the label an installed package gives it', () => {
  let stack: VerifyStack;
  let root: string;
  let restoreHome: () => void;

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'dogfood-installed-position-label-'));
    restoreHome = useOsHome(join(root, 'home'));
    stack = await bootStack(adminRescueStack as unknown as Parameters<typeof bootStack>[0], {
      automation: true,
      security: adminRescueSecurity(),
      extraPlugins: [
        new RecordChangeTriggerPlugin(),
        new ApprovalsServicePlugin(),
        new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: join(root, 'installed') }),
      ],
    });
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
    restoreHome?.();
    if (root) rmSync(root, { recursive: true, force: true });
  });

  it('by its machine name before the install, by its label once installed, and by its machine name again after the uninstall', async () => {
    const token = await stack.signIn();
    const act = async (method: string, path: string, body?: unknown) => {
      const res = await stack.apiAs(token, method, path, body);
      const json: any = await res.json().catch(() => null);
      expect(res.status, `${method} ${path}: ${JSON.stringify(json)}`).toBeLessThan(300);
      return json;
    };
    await act('POST', '/data/admin_rescue_stuck', { name: 'stuck' });
    const [request] = (await act('GET', '/approvals/requests?status=pending')).data;
    /** The timeline note that says the step's position has no holder. */
    const note = async (): Promise<string> => {
      const actions: any[] = (await act('GET', `/approvals/requests/${request.id}/actions`)).data;
      const comment = actions.map((a) => String(a.comment ?? '')).find((c) => c.includes('has no holder'));
      expect(comment, JSON.stringify(actions)).toBeDefined();
      return comment!;
    };

    expect(await note()).toContain(UNSTAFFED_POSITION);
    await act('POST', ROUTE, {
      manifest: { id: 'com.qa.staffing', name: 'staffing', namespace: 'staffing', version: '1.0.0', type: 'app', positions: [{ name: UNSTAFFED_POSITION, label: 'Site Lead' }] },
    });
    expect(await note()).toContain('Site Lead');
    expect(await note()).not.toContain(UNSTAFFED_POSITION);
    await act('DELETE', `${ROUTE}/com.qa.staffing`);
    expect(await note()).toContain(UNSTAFFED_POSITION);
  }, 60_000);
});
