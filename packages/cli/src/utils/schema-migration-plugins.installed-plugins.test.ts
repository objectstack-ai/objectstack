// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The plugins `os plugin install` installed, on a declaration boot that asks
 * for them (`installedPlugins`): composed by `os serve`'s rules for them and in
 * a config plugin's posture. The loader is a stand-in (its verification is
 * pinned in `@objectstack/runtime`); the kernel is real.
 */

import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ObjectKernel, recordPluginArtifactVerdict } from '@objectstack/core';
import { pluginInstallationsFile, type InstalledPluginsLoad } from '@objectstack/runtime';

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

import { mayRegisterCheckpointSigner, signerOfRun } from './checkpoint-signer-known.js';
import { buildSchemaMigrationPlugins } from './schema-migration-plugins.js';

const cwd = mkdtempSync(join(tmpdir(), 'os-installed-compose-'));
afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(cwd, { recursive: true, force: true });
});
beforeEach(() => {
  vi.stubEnv('OS_HOME', join(cwd, 'home'));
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

  it('names one that is disabled and one that waits for its uninstall, and the file that records them', async () => {
    const file = pluginInstallationsFile();
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ installations: [record('com.acme.off'), { ...record('com.acme.going'), status: 'uninstall-pending' }] }));
    stub.answer = load({ disabled: [record('com.acme.off')] });
    const composition = await buildSchemaMigrationPlugins({ basePlugins: [], cwd, installedPlugins: true });
    rmSync(file);
    expect(composition.installedPlugins).toEqual({ file, recorded: 2 });
    expect(composition.notComposed).toEqual([
      expect.stringContaining('com.acme.off@1.0.0 is disabled'),
      expect.stringContaining('com.acme.going@1.0.0 waits for its uninstall'),
    ]);
    // Either may be the plugin that registers the checkpoint signer.
    expect(mayRegisterCheckpointSigner(composition)).toEqual(composition.notComposed);
  });

  it('CONTROL: nothing installed composes nothing here, and a caller that does not ask reads no installation', async () => {
    expect((await buildSchemaMigrationPlugins({ basePlugins: [], cwd, installedPlugins: true })).plugins).toEqual([]);
    stub.calls = [];
    expect((await buildSchemaMigrationPlugins({ basePlugins: [], cwd })).plugins).toEqual([]);
    expect(stub.calls).toEqual([]);
  });
});

describe('whether a boot without a checkpoint signer can say the host has none', () => {
  const plugin = (name: string, more: object = {}) => ({ name, init: async () => {}, start: async () => {}, ...more });
  const hooked = (name: string) => ({ withheldHooks: [{ plugin: name, phase: 'kernel:bootstrapped', count: 1 }] });

  it('a plugin that declares the slot and did not register it leaves it open', () => {
    expect(mayRegisterCheckpointSigner({ plugins: [plugin('com.acme.kms', { providesServices: ['audit.checkpointSigner'] })] }))
      .toEqual([expect.stringContaining("'com.acme.kms'")]);
  });

  it('a hook held back leaves it open for a plugin of the host, and not for one of the platform', () => {
    class AppPlugin { name = 'plugin.app.com.acme.crm'; }
    expect(mayRegisterCheckpointSigner({ plugins: [plugin('com.acme.late')], lifecycle: hooked('com.acme.late') }))
      .toEqual([expect.stringMatching(/'com\.acme\.late'.*'kernel:bootstrapped'/)]);
    expect(mayRegisterCheckpointSigner({ plugins: [new AppPlugin()], lifecycle: hooked('plugin.app.com.acme.crm') })).toEqual([]);
    expect(mayRegisterCheckpointSigner({ plugins: [plugin('com.objectstack.plugin.knowledge-turso')], lifecycle: hooked('com.objectstack.plugin.knowledge-turso') })).toEqual([]);
  });

  it('CONTROL: a plugin that only has a start() leaves nothing open', () => {
    expect(mayRegisterCheckpointSigner({ plugins: [plugin('com.acme.ordinary', { providesServices: ['acme.other'] })] })).toEqual([]);
  });
});

describe('who a run judges the ledger with', () => {
  const facts = { expected: undefined, registered: false, signedStored: true, mayRegister: [] as string[] };
  const open = ["Plugin 'com.acme.late': a line"];

  it('without the statement: a registered signer; else the local key, said to be assumed; else none, naming the plugins and both statements', () => {
    expect(signerOfRun({ ...facts, registered: true, mayRegister: open })).toEqual({ signer: 'registered', note: null });
    expect(signerOfRun(facts)).toEqual({ signer: 'local', note: expect.stringMatching(/--expect-signer registered.*--expect-signer local/) });
    expect(signerOfRun({ ...facts, mayRegister: open })).toEqual({
      error: 'signer_unknown', mayRegister: open, message: expect.stringMatching(/com\.acme\.late[^]*--expect-signer local[^]*--expect-signer registered/),
    });
    // Nothing signed is stored: no key is asked, so none is assumed.
    expect(signerOfRun({ ...facts, signedStored: false, mayRegister: open })).toEqual({ signer: 'local', note: null });
  });

  it('local: the local key whatever may register a signer, and refused beside a registered one', () => {
    expect(signerOfRun({ ...facts, expected: 'local', mayRegister: open })).toEqual({ signer: 'local', note: null });
    expect(signerOfRun({ ...facts, expected: 'local', registered: true })).toMatchObject({ error: 'signer_registered' });
  });

  it('registered: that signer, and never the local key, even with nothing signed stored', () => {
    expect(signerOfRun({ ...facts, expected: 'registered', registered: true })).toEqual({ signer: 'registered', note: null });
    expect(signerOfRun({ ...facts, expected: 'registered' })).toMatchObject({ error: 'signer_unknown', mayRegister: [] });
    expect(signerOfRun({ ...facts, expected: 'registered', signedStored: false, mayRegister: open })).toMatchObject({ error: 'signer_unknown', mayRegister: open });
  });
});
