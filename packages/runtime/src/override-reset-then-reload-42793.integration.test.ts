// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#42793] After an override of a packaged item is saved and reset, a later
// artifact reload reaches every reader, as it does when no override was ever
// saved.
//
// THE DEFECT. A customization pair's override (`<package>.custom`) of a
// dashboard, page, report, email template, dataset or app is served from its
// stored row and never enters the SchemaRegistry (`declinesBorrowedEnvelope`,
// `protocol-package-bindings.ts`). The reset's heal
// (`restoreArtifactRegistryView`, `@objectstack/metadata-protocol`) read "no
// shadow lifted" as "the registry holds no packaged artifact", and registered
// the metadata service's body under the plain name. The packaged entry stood
// beside it all along. A reload re-registers the packaged entry alone, and
// every registry reader answers the plain name first, so the list and its
// execution face (what the email render door and the mail sent read) kept the
// body of the reset until a restart, while the by-name read served the edit.
//
// Measured before the fix on this rig, v1 at boot and v2 reloaded after a save
// and reset: email_template, dashboard, page, report, dataset and app listed v1
// and served v2 by name. `flow` and `action` register their override, so the
// heal lifted it and they were right; so was a `view` container. They are the
// controls here.
//
// The composition is the one `os dev` serves, and the reload is the artifact
// door's own (see `standalone-stack-artifact-reload-registry-refresh.test.ts`,
// whose rig this follows). It lives in this package because the heal's own
// cannot import the real registry, which depends on it.

import { describe, it, expect, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { MetadataManager } from '@objectstack/metadata';
import type { ObjectQL } from '@objectstack/objectql';
import { Runtime } from './runtime.js';
import { createStandaloneStack } from './standalone-stack.js';

// [#10126] Pay the first transform of the dist-resolved workspace deps the
// boot reaches through a dynamic `import()` at MODULE LOAD, never inside a
// clocked `it` (`scripts/check-test-source-alias.mjs`).
import '@objectstack/metadata';
import '@objectstack/objectql';
import '@objectstack/service-datasource';

const BOOT_TIMEOUT = 90_000;
const PACKAGE_ID = 'com.test.reset-reload';
/** The package's customization pair (ADR-0146 D3), where an environment's override is saved. */
const PAIR = `${PACKAGE_ID}.custom`;

interface Probe {
  readonly type: string;
  readonly collection: string;
  readonly name: string;
  /** The item with `v` as its label. */
  readonly body: (v: string) => Record<string, unknown>;
}

const GRID = { type: 'grid', columns: ['title'], data: { provider: 'object', object: 'rr_note' } };

/** The types whose pair override stays out of the registry: each was wrong before the fix. */
const ROW_SERVED: readonly Probe[] = [
  {
    type: 'email_template', collection: 'emailTemplates', name: 'rr_mail',
    body: (v) => ({ name: 'rr_mail', label: v, locale: 'en-US', subject: `Subject ${v}`, bodyHtml: `<p>${v}</p>` }),
  },
  { type: 'dashboard', collection: 'dashboards', name: 'rr_dash', body: (v) => ({ name: 'rr_dash', label: v, widgets: [] }) },
  { type: 'page', collection: 'pages', name: 'rr_page', body: (v) => ({ name: 'rr_page', label: v, type: 'app', regions: [] }) },
  {
    type: 'report', collection: 'reports', name: 'rr_report',
    body: (v) => ({ name: 'rr_report', label: v, type: 'summary', dataset: 'rr_dataset', rows: ['title'], values: ['row_count'] }),
  },
  {
    type: 'dataset', collection: 'datasets', name: 'rr_dataset',
    body: (v) => ({
      name: 'rr_dataset', label: v, object: 'rr_note',
      dimensions: [{ name: 'title', label: 'Title', field: 'title' }],
      measures: [{ name: 'row_count', label: 'Rows', aggregate: 'count' }],
    }),
  },
  { type: 'app', collection: 'apps', name: 'rr_app', body: (v) => ({ name: 'rr_app', label: v, navigation: [] }) },
];

/** The types whose pair override registers, so the heal lifts it: right before the fix, and after. */
const REGISTERED: readonly Probe[] = [
  {
    type: 'flow', collection: 'flows', name: 'rr_flow',
    body: (v) => ({
      name: 'rr_flow', label: v, type: 'autolaunched',
      nodes: [{ id: 'start', type: 'start', label: 'Start' }, { id: 'end', type: 'end', label: 'End' }],
      edges: [{ id: 'e1', source: 'start', target: 'end' }],
    }),
  },
  { type: 'action', collection: 'actions', name: 'rr_action', body: (v) => ({ name: 'rr_action', label: v, type: 'url', target: 'https://example.com' }) },
];

const PROBES = [...ROW_SERVED, ...REGISTERED];

/** A view container, and the view it expands to. */
const container = (v: string) => ({ name: 'rr_note', object: 'rr_note', label: v, list: { label: v, ...GRID } });

const artifact = (v: string) => ({
  manifest: { id: PACKAGE_ID, name: 'reset_reload', type: 'app', version: '1.0.0', namespace: 'rr' },
  objects: [{ name: 'rr_note', label: 'Note', fields: { title: { type: 'text', label: 'Title' } } }],
  views: [container(v)],
  ...Object.fromEntries(PROBES.map((p) => [p.collection, [p.body(v)]])),
});

const labels = (res: any, name: string): unknown[] => (res?.items ?? []).filter((i: any) => i?.name === name).map((i: any) => i.label);

describe('[#42793] a reload after an override was saved and reset reaches every reader', () => {
  const dirs: string[] = [];
  const kernels: any[] = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const k of kernels.splice(0)) {
      try { await k.shutdown(); } catch { /* noop */ }
    }
    for (const d of dirs.splice(0)) {
      try { rmSync(d, { recursive: true, force: true }); } catch { /* noop */ }
    }
  });

  async function boot() {
    const dir = mkdtempSync(join(tmpdir(), 'os-reset-reload-'));
    dirs.push(dir);
    const artifactPath = join(dir, 'objectstack.json');
    writeFileSync(artifactPath, JSON.stringify(artifact('v1')), 'utf-8');
    const stack = await createStandaloneStack({
      artifactPath, projectRoot: dir, databaseUrl: ':memory:', skipSeedData: true, runPlatformMigrations: false,
    });
    let pluginCtx: any;
    const kernel = new Runtime({ cluster: false }).getKernel();
    kernels.push(kernel);
    for (const p of stack.plugins) await kernel.use(p as any);
    await kernel.use({ name: 'test.context-probe', version: '0.0.0', init: async (ctx: any) => { pluginCtx = ctx; } } as any);
    await kernel.bootstrap();
    const door: any = stack.plugins.find((p: any) => typeof p?._reloadAndAnnounce === 'function');
    expect(door, 'the stack composes the artifact door').toBeDefined();
    const protocol = kernel.getService('protocol') as any;
    await protocol.ensureCustomizationPackage({ basePackageId: PACKAGE_ID });
    const { registry } = kernel.getService<ObjectQL>('objectql');
    const collections = (registry as unknown as { metadata: Map<string, Map<string, { label?: string }>> }).metadata;
    return {
      protocol,
      metadata: kernel.getService<MetadataManager>('metadata'),
      reload: async (v: string) => {
        writeFileSync(artifactPath, JSON.stringify(artifact(v)), 'utf-8');
        await door._reloadAndAnnounce(pluginCtx, { path: artifactPath }, [artifactPath]);
      },
      /** Every slot the registry holds for the given types, with the label it holds there. */
      slots: (types: readonly string[]) => Object.fromEntries(types.map((type) => [
        type, [...(collections.get(type)?.entries() ?? [])].map(([key, item]) => [key, item?.label]).sort(),
      ])),
      /** One item on the list, on the list's execution face and by name. */
      read: async (type: string, name: string) => ({
        list: labels(await protocol.getMetaItems({ type }), name),
        execution: labels(await protocol.getMetaItemsForExecution({ type }), name),
        byName: (await protocol.getMetaItem({ type, name }))?.item?.label,
      }),
    };
  }

  const served = (v: string) => ({ list: [v], execution: [v], byName: v });
  const saveIntoPair = (protocol: any, p: Probe, v: string) => protocol.saveMetaItem({
    type: p.type, name: p.name, packageId: PAIR, item: { ...p.body(v), overrides: { package: PACKAGE_ID, basedOn: '1.0.0' } },
  });
  const resetPair = (protocol: any, p: Probe) => protocol.deleteMetaItem({ type: p.type, name: p.name, packageId: PAIR });

  it('a pair\'s override, saved and reset twice, leaves the registry as it was, and each reload is what the list, its execution face and the by-name read serve', async () => {
    const h = await boot();
    const types = PROBES.map((p) => p.type);
    const readAll = async () => Object.fromEntries(await Promise.all(PROBES.map(async (p) => [p.type, await h.read(p.type, p.name)])));
    const everywhere = (v: string) => Object.fromEntries(types.map((type) => [type, served(v)]));

    // Positive control: the boot itself agrees everywhere, with one item each.
    expect(await readAll()).toEqual(everywhere('v1'));

    for (const [before, after] of [['v1', 'v2'], ['v2', 'v3']]) {
      const untouched = h.slots(types);
      for (const p of PROBES) await saveIntoPair(h.protocol, p, 'saved');
      expect(await readAll()).toEqual(everywhere('saved'));

      for (const p of PROBES) expect(await resetPair(h.protocol, p)).toMatchObject({ success: true, reset: true });
      expect(await readAll()).toEqual(everywhere(before));
      // The registry holds what it held before the save, and nothing beside it.
      expect(h.slots(types)).toEqual(untouched);

      await h.reload(after);
      expect(await readAll()).toEqual(everywhere(after));
    }
  }, BOOT_TIMEOUT);

  it('a view container and the view it expands to: saved, reset and reloaded, both serve the reload', async () => {
    const h = await boot();
    const views = async () => ({ container: (await h.protocol.getMetaItem({ type: 'view', name: 'rr_note' }))?.item?.label, expansion: await h.read('view', 'rr_note.default') });
    const untouched = h.slots(['view']);
    expect(await views()).toEqual({ container: 'v1', expansion: served('v1') });

    await h.protocol.saveMetaItem({ type: 'view', name: 'rr_note', item: container('saved') });
    expect(await views()).toEqual({ container: 'saved', expansion: served('saved') });
    await h.protocol.deleteMetaItem({ type: 'view', name: 'rr_note' });
    expect(h.slots(['view'])).toEqual(untouched);

    await h.reload('v2');
    expect(await views()).toEqual({ container: 'v2', expansion: served('v2') });
  }, BOOT_TIMEOUT);

  it('a view item overridden from the pair: the reset registers no copy of it, and the reload is what every read serves', async () => {
    const h = await boot();
    const untouched = h.slots(['view']);
    await h.protocol.saveMetaItem({
      type: 'view', name: 'rr_note.default', packageId: PAIR,
      item: {
        name: 'rr_note.default', object: 'rr_note', viewKind: 'list', label: 'saved', config: { ...GRID, label: 'saved' },
        overrides: { package: PACKAGE_ID, basedOn: '1.0.0' },
      },
    });
    expect((await h.read('view', 'rr_note.default')).byName).toBe('saved');
    await h.protocol.deleteMetaItem({ type: 'view', name: 'rr_note.default', packageId: PAIR });
    expect(h.slots(['view'])).toEqual(untouched);

    await h.reload('v2');
    expect(await h.read('view', 'rr_note.default')).toEqual(served('v2'));
  }, BOOT_TIMEOUT);

  // An item the metadata service holds for the package and the registry does
  // not: the case the heal registers a baseline for. That baseline carries the
  // package's stamp in the plain slot, so the artifact lookup answers it as if
  // it were a packaged entry, and the hydrator then declines the next override
  // of a view because of it. It is not one: a later reset must still replace it.
  describe('an item the registry holds no packaged entry of', () => {
    const NAME = 'rr_note.service_only';
    const item = (v: string) => ({ name: NAME, object: 'rr_note', viewKind: 'list', label: v, config: { ...GRID, label: v } });

    async function bootServiceOnly() {
      const h = await boot();
      const ship = (v: string) => h.metadata.register('view', NAME, { ...item(v), _packageId: PACKAGE_ID, _provenance: 'package' }, { notify: false });
      const save = (v: string, declared: Record<string, unknown> = {}) => h.protocol.saveMetaItem({ type: 'view', name: NAME, packageId: PAIR, item: { ...item(v), ...declared } });
      const reset = () => h.protocol.deleteMetaItem({ type: 'view', name: NAME, packageId: PAIR });
      const entry = () => h.slots(['view']).view!.filter(([key]) => String(key).includes(NAME));
      await ship('service v1');
      expect(entry()).toEqual([]);
      return { ...h, ship, save, reset, entry };
    }

    it('each reset registers the service\'s current baseline in the plain slot', async () => {
      const h = await bootServiceOnly();
      await h.save('saved 1');
      expect(h.entry()).toEqual([[NAME, 'saved 1']]);
      await h.reset();
      expect(h.entry()).toEqual([[NAME, 'service v1']]);

      await h.ship('service v2');
      await h.save('saved 2', { overrides: { package: PACKAGE_ID, basedOn: '1.0.0' } });
      expect((await h.read('view', NAME)).byName).toBe('saved 2');
      await h.reset();
      expect(h.entry()).toEqual([[NAME, 'service v2']]);
      expect(await h.read('view', NAME)).toEqual(served('service v2'));
    }, BOOT_TIMEOUT);

    it('a reset whose baseline read is degraded keeps the entry (#5840), and an organization\'s heal touches nothing (#6780)', async () => {
      const h = await bootServiceOnly();
      await h.save('saved 1');

      await h.protocol.restoreArtifactRegistryView('view', NAME, 'org_a', PAIR);
      expect(h.entry()).toEqual([[NAME, 'saved 1']]);

      vi.spyOn(h.metadata, 'getDiagnosed').mockResolvedValue({ data: undefined, degraded: true, errors: ['store unreachable'] });
      await h.reset();
      expect(h.entry()).toEqual([[NAME, 'saved 1']]);
    }, BOOT_TIMEOUT);
  });
});
