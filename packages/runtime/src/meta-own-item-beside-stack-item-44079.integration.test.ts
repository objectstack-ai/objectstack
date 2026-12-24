// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44079, ADR-0150 D1/D2, ADR-0146 D2, ADR-0130 D4] A writable package's own
 * item beside an item of the same name that a STACK holds itself.
 *
 * A stack made of several packages can hold items at its own top level. They
 * register under the stack's own id, which has no package record. Package
 * `other`, of another namespace, saves its own item of such a name.
 *
 * FROM (`main` 854e8cb683, measured over this file's composition, on both
 * kernels): the save was refused `NOT_OVERRIDABLE` / 403 for every type of
 * {@link TYPES}, because the seal read a holder's namespace from its package
 * record alone and a holder with no namespace meets every package. A row saved
 * before the stack shipped the item was no longer served after a restart: the
 * read naming `other` answered the stack's item, and `other`'s list lost the
 * name. TO: the seal
 * reads the namespace the stack declares, as the install does (#43608), so
 * both items are held and served, each in its own package.
 *
 * Refused as before, and pinned here: a writer of the stack's own namespace or
 * of none; a stack that declares none; the stack's own customization package; a
 * package that depends on the stack, for a type a declared override applies
 * to; a permission set, which the install keeps refusing too; and an `action`,
 * taken out of this change ([#44079 M2]) because a stack's own action has no
 * namespace address until #44492, so a bare call of it could not move off the
 * `409` — its account follows once #44492 builds the address.
 *
 * The composition is a REAL `ObjectKernel` with the REAL `ObjectQLPlugin`, the
 * stack registered through its `manifest` service, a REAL `SqlDriver`
 * (better-sqlite3, on disk), the REAL `PackageServicePlugin` and the REAL
 * `ObjectStackProtocolImplementation`.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel, type PluginContext } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject } from '@objectstack/metadata-core';
import { PackageServicePlugin } from '@objectstack/service-package';
// Paid during collection, not inside a case's clock: the state store's
// `standalone-stack.ts` loads it lazily.
import '@objectstack/metadata';
import { getOverrideTypeClassification } from '@objectstack/spec/kernel';
import { singularToPlural } from '@objectstack/spec/shared';

type Row = Record<string, any>;

const CRM = 'com.qa.crm';
const ACCOUNT = 'crm_account';
/** The stack's own id: no package record answers it. */
const SUITE = 'com.acme.suite';
const SUITE_CORE = 'com.acme.suite.core';
/** A writable package of its own namespace, with no claim on the stack. */
const OTHER = 'com.qa.other';
const NAME = 'suite_welcome';

/**
 * Every type a package's own item is judged for (`OWN_PACKAGE_ITEM_TYPES`) and
 * the registry holds at a stack's top level: `permission` and `action` have
 * their own cases ([#44079 M2]: `action` is taken out of this change), and
 * a `job` there reaches no registry (`ARTIFACT_FIELD_TO_TYPE`,
 * `@objectstack/metadata`), so no save was refused beside one.
 */
const TYPES = [
  'skill', 'agent', 'flow', 'page', 'webhook', 'mapping', 'dataset', 'hook',
  'connector', 'app', 'analytics_cube', 'book', 'tool', 'ai_context', 'knowledge_source',
] as const;
/**
 * The types the second kernel and the refused writers are run for: each case is up to four boots, and the verdict is one for every type.
 * These are the eight the sample held before `action` was taken out of this change ([#44079 M2]), less `action`: `hook` sat at the next index and is left unsampled, as it was, so this rework adds no type to the refused-writer cases. (A rotation of `hook` into the customization-pair case shows its pair's row laid over, unlike flow/page/mapping/dataset — a gap for #44079's owner to judge, not this rework.)
 */
const SAMPLED = TYPES.slice(0, 7);
/** The types whose history doors ask which package, once two hold a name; the others answer the one row there is. */
const HISTORY_BY_PACKAGE: readonly string[] = [
  'skill', 'agent', 'flow', 'webhook', 'mapping', 'dataset', 'connector', 'tool', 'ai_context', 'knowledge_source',
];
/** The types whose delete a kernel bound to an environment refuses `403` by type, beside any package's item. */
const DELETE_SEALED_BY_TYPE: readonly string[] = ['agent', 'flow', 'webhook', 'mapping', 'hook', 'connector', 'analytics_cube'];
const KERNELS: ReadonlyArray<readonly [string, string | undefined]> = [['environment kernel', 'env_qa'], ['kernel with no environment', undefined]];

const quiet = { debug() {}, info() {}, warn() {}, error() {} };

let cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const c of cleanup.reverse()) await c();
  cleanup = [];
});

const priorHome = process.env.OS_HOME;
let home: string;
beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), 'os-44079-home-'));
  process.env.OS_HOME = home;
});
afterAll(() => {
  if (priorHome === undefined) delete process.env.OS_HOME;
  else process.env.OS_HOME = priorHome;
  rmSync(home, { recursive: true, force: true });
});

let warnSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => { warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { warnSpy.mockRestore(); });

function newDir() {
  const dir = mkdtempSync(join(tmpdir(), 'os-44079-db-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A valid body of `type`, captioned by whose it is. */
const item = (type: string, whose: string): Row => {
  const base = { name: NAME, [type === 'analytics_cube' ? 'title' : 'label']: `${whose} item` };
  switch (type) {
    case 'agent': return { ...base, role: whose, instructions: whose };
    case 'skill': return { ...base, description: whose, instructions: whose, tools: [] };
    case 'flow': return { ...base, type: 'autolaunched', status: 'active', nodes: [{ id: 'start', type: 'start', label: 'Start' }], edges: [] };
    case 'action': return { ...base, type: 'url', target: `/${whose}` };
    case 'page': return { ...base, type: 'home', regions: [] };
    case 'webhook': return { ...base, url: `https://hooks.example/${whose}`, method: 'POST', isActive: false };
    case 'mapping': return { ...base, sourceFormat: 'csv', targetObject: ACCOUNT, fieldMapping: [{ source: 'Name', target: 'name' }] };
    case 'dataset': return { ...base, object: ACCOUNT, dimensions: [{ name: 'note', label: 'Note', field: 'name', type: 'string' }], measures: [{ name: 'count', label: 'Count', aggregate: 'count' }] };
    case 'hook': return { ...base, object: ACCOUNT, events: ['beforeInsert'], body: { language: 'js', source: 'return;' } };
    case 'connector': return { ...base, type: 'api', authentication: { type: 'none' } };
    case 'app': return { ...base, navigation: [] };
    case 'analytics_cube': return { ...base, sql: ACCOUNT, measures: { n: { label: 'N', type: 'count', sql: 'id' } }, dimensions: { d: { label: 'D', type: 'string', sql: 'id' } } };
    case 'book': return { ...base, groups: [] };
    case 'tool': return { ...base, description: whose, parameters: { type: 'object', properties: {} }, binding: { type: 'action', objectName: ACCOUNT, name: 'do_it' } };
    case 'ai_context': return { ...base, object: ACCOUNT };
    case 'knowledge_source': return { ...base, source: { kind: 'object', object: ACCOUNT, content: ['name'] } };
    case 'email_template': return { ...base, locale: 'en-US', subject: whose, bodyHtml: `<p>${whose}</p>` };
    case 'permission': return { ...base, objects: {} };
    default: throw new Error(`no body for ${type}`);
  }
};

const manifestOf = (id: string, namespace: string | undefined, extra: Row = {}): Row => ({
  id, name: id.split('.').pop(), version: '1.0.0', type: 'app', ...(namespace === undefined ? {} : { namespace }), ...extra,
});

interface Composition {
  /** Bound to an environment, as a per-environment kernel is. */
  environmentId?: string;
  /** The type the stack's own top level holds {@link NAME} in; none before the stack shipped it. */
  holds?: string;
  /** The namespace the stack declares. */
  stackNamespace?: string | undefined;
  /**
   * A package laid into the registry before the stored rows are read, for a
   * manifest the install door does not take as it stands: it derives a
   * namespace for one that states none, and refuses a dependency on the
   * stack's own id, which is no installed package.
   */
  registered?: Row;
}

/** One process over the database in `dir`: crm and the stack registered from code, then the stored rows read. */
async function boot(dir: string, { environmentId, holds, registered, ...rest }: Composition) {
  const stackNamespace = 'stackNamespace' in rest ? rest.stackNamespace : 'suite';
  const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false } as any);
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.sqlite') }, useNullAsDefault: true });
  await driver.initObjects([SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject] as any[]);
  await kernel.use(new ObjectQLPlugin());
  await kernel.use({
    name: 'com.qa.composition',
    dependencies: ['com.objectstack.engine.objectql'],
    init: async (ctx: PluginContext) => {
      ctx.getService<ObjectQL>('objectql').registerDriver(driver as never, true);
      const door = ctx.getService<{ register(manifest: unknown): Promise<void> | void }>('manifest');
      await door.register(manifestOf(CRM, 'crm', {
        objects: [{ name: ACCOUNT, label: 'Account', fields: { name: { name: 'name', label: 'Name', type: 'text' } } }],
      }));
      const manifest = manifestOf(SUITE, stackNamespace);
      await door.register({
        ...manifest,
        manifest,
        packages: [{ manifest: manifestOf(SUITE_CORE, 'core') }],
        ...(holds === undefined ? {} : { [singularToPlural(holds)]: [item(holds, 'suite')] }),
      });
    },
  });
  await kernel.bootstrap();

  const engine = kernel.getService<ObjectQL>('objectql');
  const services = new Map<string, unknown>([['objectql', engine]]);
  const ctx: any = {
    logger: quiet,
    getService: (name: string) => services.get(name),
    registerService: (name: string, service: unknown) => { services.set(name, service); },
  };
  const packages = new PackageServicePlugin();
  await packages.init(ctx);
  await packages.start(ctx);
  const protocol = new ObjectStackProtocolImplementation(engine as never, () => services as any, environmentId, 'package-author') as any;
  services.set('protocol', protocol);
  if (registered !== undefined) engine.registry.installPackage(registered as never, 'authored');
  await protocol.loadMetaFromDb();

  let down = false;
  const destroy = async () => {
    if (down) return;
    down = true;
    await kernel.shutdown();
  };
  cleanup.push(destroy);
  return { engine, protocol, destroy, dir };
}
type Booted = Awaited<ReturnType<typeof boot>>;

const install = (p: Booted, id: string, namespace: string, dependencies: Row = { [CRM]: '*' }) =>
  p.protocol.installPackage({ manifest: manifestOf(id, namespace, { dependencies }) });
/** `saved`, or the refusal's `STATUS CODE`. */
const save = (p: Booted, type: string, packageId: string): Promise<string> => p.protocol
  .saveMetaItem({ type, name: NAME, item: item(type, packageId === OTHER ? 'other' : packageId), packageId })
  .then((r: any) => (r?.success === true ? 'saved' : JSON.stringify(r)), (e: any) => `${e?.status} ${e?.code}`);
/** The caption an item shows: a cube's is its `title`. */
const caption = (i: any): string | undefined => i?.label ?? i?.title;
/** What the read naming `packageId` answers: the item's `PACKAGE: LABEL`, or `STATUS CODE`. */
const read = (p: Booted, type: string, packageId: string): Promise<string> => p.protocol
  .getMetaItem({ type, name: NAME, packageId })
  .then((r: any) => `${r?.item?._packageId}: ${caption(r?.item)}`, (e: any) => `${e?.status} ${e?.code}`);
/** The items of the name `packageId`'s own list holds. */
const list = async (p: Booted, type: string, packageId: string): Promise<(string | undefined)[]> =>
  ((await p.protocol.getMetaItems({ type, packageId })).items as any[]).filter((i) => i.name === NAME).map(caption);
const storedRows = async (p: Booted): Promise<string[]> =>
  (await p.engine.find('sys_metadata', { where: { name: NAME }, context: { isSystem: true } } as never)).map((r: any) => `${r.package_id}:${r.state}`);

/** Both items of the name, each in its own package. */
async function expectBothServed(p: Booted, type: string) {
  expect({
    other: await read(p, type, OTHER), suite: await read(p, type, SUITE),
    otherList: await list(p, type, OTHER), suiteList: await list(p, type, SUITE),
  }).toEqual({
    other: `${OTHER}: other item`, suite: `${SUITE}: suite item`,
    otherList: ['other item'], suiteList: ['suite item'],
  });
}

describe('a package\'s own item beside one a stack holds at its top level (#44079)', () => {
  for (const [kernel, environmentId] of KERNELS) {
    describe(kernel, () => {
      const served = environmentId === undefined ? SAMPLED : TYPES;
      it.each(served)('%s: another namespace\'s save is stored in its own package, and both are served, also after a restart', async (type) => {
        const p = await boot(newDir(), { environmentId, holds: type });
        expect(p.engine.registry.getPackage(SUITE), 'the stack\'s own id has no package record').toBeUndefined();
        await install(p, OTHER, 'other');
        expect(await save(p, type, OTHER)).toBe('saved');
        expect(await storedRows(p)).toEqual([`${OTHER}:active`]);
        await expectBothServed(p, type);

        await p.destroy();
        const q = await boot(p.dir, { environmentId, holds: type });
        await expectBothServed(q, type);
      }, 60_000);

      it.each(served)('%s: a row saved before the stack shipped the name is still served after the restart that brings it', async (type) => {
        const p = await boot(newDir(), { environmentId });
        await install(p, OTHER, 'other');
        expect(await save(p, type, OTHER)).toBe('saved');

        await p.destroy();
        const q = await boot(p.dir, { environmentId, holds: type });
        await expectBothServed(q, type);
      }, 60_000);

      it.each(served)('%s: once both are held, a request naming no package chooses neither, and the package\'s delete removes its own', async (type) => {
        const p = await boot(newDir(), { environmentId, holds: type });
        await install(p, OTHER, 'other');
        expect(await save(p, type, OTHER)).toBe('saved');
        const answer = (request: Promise<unknown>) => request.then(() => 'accepted', (e: any) => e?.status);
        // As beside a PACKAGE that ships the name (measured): 409 names both holders.
        expect(await answer(p.protocol.getMetaItem({ type, name: NAME }))).toBe(409);
        // FROM: accepted for `skill`, `page` and `dataset`, and it removed the package's row.
        expect([403, 409]).toContain(await answer(p.protocol.deleteMetaItem({ type, name: NAME })));
        await expectBothServed(p, type);

        expect(await answer(p.protocol.deleteMetaItem({ type, name: NAME, packageId: OTHER }))).toBe('accepted');
        expect(await storedRows(p)).toEqual([]);
        expect(await read(p, type, SUITE)).toBe(`${SUITE}: suite item`);
      }, 60_000);

      /**
       * FROM (measured on both kernels, for all sixteen): the reads and
       * `/layers` answered the stack's item, the draft read the package's draft.
       * Accepted too: the history and the diff, and, for the types outside
       * {@link DELETE_SEALED_BY_TYPE}, the delete and the draft discard, which
       * removed the package's row. The rest answered `403`, as did the publish
       * and the rollback naming the package.
       */
      it.each(served)('%s: beside a row saved before the stack shipped the name, each door naming no package refuses, and the package\'s own doors reach it', async (type) => {
        const p = await boot(newDir(), { environmentId });
        await install(p, OTHER, 'other');
        const at = { type, name: NAME };
        for (const [version, mode] of [['one'], ['two'], ['three', 'draft']]) {
          await p.protocol.saveMetaItem({ ...at, item: item(type, version!), packageId: OTHER, ...(mode === undefined ? {} : { mode }) });
        }
        await p.destroy();
        const q = await boot(p.dir, { environmentId, holds: type });
        const rows = await storedRows(q);
        const answer = (request: Promise<unknown>) => request.then(() => 'accepted', (e: any) => `${e?.status} ${e?.code}`);
        const refused = '409 RESOURCE_CONFLICT';
        const removal = environmentId !== undefined && DELETE_SEALED_BY_TYPE.includes(type) ? '403 NOT_OVERRIDABLE' : refused;
        const history = HISTORY_BY_PACKAGE.includes(type) ? refused : 'accepted';
        expect({
          read: await answer(q.protocol.getMetaItem(at)),
          executionRead: await answer(q.protocol.getMetaItemForExecution(at)),
          cachedRead: await answer(q.protocol.getMetaItemCached(at)),
          draftRead: await answer(q.protocol.getMetaItem({ ...at, state: 'draft' })),
          layers: await answer(q.protocol.getMetaItemLayered(at)),
          history: await answer(q.protocol.historyMetaItem(at)),
          diff: await answer(q.protocol.diffMetaItem(at)),
          publish: await answer(q.protocol.publishMetaItem(at)),
          rollback: await answer(q.protocol.rollbackMetaItem({ ...at, toVersion: 1 })),
          discard: await answer(q.protocol.deleteMetaItem({ ...at, state: 'draft' })),
          delete: await answer(q.protocol.deleteMetaItem(at)),
          save: await answer(q.protocol.saveMetaItem({ ...at, item: item(type, 'loose') })),
        }).toEqual({
          read: refused, executionRead: refused, cachedRead: refused, draftRead: refused, layers: refused, history, diff: history,
          publish: refused, rollback: refused, discard: removal, delete: removal, save: '403 NOT_OVERRIDABLE',
        });
        expect(await storedRows(q)).toEqual(rows);

        expect(await answer(q.protocol.publishMetaItem({ ...at, packageId: OTHER }))).toBe('accepted');
        expect(await read(q, type, OTHER)).toBe(`${OTHER}: three item`);
        expect(await answer(q.protocol.rollbackMetaItem({ ...at, packageId: OTHER, toVersion: 1 }))).toBe('accepted');
        expect(await read(q, type, OTHER)).toBe(`${OTHER}: one item`);
        expect(await read(q, type, SUITE)).toBe(`${SUITE}: suite item`);
      }, 60_000);

      it('email_template: its saves were never refused, and every answer beside the stack\'s item stays', async () => {
        const type = 'email_template';
        const p = await boot(newDir(), { environmentId, holds: type });
        await install(p, OTHER, 'other');
        expect(await save(p, type, OTHER)).toBe('saved');
        expect(await read(p, type, OTHER)).toBe(`${OTHER}: other item`);
        expect(await read(p, type, SUITE)).toBe(`${SUITE}: suite item`);
        expect((await p.protocol.getMetaItem({ type, name: NAME })).item?._packageId).toBe(SUITE);
      }, 60_000);

      /**
       * A writer the verdict does not reach as an own item: its save beside the
       * stack's item is refused, and its row saved before the stack shipped the
       * name is no item of the writer's after the restart: the one item of the
       * name is the stack's. `served` is that item's label.
       */
      const expectRefusedAndDeclined = async (type: string, writer: Row, composition: Composition = {}, viaInstall = false, served = 'suite item') => {
        const compose = (more: Composition): Composition => ({ environmentId, ...composition, ...(viaInstall ? {} : { registered: writer }), ...more });
        const beside = await boot(newDir(), compose({ holds: type }));
        if (viaInstall) await beside.protocol.installPackage({ manifest: writer });
        expect(beside.engine.registry.getPackage(writer.id)?.manifest?.namespace, 'the installed writer').toBe(writer.namespace);
        expect(await save(beside, type, writer.id)).toBe('403 NOT_OVERRIDABLE');
        expect(await storedRows(beside)).toEqual([]);
        expect(await read(beside, type, SUITE)).toBe(`${SUITE}: suite item`);
        await beside.destroy();

        const before = await boot(newDir(), compose({}));
        if (viaInstall) await before.protocol.installPackage({ manifest: writer });
        expect(await save(before, type, writer.id)).toBe('saved');
        await before.destroy();
        const after = await boot(before.dir, compose({ holds: type }));
        expect(after.engine.registry.getPackage(writer.id)?.manifest?.namespace, 'the writer after the restart').toBe(writer.namespace);
        expect(await storedRows(after)).toEqual([`${writer.id}:active`]);
        expect(await read(after, type, writer.id)).toBe(`${SUITE}: ${served}`);
        expect(await list(after, type, writer.id)).toEqual([]);
        expect(await read(after, type, SUITE)).toBe(`${SUITE}: ${served}`);
      };
      const onCrm = { dependencies: { [CRM]: '*' } };
      const onSuite = { dependencies: { [CRM]: '*', [SUITE]: '*' } };

      it.each(SAMPLED)('%s: a package of the stack\'s own namespace is refused, its earlier row declined', async (type) => {
        await expectRefusedAndDeclined(type, manifestOf('com.qa.suite-two', 'suite', onCrm), {}, true);
      }, 60_000);

      it.each(SAMPLED)('%s: a package with no namespace is refused, its earlier row declined', async (type) => {
        await expectRefusedAndDeclined(type, manifestOf('com.qa.nons', undefined, onCrm));
      }, 60_000);

      it.each(SAMPLED)('%s: beside a stack that declares no namespace, a package of another one is refused, its earlier row declined', async (type) => {
        await expectRefusedAndDeclined(type, manifestOf(OTHER, 'other', onCrm), { stackNamespace: undefined }, true);
      }, 60_000);

      it.each(SAMPLED)('%s: the stack\'s own customization package is refused, its earlier row stays no item of its own', async (type) => {
        const pair = `${SUITE}.custom`;
        // A customization's row of these types is laid over the item it customizes (measured FROM and TO).
        const laidOver = ['skill', 'agent', 'webhook'].includes(type);
        await expectRefusedAndDeclined(type, manifestOf(pair, 'suitex', onSuite), {}, false, laidOver ? `${pair} item` : 'suite item');
      }, 60_000);

      it.each(SAMPLED.filter((type) => getOverrideTypeClassification(type)?.disposition === 'overridable'))('%s: a package that depends on the stack is refused, its earlier row declined', async (type) => {
        await expectRefusedAndDeclined(type, manifestOf('com.qa.dependent', 'dependent', onSuite));
      }, 60_000);

      it('permission: another namespace\'s set of the stack\'s own name stays refused, as the install refuses it', async () => {
        const p = await boot(newDir(), { environmentId, holds: 'permission' });
        await install(p, OTHER, 'other');
        expect(await save(p, 'permission', OTHER)).toBe('403 NOT_OVERRIDABLE');
        expect(await storedRows(p)).toEqual([]);
      }, 60_000);

      // [#44079 M2] `action` is taken out of this change. For every other type
      // of another namespace OTHER's save beside the stack's is accepted and
      // both are served; an action keeps today's refusal, as `permission` does,
      // and a row saved before the stack shipped the name stays declined after
      // the restart. A stack's own action has no namespace address until #44492,
      // so a bare call of it could not move off the 409 the change would add.
      it('action: another namespace\'s save of the stack\'s own name stays refused, as permission does (no address until #44492)', async () => {
        await expectRefusedAndDeclined('action', manifestOf(OTHER, 'other', onCrm), {}, true);
      }, 60_000);
    });
  }
});
