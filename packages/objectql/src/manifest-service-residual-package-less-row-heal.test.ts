// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40984, ruling 7626610023 (A)] A multi-package stack's RESIDUAL (top-level
 * items no package body declares, held under the stack's own `manifest.id`)
 * is announced to the registry's install listeners as each package body is,
 * so an item it ships under a name another package already holds changes what
 * a package-less stored row answers at once, as a restart answers it.
 *
 * FROM (origin/main 903cdb8e, measured before the fix): the `manifest` service
 * registers the residual straight through the registry's verbs, after the last
 * body's announcement. A package-less row laid while A alone held its name
 * kept A's envelope, so A's slot, A's scoped list and the bare name answered
 * the environment's row as A's own: until the next list read of the type, and
 * on a kernel with an environment, whose list read lays nothing into the
 * registry, until the next restart.
 *
 * ## What each pin is for
 *
 *  - Per type and per kernel: after the stack registers, with no read in
 *    between, the three registry readers, A's scoped list and the by-name reads
 *    equal a restart's.
 *    `view` is a CONTROL there, green before the fix too: the relay the
 *    bodies' announcements start (#42183) reads the store after the event,
 *    when the residual is already in.
 *  - The residual as the name's one holder: beside no other package (`doc` and
 *    its sealed siblings), and after the one other holder left (the types whose
 *    package-less row is the one holder's customization).
 *  - The announcement itself: once per body and once for the residual, last,
 *    with the residual's item in its slot and its origin recorded.
 *  - CONTROL: a stack with no residual announces its bodies alone.
 *  - A refused stack announces no residual, and leaves A's customization the
 *    very entry it was.
 *  - A composed stack, whose own id names one of its bodies: uninstalling that
 *    package takes the residual with it and hands the row back to A.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { assertEngineFindOnePredicate } from '@objectstack/metadata-core';
import type { ObjectQL } from './engine.js';
import { ObjectQLPlugin } from './plugin.js';

type ManifestService = { register(m: unknown): void | Promise<void> };
type Row = Record<string, unknown>;

const A = 'com.acme.alpha';
const SUITE = 'com.acme.suite';
const CORE = 'com.acme.suite.core';
const ADDON = 'com.acme.suite.addon';

const KEY_OF: Record<string, string> = {
  email_template: 'emailTemplates', dashboard: 'dashboards', report: 'reports', doc: 'docs', view: 'views',
};
const TYPES = Object.keys(KEY_OF);
/** `doc`'s sealed siblings (ADR-0131 D6): beside a package that ships the name, no read serves a package-less row. */
const SEALED_KEY_OF: Record<string, string> = { app: 'apps', page: 'pages', dataset: 'datasets', book: 'books', mapping: 'mappings' };
const keyOf = (type: string) => (KEY_OF[type] ?? SEALED_KEY_OF[type])!;
const NAME = 'welcome';

const list = (label: string) => ({
  label, type: 'grid', data: { provider: 'object', object: NAME }, columns: [{ field: 'name' }],
});

/** An item of `type` named {@link NAME}: a view is a container of that object's lists. */
const item = (type: string, label: string): Row => {
  if (type === 'email_template') return { name: NAME, label, locale: 'en-US', subject: 's', bodyHtml: '<p>x</p>' };
  if (type === 'doc') return { name: NAME, label, content: '# x' };
  if (type === 'view') return { name: NAME, list: list(label), listViews: { all: list(`${label} all`) } };
  if (type === 'app') return { name: NAME, label, navigation: [] };
  if (type === 'page') return { name: NAME, label, type: 'app', regions: [] };
  if (type === 'dataset') return { name: NAME, label, object: NAME, dimensions: [], measures: [{ name: 'n', aggregate: 'count' }] };
  if (type === 'book') return { name: NAME, label, groups: [] };
  if (type === 'mapping') return { name: NAME, label, targetObject: NAME, fieldMapping: [{ source: 'a', target: 'name', transform: 'none' }] };
  return { name: NAME, label };
};

const storedRow = (type: string): Row => ({
  id: `${type}_env`, type, name: NAME, state: 'active', package_id: null,
  bundle_member: type === 'email_template' ? 'en-US' : null, metadata: JSON.stringify(item(type, 'env row')),
});

/** The package that holds the name first. */
const alpha = (type: string) => ({
  id: A, name: 'alpha', version: '1.0.0', type: 'app', namespace: 'alpha', [keyOf(type)]: [item(type, 'alpha own')],
});

/** Two packages shipping nothing of the name, and `top` on the top level: the residual, under `id`. */
const stack = (top: Row, id = SUITE) => ({
  id, name: 'suite', version: '1.0.0', type: 'app', namespace: 'suite', ...top,
  packages: [
    { manifest: { id: CORE, name: 'suite_core', version: '1.0.0', type: 'app', namespace: 'suite' } },
    { manifest: { id: ADDON, name: 'suite_addon', version: '1.0.0', type: 'module', namespace: 'suite', dependencies: { [CORE]: '^1.0.0' } } },
  ],
});
/**
 * The stack whose residual ships the name. An email template's is held under
 * the id of the stack's first body: the registry reads a holder's namespace
 * from its package record, a residual's own id has none, and a late email
 * template of a holder with no namespace is refused beside any other holder.
 */
const holderOf = (type: string) => (type === 'email_template' ? CORE : SUITE);
const residualOf = (type: string, id = holderOf(type)) => stack({ [keyOf(type)]: [item(type, 'suite own')] }, id);

const kernels: ObjectKernel[] = [];

afterEach(async () => {
  for (const kernel of kernels.splice(0)) await kernel.shutdown();
  vi.restoreAllMocks();
});

/** A kernel over the stored `rows`, with `artifacts` registered at boot as `AppPlugin` registers them. */
async function boot(rows: Row[], artifacts: unknown[], environmentId?: string) {
  const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
  kernels.push(kernel);
  await kernel.use(new ObjectQLPlugin());
  await kernel.use({
    name: 'test.residual-row-heal.artifacts',
    dependencies: ['com.objectstack.engine.objectql'],
    init: async (ctx: PluginContext) => {
      for (const artifact of artifacts) await ctx.getService<ManifestService>('manifest').register(artifact);
    },
  } as Plugin);
  await kernel.bootstrap();
  const ql = kernel.getService<ObjectQL>('objectql');
  const registry = ql.registry;
  const matches = (row: Row, where: Row | undefined) => Object.entries(where ?? {}).every(([k, v]) => {
    if (k.startsWith('$')) throw new Error(`engine double: logical operator ${k} is not implemented`);
    if (v !== null && typeof v === 'object') {
      const wanted = (v as { $in?: unknown }).$in;
      if (Object.keys(v).length !== 1 || !Array.isArray(wanted)) throw new Error('engine double: only $in is implemented');
      return wanted.includes(row[k]);
    }
    return (row[k] ?? null) === v;
  });
  const engine = {
    registry,
    find: vi.fn(async (object: string, opts?: { where?: Row }) => (object === 'sys_metadata' ? rows.filter((r) => matches(r, opts?.where)) : [])),
    findOne: vi.fn(async (object: string, opts?: { where?: Row }) => {
      assertEngineFindOnePredicate(object, opts as never);
      return rows.find((r) => matches(r, opts?.where)) ?? null;
    }),
    insert: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    count: vi.fn().mockResolvedValue(0),
    aggregate: vi.fn().mockResolvedValue([]),
  };
  const protocol = new ObjectStackProtocolImplementation(engine as never, undefined, environmentId);
  // A kernel with an environment lays the stored rows once, at boot; the other one at each list read.
  const hydrate = async (type: string): Promise<void> => {
    await (environmentId === undefined ? protocol.getMetaItems({ type } as never) : protocol.loadMetaFromDb());
    await settle();
  };
  return { protocol, ql, registry, hydrate, register: (m: unknown) => kernel.getService<ManifestService>('manifest').register(m) };
}

/** The view relay reads the store after the event. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

/** What the bare name, each holder's slot and each holder's scoped list answer, a view's own list included. */
function answers({ registry }: { registry: ObjectQL['registry'] }, type: string) {
  const said = (entry: unknown) => {
    const e = entry as (Row & { list?: Row }) | undefined;
    return e && { label: e.list?.label ?? e.label, _packageId: e._packageId, _provenance: e._provenance };
  };
  const member = type === 'email_template' ? 'en-US' : undefined;
  const names = type === 'view' ? [NAME, `${NAME}.default`, `${NAME}.all`] : [NAME];
  return names.map((name) => ({
    name,
    bare: said(registry.getItem(type, name, undefined, member)),
    held: [A, SUITE, CORE].map((id) => ({
      id,
      slot: said(registry.getPackageScopedItem(type, name, id)),
      list: (registry.listItems(type, id) as Row[]).filter((i) => i.name === name).map(said),
    })),
  }));
}

/** What the bare name and the slots of A and of the residual's holder answer, by label: a view's under its default list's name. */
function labels(p: { registry: ObjectQL['registry'] }, type: string, holder: string) {
  const of = answers(p, type).find((a) => a.name === (type === 'view' ? `${NAME}.default` : NAME))!;
  const slot = (id: string) => of.held.find((h) => h.id === id)!.slot?.label;
  return { bare: of.bare?.label, A: slot(A), holder: slot(holder) };
}
/** While A alone holds the name, the row is A's customization; a `doc` row is A's unserved leftover (ADR-0131 D6). */
const aloneLabels = (type: string) => (type === 'doc'
  ? { bare: 'alpha own', A: 'alpha own', holder: undefined }
  : { bare: 'env row', A: 'env row', holder: undefined });

/** The metadata doors' own reads: the list scoped to A, and the item by name, bare and at A (a refusal by its code). */
async function doorReads({ protocol }: { protocol: ObjectStackProtocolImplementation }, type: string) {
  const said = (i: Row & { list?: Row }) => i.list?.label ?? i.label;
  const scoped = await protocol.getMetaItems({ type, packageId: A } as never) as { items: Row[] };
  const byName = (at: { packageId?: string }) => (protocol.getMetaItem({ type, name: NAME, ...at } as never) as Promise<{ item: Row }>)
    .then((served) => said(served.item), (err: { code?: string }) => err.code);
  return { listOfA: scoped.items.filter((i) => i.name === NAME).map(said), bare: await byName({}), atA: await byName({ packageId: A }) };
}

describe('[#40984] a stack\'s residual arrives under a name another package holds: the package-less stored row answers what a restart answers, with no read in between', () => {
  for (const [kernel, environmentId] of [['a kernel whose list read lays stored rows', undefined], ['a kernel with an environment', 'env_1']] as const) {
    for (const type of TYPES) {
      it(`${type}, ${kernel}`, async () => {
        const rows = [storedRow(type)];
        const p = await boot(rows, [alpha(type)], environmentId);
        await p.hydrate(type);
        expect(labels(p, type, holderOf(type)), 'A alone').toEqual(aloneLabels(type));

        await p.register(residualOf(type));
        await settle();
        const after = answers(p, type);

        const fresh = await boot(rows, [alpha(type), residualOf(type)], environmentId);
        await fresh.hydrate(type);
        expect(after).toEqual(answers(fresh, type));
        // Literals, so a change that moves both readings together is red. With
        // two holders a view's list name answers the first one's own list.
        expect(labels(p, type, holderOf(type)), 'the residual arrived').toEqual({
          bare: type === 'view' ? 'alpha own' : 'env row', A: 'alpha own', holder: 'suite own',
        });
        // …and at the metadata doors, read last: a list read lays rows itself.
        const doors = await doorReads(p, type);
        expect(doors).toEqual(await doorReads(fresh, type));
        if (type !== 'view') expect(doors).toMatchObject({ listOfA: ['alpha own'], bare: type === 'email_template' ? 'RESOURCE_CONFLICT' : 'env row' });
      });
    }
  }

  // No other package holds the name: the residual is its one holder.
  for (const [kernel, environmentId] of [['a kernel whose list read lays stored rows', undefined], ['a kernel with an environment', 'env_1']] as const) {
    for (const type of ['doc', ...Object.keys(SEALED_KEY_OF)]) {
      it(`${type}, a stored row of a name nothing shipped until the residual, ${kernel}: the bare name and the read by name answer the residual's own (FROM: the stored row)`, async () => {
        const rows = [storedRow(type)];
        const p = await boot(rows, [], environmentId);
        await p.hydrate(type);
        expect([labels(p, type, SUITE).bare, (await doorReads(p, type)).bare], 'nothing ships the name').toEqual(['env row', 'env row']);

        await p.register(residualOf(type));
        const fresh = await boot(rows, [residualOf(type)], environmentId);
        await fresh.hydrate(type);
        expect(answers(p, type)).toEqual(answers(fresh, type));
        expect([labels(p, type, SUITE).bare, (await doorReads(p, type)).bare]).toEqual(['suite own', 'suite own']);
      });
    }
  }

  for (const type of ['email_template', 'dashboard', 'report']) {
    for (const gone of ['uninstalled', 'disabled'] as const) {
      it(`${type}, a stored row whose one holder was ${gone} before the residual arrived: the bare name wears the residual's envelope`, async () => {
        const rows = [storedRow(type)];
        const leave = (at: { registry: ObjectQL['registry'] }) => (gone === 'uninstalled' ? at.registry.uninstallPackage(A) : at.registry.disablePackage(A));
        const p = await boot(rows, [alpha(type)]);
        await p.hydrate(type);
        leave(p);
        await p.register(residualOf(type));

        const fresh = await boot(rows, [alpha(type), residualOf(type)]);
        leave(fresh);
        await fresh.hydrate(type);
        const bare = answers(p, type)[0]!.bare;
        expect(bare).toEqual(answers(fresh, type)[0]!.bare);
        expect(bare).toEqual({ label: 'env row', _packageId: holderOf(type), _provenance: 'package' });
      });
    }
  }

  it('the residual is announced once, after every body, with its item in the slot and its origin recorded', async () => {
    const p = await boot([], []);
    const told: unknown[] = [];
    p.registry.onPackageInstalled((id) => {
      told.push([id, (p.registry.getPackageScopedItem('dashboard', NAME, SUITE) as Row | undefined)?.label, p.ql.residualOwnerSource(SUITE)]);
    });
    await p.register(residualOf('dashboard'));
    expect(told).toEqual([[CORE, undefined, undefined], [ADDON, undefined, undefined], [SUITE, 'suite own', 'code']]);
  });

  it('CONTROL: a stack with no residual announces its bodies alone', async () => {
    const p = await boot([], []);
    const told: string[] = [];
    p.registry.onPackageInstalled((id) => { told.push(id); });
    await p.register(stack({}));
    expect(told).toEqual([CORE, ADDON]);
  });

  it('a refused stack announces no residual, and A\'s customization stays the very entry it was; the corrected stack is announced', async () => {
    const p = await boot([storedRow('dashboard')], [alpha('dashboard')]);
    await p.hydrate('dashboard');
    const held = p.registry.getItem('dashboard', NAME);
    const told: string[] = [];
    p.registry.onPackageInstalled((id) => { told.push(id); });

    // Refused by the residual itself, after both bodies registered.
    const refused = { ...residualOf('dashboard'), views: [{ name: 'suite_view', viewKind: 'list', config: {} }] };
    await expect((async () => p.register(refused))()).rejects.toThrow();
    expect(told, 'the bodies registered before the refusal').toEqual([CORE, ADDON]);
    expect(p.registry.getPackage(CORE), 'the refused stack is taken back').toBeUndefined();
    expect(p.registry.getItem('dashboard', NAME)).toBe(held);

    await p.register(residualOf('dashboard'));
    expect(told.slice(2)).toEqual([CORE, ADDON, SUITE]);
    expect(p.registry.getItem('dashboard', NAME)).not.toBe(held);
  });

  for (const type of TYPES) {
    it(`${type}: a stack whose own id names one of its bodies, then that package uninstalled: the row answers what it answered beside A alone, as after a restart without it`, async () => {
      const rows = [storedRow(type)];
      const p = await boot(rows, [alpha(type)]);
      await p.hydrate(type);
      await p.register(residualOf(type, CORE));
      await settle();
      expect(labels(p, type, CORE), 'both held').toMatchObject({ A: 'alpha own', holder: 'suite own' });
      p.registry.uninstallPackage(CORE);
      await settle();

      const fresh = await boot(rows, [alpha(type)]);
      await fresh.hydrate(type);
      expect(answers(p, type)).toEqual(answers(fresh, type));
      expect(labels(p, type, CORE)).toEqual(aloneLabels(type));
    });
  }
});
