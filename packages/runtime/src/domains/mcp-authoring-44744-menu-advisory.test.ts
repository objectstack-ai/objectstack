// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44744] The draft door says when nothing opens what was drafted from a menu:
 * `menuAdvisory` on a save and, once for each package, in `list_drafts`. The
 * first group runs the door over a small stand-in store, so each case names the
 * one fact it turns on; the second runs it over the real metadata protocol and
 * a real SQL store, where the draft overlay, the publish and another package's
 * `navigationContributions` are the platform's own.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import {
  SysMetadataObject,
  SysMetadataHistoryObject,
  SysMetadataAuditObject,
  SysMetadataCommitObject,
} from '@objectstack/metadata-core';
import {
  LIST_DRAFTS_VERDICT_BUDGET_MS,
  createOpenAuthoringRegistry,
  type OpenAuthoringProtocol,
  type OpenAuthoringReadGateSources,
  type OpenAuthoringWriter,
} from './mcp-authoring.js';

const CONTEXT = { door: 'mcp' as const, principal: { userId: 'u1' }, environmentId: 'env_1' };
const PKG = 'com.acme.expense';

const AUTHOR_READ_GATE: OpenAuthoringReadGateSources = (protocol) => ({
  resolveCaller: async () => ({ userId: 'u1', systemPermissions: ['manage_metadata'], mayWriteItem: true }),
  resolveSecurityService: async () => undefined,
  listMetaItems: (type) => protocol.getMetaItems?.({ type }),
  serviceProbe: () => null,
  navPruneLogged: new Set<string>(),
});

const WRITER: OpenAuthoringWriter = {
  userTextLocales: ['en-US'],
  writeVerdict: async () => ({ allowed: true }),
  itemSaveRefusal: async () => undefined,
};

function door(protocol: OpenAuthoringProtocol) {
  const warnings: unknown[][] = [];
  const registry = createOpenAuthoringRegistry({
    admitted: true,
    userId: 'u1',
    getProtocol: async () => protocol,
    readGate: AUTHOR_READ_GATE,
    writer: WRITER,
    logger: { warn: (...args) => { warnings.push(args); } },
  });
  const run = async (toolName: string, input: unknown) => {
    const result = await registry.execute({ toolCallId: 't', toolName, input }, CONTEXT);
    return { isError: result.isError === true, text: result.output.value, body: JSON.parse(result.output.value) };
  };
  return {
    warnings,
    run,
    save: (type: string, name: string, item: Record<string, unknown> = {}, pkg = PKG, more: Record<string, unknown> = {}) =>
      run('save_metadata_draft', { type, name, item: { name, ...item }, package: pkg, ...more }),
    listDrafts: (input: unknown = {}) => run('list_drafts', input),
  };
}

type Stored = Record<string, unknown> & { name: string; _packageId?: string; _draft?: boolean };

/** One row of the installed-package list, as the protocol serves it. */
const installed = (id: string, namespace: string, more: { enabled?: boolean; type?: string } = {}) => ({
  manifest: { id, name: id, version: '1.0.0', type: more.type ?? 'app', namespace },
  enabled: more.enabled ?? true,
  writable: true,
});
const PACKAGES = [installed(PKG, 'expense'), installed('com.acme.crm', 'crm'), installed('com.acme.leads', 'leads')];

/** A store of apps and drafts that answers the protocol calls the door makes; `appRequests` holds the app list reads. */
function standIn(opts: { apps?: Stored[]; packages?: unknown[]; onStrictRead?: () => void } = {}) {
  const apps: Stored[] = [...(opts.apps ?? [])];
  const drafts: Array<{ type: string; packageId: string; item: Stored }> = [];
  const calls: string[] = [];
  const appRequests: unknown[] = [];
  const protocol: OpenAuthoringProtocol = {
    async getMetaItems(request: any) {
      calls.push(`list:${request.type}`);
      if (request.type === 'app') appRequests.push(request);
      if (request.type === 'package') return { type: 'package', items: opts.packages ?? PACKAGES } as any;
      const drafted = drafts.filter((d) => d.type === request.type).map((d) => ({ ...d.item, _packageId: d.packageId, _draft: true }));
      return { type: request.type, items: [...(request.type === 'app' ? apps : []), ...(request.previewDrafts ? drafted : [])] } as any;
    },
    async getMetaItem(request: any) {
      calls.push(`read:${request.name}`);
      opts.onStrictRead?.();
      const found = drafts.find((d) => d.type === request.type && d.item.name === request.name);
      return { type: request.type, name: request.name, item: found && { ...found.item, _draft: true } } as any;
    },
    async listDrafts(request: any) {
      return {
        drafts: drafts
          .filter((d) => !request?.packageId || d.packageId === request.packageId)
          .map((d) => ({ type: d.type, name: d.item.name, label: null, packageId: d.packageId, updatedAt: null, updatedBy: 'u1' })),
      } as any;
    },
    async saveMetaItem(request: any) {
      drafts.push({ type: request.type, packageId: request.packageId, item: request.item });
      return { success: true, version: 'v1', state: 'draft' } as any;
    },
    async deleteMetaItem(request: any) {
      drafts.splice(drafts.findIndex((d) => d.type === request.type && d.item.name === request.name), 1);
      return { success: true } as any;
    },
    async draftPublishJudgement() {
      calls.push('judge');
      return { refusals: [], advisories: [] };
    },
  };
  return { protocol, calls, appRequests };
}

const claimApp = { navigation: [{ id: 'nav_claim', type: 'object', label: 'Claims', objectName: 'expense_claim' }] };

afterEach(() => {
  vi.restoreAllMocks();
});

describe('[#44744] save_metadata_draft says when nothing opens what was drafted from a menu', () => {
  it('the first object of a new package: one sentence beside the verdict, which does not change', async () => {
    const { protocol, appRequests } = standIn();
    const { body, isError } = await door(protocol).save('object', 'expense_claim', { fields: { title: { type: 'text' } } });
    expect(isError).toBe(false);
    expect(Object.keys(body)).toEqual(['saved', 'verdict', 'review', 'menuAdvisory']);
    expect(body.verdict).toEqual({ publishable: true, refusals: [], advisories: [] });
    expect(body.menuAdvisory).toContain('expense_claim');
    expect(body.menuAdvisory).toContain(PKG);
    expect(body.menuAdvisory).toContain('`app`');
    expect(appRequests).toEqual([{ type: 'app', previewDrafts: true }]);
  });

  it.each([
    ['page', { type: 'home' }],
    ['page', { type: 'record' }],
    ['dashboard', {}],
    ['report', {}],
  ])('a %s that opens from a menu (%o) is asked about too', async (type, item) => {
    const { protocol } = standIn();
    expect((await door(protocol).save(type, 'spend', item)).body.menuAdvisory).toContain('spend');
  });

  it('after the `app` is drafted it is gone, for this registry without a read and for the next one after one', async () => {
    const { protocol, appRequests } = standIn();
    const first = door(protocol);
    expect((await first.save('object', 'expense_claim')).body.menuAdvisory).toBeDefined();
    expect('menuAdvisory' in (await first.save('app', 'expense_app', claimApp)).body).toBe(false);
    // An object the app does not name yet: the app is there to grow.
    expect('menuAdvisory' in (await first.save('object', 'expense_line')).body).toBe(false);
    expect(appRequests).toHaveLength(1);
    expect('menuAdvisory' in (await door(protocol).save('object', 'expense_type')).body).toBe(false);
    expect(appRequests).toHaveLength(2);
  });

  it('once the `app` draft is discarded it is back', async () => {
    const { protocol } = standIn();
    const { save, run } = door(protocol);
    await save('app', 'expense_app', claimApp);
    await run('delete_metadata_draft', { type: 'app', name: 'expense_app', package: PKG });
    expect((await save('object', 'expense_claim')).body.menuAdvisory).toContain(PKG);
  });

  it('a package with a published app, whatever its navigation names, gets none', async () => {
    const { protocol } = standIn({ apps: [{ name: 'expense_app', _packageId: PKG, navigation: [] }] });
    expect('menuAdvisory' in (await door(protocol).save('object', 'expense_claim')).body).toBe(false);
  });

  it('an item another package\'s app opens gets none, at any depth and in an area', async () => {
    const nested = [{ id: 'g', type: 'group', label: 'G', children: claimApp.navigation }];
    for (const app of [{ navigation: nested }, { navigation: [], areas: [{ id: 'a', navigation: nested }] }]) {
      const { protocol } = standIn({ apps: [{ name: 'finance', _packageId: 'com.acme.finance', ...app }] });
      expect('menuAdvisory' in (await door(protocol).save('object', 'expense_claim')).body).toBe(false);
    }
    // The control: the same app with nothing in its menu.
    const { protocol } = standIn({ apps: [{ name: 'finance', _packageId: 'com.acme.finance', navigation: [] }] });
    expect((await door(protocol).save('object', 'expense_claim')).body.menuAdvisory).toBeDefined();
  });

  it('a package whose other objects another app already opens gets none, and that app is not named', async () => {
    const { protocol } = standIn({ apps: [{ name: 'finance', _packageId: 'com.acme.finance', requiredPermissions: ['finance.access'], ...claimApp }] });
    for (const [type, name] of [['object', 'expense_type'], ['dashboard', 'expense_board']] as const) {
      const saved = await door(protocol).save(type, name);
      expect('menuAdvisory' in saved.body, name).toBe(false);
      expect(saved.text).not.toContain('finance');
    }
  });

  it('an object is its own package\'s: the longest namespace its name carries, not a shorter one it starts with', async () => {
    const { protocol } = standIn({
      apps: [{ name: 'pro', _packageId: 'com.acme.pro', navigation: [{ id: 'n', type: 'object', label: 'Audits', objectName: 'expense_pro_audit' }] }],
      packages: [...PACKAGES, installed('com.acme.pro', 'expense_pro')],
    });
    expect((await door(protocol).save('object', 'expense_claim')).body.menuAdvisory).toContain(PKG);
  });

  it('where the list cannot tell that an app opens the package, the entry in such an app is offered before a new `app`', async () => {
    // The entry names a page, and no page's name says whose it is.
    const { protocol } = standIn({ apps: [{ name: 'finance', _packageId: 'com.acme.finance', navigation: [{ id: 'n', type: 'page', label: 'Home', pageName: 'expense_home' }] }] });
    const said: string = (await door(protocol).save('object', 'expense_type')).body.menuAdvisory;
    const [entry, newApp] = [said.indexOf('add an entry'), said.indexOf('save an `app` item')];
    expect(entry).toBeGreaterThan(-1);
    expect(newApp).toBeGreaterThan(entry);
    expect(said).not.toContain('finance');
  });

  it.each([
    ['is switched off', [installed(PKG, 'expense', { enabled: false })]],
    ['declares itself a code library', [installed(PKG, 'expense', { type: 'module' })]],
    ['is not in the package list', [installed('com.acme.crm', 'crm')]],
  ])('a package that %s gets none, from a save or a list', async (_what, packages) => {
    const { protocol } = standIn({ packages });
    expect('menuAdvisory' in (await door(protocol).save('object', 'expense_claim')).body).toBe(false);
    expect('menuAdvisory' in (await door(protocol).listDrafts()).body).toBe(false);
  });

  it('reads the packages only when it is about to speak', async () => {
    const { protocol, calls } = standIn({ apps: [{ name: 'crm', _packageId: 'com.acme.crm', navigation: [] }] });
    await door(protocol).save('object', 'crm_lead', {}, 'com.acme.crm');
    await door(protocol).save('flow', 'expense_intake');
    expect(calls).not.toContain('list:package');
    expect((await door(protocol).save('object', 'expense_claim')).body.menuAdvisory).toBeDefined();
    expect(calls.filter((c) => c === 'list:package')).toHaveLength(1);
  });

  it('what no menu opens is not asked about, and no app list is read for it or for an `app`', async () => {
    const { protocol, appRequests } = standIn();
    const { save } = door(protocol);
    for (const [type, item] of [
      ['flow', {}], ['permission', {}], ['translation', {}], ['view', {}], ['object_extension', { extend: 'expense_claim' }],
      ['object', { fields: { claim: { type: 'master_detail', reference: 'expense_claim' } } }],
      ['object', { enable: { apiEnabled: false } }],
      ['page', { object: 'expense_claim' }],
      ['page', { type: 'record', object: 'expense_claim' }],
      ['app', claimApp],
    ] as const) {
      expect('menuAdvisory' in (await save(type, 'thing', item)).body, `${type} ${JSON.stringify(item)}`).toBe(false);
    }
    expect(appRequests).toEqual([]);
  });

  it('a customization pair is not told to build an app: its base\'s menu opens what it holds', async () => {
    const { protocol, appRequests } = standIn();
    expect('menuAdvisory' in (await door(protocol).save('object', 'expense_note', {}, `${PKG}.custom`)).body).toBe(false);
    expect(appRequests).toEqual([]);
  });

  it('both advisories stand when both apply', async () => {
    const { version } = createRequire(import.meta.url)('@objectstack/spec/package.json') as { version: string };
    const [major, minor] = version.split('.').map(Number);
    const { protocol } = standIn();
    const { body } = await door(protocol).save('object', 'expense_claim', {}, PKG, { clientSpecVersion: `${major}.${minor! + 1}.0` });
    expect(body.specVersionAdvisory).toContain(version);
    expect(body.menuAdvisory).toContain(PKG);
    expect(body.verdict.publishable).toBe(true);
  });

  it('an app the caller may not see silences it and is not named', async () => {
    const { protocol } = standIn({ apps: [{ name: 'secret_books', _packageId: PKG, requiredPermissions: ['finance.access'], navigation: [] }] });
    const { run, save } = door(protocol);
    // The control: the door's own list does not show this caller the app.
    expect((await run('list_metadata_items', { type: 'app' })).body.items).toEqual([]);
    const saved = await save('object', 'expense_claim');
    expect('menuAdvisory' in saved.body).toBe(false);
    expect(saved.text).not.toContain('secret_books');
  });

  it('a read that fails or answers no list says nothing, and the save stands', async () => {
    const failing = standIn();
    failing.protocol.getMetaItems = async () => { throw new Error('connection reset'); };
    const failed = door(failing.protocol);
    const saved = await failed.save('object', 'expense_claim');
    expect(saved.isError).toBe(false);
    expect(Object.keys(saved.body)).toEqual(['saved', 'verdict', 'review']);
    expect(failed.warnings).toHaveLength(1);
    expect(saved.text).not.toContain('connection reset');

    // Either list: the apps, or the packages after them.
    for (const [type, answer] of [
      ['app', async () => ({ type: 'app' })],
      ['package', async () => ({ type: 'package' })],
      ['package', async () => { throw new Error('connection reset'); }],
    ] as const) {
      const { protocol } = standIn();
      const list = protocol.getMetaItems!.bind(protocol);
      protocol.getMetaItems = (async (request: any) => (request.type === type ? answer() : list(request))) as any;
      const { isError, body } = await door(protocol).save('object', 'expense_claim');
      expect(isError).toBe(false);
      expect('menuAdvisory' in body, type).toBe(false);
    }
  });

  it('a verdict that could not be read does not take the advisory with it', async () => {
    const { protocol } = standIn();
    protocol.draftPublishJudgement = async () => { throw new Error('judge down'); };
    const { body } = await door(protocol).save('object', 'expense_claim');
    expect(body.verdict).toBeNull();
    expect(body.menuAdvisory).toContain(PKG);
  });
});

describe('[#44744] list_drafts says it once for each package', () => {
  const count = (text: string, part: string) => text.split(part).length - 1;

  it('over two packages without an app: each named once, ahead of the rows; one read of each list, after the last verdict', async () => {
    const { protocol, calls } = standIn();
    const { save } = door(protocol);
    for (const name of ['expense_claim', 'expense_type', 'expense_policy', 'expense_rate']) await save('object', name);
    await save('dashboard', 'crm_board', {}, 'com.acme.crm');
    await save('flow', 'lead_intake', {}, 'com.acme.leads');
    calls.length = 0;
    const { body } = await door(protocol).listDrafts();
    expect(Object.keys(body)).toEqual(['count', 'judged', 'menuAdvisory', 'drafts']);
    expect(count(body.menuAdvisory, PKG)).toBe(1);
    expect(count(body.menuAdvisory, 'com.acme.crm')).toBe(1);
    expect(body.menuAdvisory).not.toContain('com.acme.leads');
    expect(calls.slice(calls.lastIndexOf('judge') + 1)).toEqual(['list:app', 'list:package']);
    expect(calls.filter((c) => c === 'list:app' || c === 'list:package')).toHaveLength(2);
    expect(body.drafts.every((d: any) => d.verdict.publishable === true)).toBe(true);
  });

  it('a package with an `app` drafted or published is not named; with both settled by the list, nothing is read', async () => {
    const { protocol, calls } = standIn({ apps: [{ name: 'crm', _packageId: 'com.acme.crm', navigation: [] }] });
    const { save } = door(protocol);
    await save('object', 'expense_claim');
    await save('object', 'crm_lead', {}, 'com.acme.crm');
    expect((await door(protocol).listDrafts()).body.menuAdvisory).not.toContain('com.acme.crm');
    await save('app', 'expense_app', claimApp);
    expect('menuAdvisory' in (await door(protocol).listDrafts()).body).toBe(false);
    calls.length = 0;
    expect('menuAdvisory' in (await door(protocol).listDrafts({ package: PKG })).body).toBe(false);
    expect(calls).not.toContain('list:app');
  });

  it('one drafted item in another package\'s app is that package\'s menu', async () => {
    const { protocol } = standIn({ apps: [{ name: 'finance', _packageId: 'com.acme.finance', ...claimApp }] });
    const { save } = door(protocol);
    await save('object', 'expense_claim');
    await save('object', 'expense_type');
    expect('menuAdvisory' in (await door(protocol).listDrafts()).body).toBe(false);
  });

  it('a draft whose body the caller may not read is not considered', async () => {
    const { protocol } = standIn();
    await door(protocol).save('dashboard', 'finance_board', { requiredPermissions: ['finance.access'] });
    const { body } = await door(protocol).listDrafts();
    expect(body.drafts[0]).toMatchObject({ name: 'finance_board', verdict: null, verdictWithheld: { status: 403 } });
    expect('menuAdvisory' in body).toBe(false);
  });

  it('spends none of the verdict budget: as many verdicts start as before, and it speaks of the drafts judged', async () => {
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const tick = 5_000;
    const { protocol } = standIn({ onStrictRead: () => { now += tick; } });
    const { save } = door(protocol);
    for (let i = 0; i < 10; i += 1) await save('object', `object_${i}`);
    const listApps = protocol.getMetaItems!;
    protocol.getMetaItems = async (request) => { now += 30_000; return listApps(request); };
    const { body } = await door(protocol).listDrafts();
    expect(body.judged).toBe(LIST_DRAFTS_VERDICT_BUDGET_MS / tick);
    expect(body.menuAdvisory).toContain('object_0');
  });

  it('a read that fails says nothing, and the list stands', async () => {
    const { protocol } = standIn();
    await door(protocol).save('object', 'expense_claim');
    protocol.getMetaItems = async () => { throw new Error('connection reset'); };
    const { body, isError } = await door(protocol).listDrafts();
    expect(isError).toBe(false);
    expect(Object.keys(body)).toEqual(['count', 'judged', 'drafts']);
  });
});

describe('[#44744] over the real metadata protocol', () => {
  let cleanup: Array<() => void> = [];
  afterEach(() => {
    for (const c of cleanup.reverse()) c();
    cleanup = [];
  });

  async function realProtocol() {
    const dir = mkdtempSync(join(tmpdir(), 'os-44744-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true });
    const platform = [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject] as any[];
    await driver.initObjects(platform);
    const engine = new ObjectQL();
    engine.registerDriver(driver as any, true);
    await engine.init();
    for (const o of platform) engine.registry.registerObject(o, '@objectstack/platform-objects');
    engine.registry.installPackage({ id: PKG, name: 'Expense', version: '0.1.0', type: 'app', namespace: 'expense' } as any, 'authored');
    cleanup.push(() => { void engine.destroy(); });
    const statements: string[] = [];
    (driver as any).knex.on('query', (q: { sql: string }) => { statements.push(q.sql); });
    const impl = new ObjectStackProtocolImplementation(engine as any);
    return { engine, impl, protocol: impl as unknown as OpenAuthoringProtocol, statements };
  }

  const claim = { label: 'Claim', sharingModel: 'private', fields: { title: { type: 'text', label: 'Title' } } };
  const app = { label: 'Expense', navigation: [{ id: 'nav_claim', type: 'object', label: 'Claims', objectName: 'expense_claim' }] };

  it('the first object says it, the drafted app settles it, and so does the published one', async () => {
    const { protocol, impl } = await realProtocol();
    const first = await door(protocol).save('object', 'expense_claim', claim);
    expect(first.isError, first.text).toBe(false);
    expect(first.body.menuAdvisory).toContain('expense_claim');
    expect((await door(protocol).listDrafts({ package: PKG })).body.menuAdvisory).toContain('expense_claim');

    // The app names an object that is only a draft.
    const saved = await door(protocol).save('app', 'expense_app', app);
    expect(saved.body.verdict, saved.text).toMatchObject({ publishable: true });
    expect('menuAdvisory' in (await door(protocol).save('object', 'expense_type', { ...claim, label: 'Type' })).body).toBe(false);
    expect('menuAdvisory' in (await door(protocol).listDrafts()).body).toBe(false);

    const published = await impl.publishPackageDrafts({ packageId: PKG, actor: 'u1' } as any);
    expect((published as any).failed ?? [], JSON.stringify(published)).toEqual([]);
    expect('menuAdvisory' in (await door(protocol).save('object', 'expense_rate', { ...claim, label: 'Rate' })).body).toBe(false);
  });

  it('a change to a published item: the list is silent about it, and the save says that it needs no step', async () => {
    const { protocol, impl } = await realProtocol();
    await door(protocol).save('object', 'expense_claim', claim);
    const published = await impl.publishPackageDrafts({ packageId: PKG, actor: 'u1' } as any);
    expect((published as any).failed ?? [], JSON.stringify(published)).toEqual([]);

    const edited = { ...claim, fields: { ...claim.fields, amount: { type: 'number', label: 'Amount' } } };
    const { body, text } = await door(protocol).save('object', 'expense_claim', edited);
    // Nothing the save has read tells this from a new item, so the words do.
    expect(body.menuAdvisory, text).toContain('An edit of a published item needs neither');
    expect('menuAdvisory' in (await door(protocol).listDrafts()).body).toBe(false);

    // Beside it, a new item is named and the changed one is not.
    await door(protocol).save('object', 'expense_type', { ...claim, label: 'Type' });
    const said: string = (await door(protocol).listDrafts()).body.menuAdvisory;
    expect(said).toContain('`expense_type`');
    expect(said).not.toContain('`expense_claim`');
  });

  it('a package that is switched off gets none: its own app is not in the list, and it gets none once it is on again', async () => {
    const { protocol, impl, engine } = await realProtocol();
    await door(protocol).save('object', 'expense_claim', claim);
    await door(protocol).save('app', 'expense_app', app);
    const published = await impl.publishPackageDrafts({ packageId: PKG, actor: 'u1' } as any);
    expect((published as any).failed ?? [], JSON.stringify(published)).toEqual([]);

    engine.registry.disablePackage(PKG);
    const { items } = await impl.getMetaItems({ type: 'app', previewDrafts: true });
    expect(items).toEqual([]);
    const off = await door(protocol).save('object', 'expense_type', { ...claim, label: 'Type' });
    expect(off.isError, off.text).toBe(false);
    expect('menuAdvisory' in off.body, off.text).toBe(false);

    engine.registry.enablePackage(PKG);
    expect('menuAdvisory' in (await door(protocol).save('object', 'expense_type', { ...claim, label: 'Type' })).body).toBe(false);
    expect('menuAdvisory' in (await door(protocol).listDrafts()).body).toBe(false);
  });

  it('a new object of a package whose published object another app opens gets none, from the save or the list', async () => {
    const { protocol, impl, engine } = await realProtocol();
    await door(protocol).save('object', 'expense_claim', claim);
    await impl.publishPackageDrafts({ packageId: PKG, actor: 'u1' } as any);
    engine.registry.installPackage({ id: 'com.acme.finance', name: 'Finance', version: '1.0.0', type: 'app', scope: 'project', namespace: 'finance' } as any, 'code' as never);
    engine.registry.registerApp({ name: 'finance', label: 'Finance', navigation: app.navigation } as any, 'com.acme.finance');
    expect('menuAdvisory' in (await door(protocol).save('object', 'expense_type', { ...claim, label: 'Type' })).body).toBe(false);
    expect('menuAdvisory' in (await door(protocol).listDrafts()).body).toBe(false);
  });

  it('an entry another package contributes into its app counts', async () => {
    const { protocol, engine } = await realProtocol();
    engine.registry.installPackage({ id: 'com.acme.finance', name: 'Finance', version: '1.0.0', type: 'app', scope: 'project' } as any, 'code' as never);
    engine.registry.registerApp({ name: 'finance', label: 'Finance', navigation: [] } as any, 'com.acme.finance');
    expect((await door(protocol).save('object', 'expense_claim', claim)).body.menuAdvisory).toBeDefined();
    engine.registry.registerAppNavContribution({ app: 'finance', items: app.navigation } as any, 'com.acme.hr');
    expect('menuAdvisory' in (await door(protocol).save('object', 'expense_claim', claim)).body).toBe(false);
  });

  it('costs a save that speaks one list read of the apps and one of the packages, all on sys_metadata by type and state; an `app` save none', async () => {
    const { protocol, statements } = await realProtocol();
    const perRead: Array<{ type: string; sql: string[] }> = [];
    const list = protocol.getMetaItems!.bind(protocol);
    protocol.getMetaItems = async (request) => {
      const from = statements.length;
      const answer = await list(request);
      if (request.type === 'package' || (request.type === 'app' && request.previewDrafts)) perRead.push({ type: request.type, sql: statements.slice(from) });
      return answer;
    };
    const { save } = door(protocol);
    await save('object', 'expense_claim', claim);
    await save('object', 'expense_type', { ...claim, label: 'Type' });
    expect(perRead.map((read) => read.type)).toEqual(['app', 'package', 'app', 'package']);
    for (const { type, sql } of perRead) {
      // The published rows, and for the apps the drafts, each asked under the type's other spelling when it holds none.
      expect(sql.length, type).toBeLessThanOrEqual(type === 'app' ? 4 : 2);
      expect(sql.every((one) => one === 'select * from `sys_metadata` where `type` = ? and `state` = ?'), sql.join('\n')).toBe(true);
    }
    await save('app', 'expense_app', app);
    await save('object', 'expense_rate', { ...claim, label: 'Rate' });
    expect(perRead).toHaveLength(4);
  });
});
