// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The plugins `os plugin install` installed, on a declaration boot that asks
 * for them (`installedPlugins`): composed by `os serve`'s rules for them and in
 * a config plugin's posture. The loader is a stand-in (its verification is
 * pinned in `@objectstack/runtime`); the kernel is real.
 */

import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel, recordPluginArtifactVerdict } from '@objectstack/core';
import type { InstalledPluginsLoad } from '@objectstack/runtime';

// Paid at collection, not inside a clocked case (`check:test-source-alias`).
import '@objectstack/platform-objects/plugin';
import '@objectstack/plugin-security';
import '@objectstack/runtime';
import '@objectstack/rest';
import '@objectstack/cloud-connection';

const stub = vi.hoisted(() => ({ answer: null as unknown, calls: [] as unknown[] }));
vi.mock('./installed-plugins-boot.js', () => ({
  loadHostInstalledPlugins: async (opts: unknown) => {
    stub.calls.push(opts);
    return stub.answer;
  },
}));

import { buildSchemaMigrationPlugins } from './schema-migration-plugins.js';

const cwd = mkdtempSync(join(tmpdir(), 'os-installed-compose-'));
afterAll(() => rmSync(cwd, { recursive: true, force: true }));
beforeEach(() => {
  stub.answer = null;
  stub.calls = [];
});

type Loaded = InstalledPluginsLoad['loaded'][number];
const record = (id: string) => ({ id, version: '1.0.0' }) as Loaded['record'];
const load = (answer: Partial<InstalledPluginsLoad>): InstalledPluginsLoad => ({ loaded: [], refused: [], disabled: [], removed: [], ...answer });
const named = (plugins: readonly unknown[]) => plugins.map((p) => (p as { name: string }).name);

describe('the plugins `os plugin install` installed, on a declaration boot', () => {
  it('composes a signed one on a project with no config: init runs, start does not, and the kernel takes its verified signature', async () => {
    const ran: string[] = [];
    const signature = 'ed25519:acme-2026:c2ln';
    const plugin = { name: 'com.acme.ledger', version: '1.0.0', signature, init: async () => { ran.push('init'); }, start: async () => { ran.push('start'); } };
    recordPluginArtifactVerdict(plugin, { signature, keyId: 'k', fingerprint: 'f', artifactSha256: 'a' });
    stub.answer = load({ loaded: [{ record: record('com.acme.ledger'), plugin }] });
    const { plugins, notComposed } = await buildSchemaMigrationPlugins({ basePlugins: [], cwd, installedPlugins: true });

    expect(notComposed).toBeUndefined();
    const composed = plugins.find((p) => (p as { name: string }).name === 'com.acme.ledger');
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    await kernel.use({ name: 'com.acme.data-stub', version: '1.0.0', init: async (ctx: { registerService(name: string, service: unknown): void }) => ctx.registerService('data', {}) } as never);
    await kernel.use(composed as never);
    await kernel.bootstrap();
    expect(ran).toEqual(['init']);
    // Read only: a pending uninstall is left for the next served boot.
    expect(stub.calls).toEqual([expect.objectContaining({ leaveUninstallsPending: true })]);
  });

  it('names a refused one, and one whose name the boot already holds, which it does not replace', async () => {
    const held = { name: 'com.acme.held', init: async () => {} };
    stub.answer = load({
      loaded: [{ record: record('com.acme.taken'), plugin: { name: 'com.acme.held', init: async () => {} } }],
      refused: [{ id: 'com.acme.sandboxed', version: '2.0.0', error: 'runtime_not_dispatched', message: 'only node is dispatched.' }],
    });
    const { plugins, notComposed } = await buildSchemaMigrationPlugins({ basePlugins: [held], cwd, installedPlugins: true });
    expect(named(plugins)).not.toContain('com.acme.held');
    expect(notComposed).toEqual([
      expect.stringMatching(/com\.acme\.sandboxed@2\.0\.0.*runtime_not_dispatched/),
      expect.stringMatching(/com\.acme\.taken@1\.0\.0.*plugin_name_taken/),
    ]);
  });

  it('CONTROL: nothing installed composes nothing here, and a caller that does not ask reads no installation', async () => {
    expect((await buildSchemaMigrationPlugins({ basePlugins: [], cwd, installedPlugins: true })).plugins).toEqual([]);
    stub.calls = [];
    expect((await buildSchemaMigrationPlugins({ basePlugins: [], cwd })).plugins).toEqual([]);
    expect(stub.calls).toEqual([]);
  });
});
