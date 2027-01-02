// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #30887 / objectstack-ai/cloud#5409 — the hosted plan before install.
 *
 * ⛔ The safety rule under test: `dry_run` with a version is sent only after
 * the control plane answered the capability read the way only a control plane
 * that reads `dry_run` answers it. A control plane from before cloud#5409
 * would take a dry run for a real publish and store the version.
 */

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import PackagePublish from '../src/commands/package/publish.js';
import { controlPlaneOffersDryRun, readDryRunAnswer, declaredRenameLines } from '../src/utils/publish-dry-run.js';

type Answer = { ok: boolean; status: number; body: any };
const refused = (status: number, body: unknown): Answer => ({ ok: false, status, body });

describe('controlPlaneOffersDryRun — the capability read', () => {
  const ask = async (answer: Answer) => {
    const sent: unknown[] = [];
    const offered = await controlPlaneOffersDryRun(async (_url, body) => { sent.push(body); return answer; }, 'http://cloud.test/x/versions', 't', 1000);
    return { offered, sent };
  };

  it('sends only `{ dry_run: true }` — no version, no environment, so no control plane can store anything', async () => {
    const { sent } = await ask(refused(400, {}));
    expect(sent).toEqual([{ dry_run: true }]);
  });

  it('reads "offered" only off the exact refusal cloud#5409 answers (400 VALIDATION_ERROR naming install_env_id)', async () => {
    const ours = { success: false, error: { code: 'VALIDATION_ERROR', httpStatus: 400, details: { field: 'install_env_id' } } };
    expect((await ask(refused(400, ours))).offered).toBe(true);
    // A control plane from before it: the missing version is what it refuses.
    expect((await ask(refused(400, { success: false, error: 'version is required (semver string)' }))).offered).toBe(false);
    expect((await ask(refused(400, { success: false, error: { code: 'VALIDATION_ERROR', details: { field: 'version' } } }))).offered).toBe(false);
    expect((await ask(refused(404, { success: false, error: 'Package not found' }))).offered).toBe(false);
    expect((await ask(refused(0, null))).offered).toBe(false);
    expect((await ask({ ok: true, status: 200, body: { success: true, data: {} } })).offered).toBe(false);
  });
});

describe('readDryRunAnswer', () => {
  it('reads only an answer that says dry_run: true', () => {
    expect(readDryRunAnswer({ success: true, data: { id: 'ver_1', version: '1.0.0' } })).toBeUndefined();
    const preview = readDryRunAnswer({
      success: true,
      data: {
        dry_run: true, manifest_id: 'com.acme.crm', previous_version: '1.0.0', version: '1.1.0',
        plan: { declaredRenames: [{ object: 'lead', from: 'company', to: 'account' }] },
        verdict: { requires_confirmation: false, findings: [], findingSet: 'x' },
      },
    });
    expect(preview).toMatchObject({ manifestId: 'com.acme.crm', previousVersion: '1.0.0', version: '1.1.0', wouldStop: undefined });
    expect(declaredRenameLines(preview)).toEqual(['lead.company → account']);
  });

  it('a verdict that asks for confirmation carries its findings and token', () => {
    const preview = readDryRunAnswer({ data: { dry_run: true, plan: null, verdict: { requires_confirmation: true, findings: [{ kind: 'type_change' }], findingSet: 'tok' } } });
    expect(preview?.wouldStop).toEqual({ findings: [{ kind: 'type_change' }], findingSet: 'tok' });
  });
});

describe('os package publish --dry-run', () => {
  let dir = '';
  const prev = { url: process.env.OS_CLOUD_URL, key: process.env.OS_CLOUD_API_KEY };
  let output: string[] = [];

  beforeEach(() => {
    output = [];
    for (const channel of ['error', 'log', 'warn'] as const) {
      vi.spyOn(console, channel).mockImplementation((...args: unknown[]) => { output.push(args.map(String).join(' ')); });
    }
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    process.env.OS_CLOUD_URL = prev.url;
    process.env.OS_CLOUD_API_KEY = prev.key;
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = '';
  });

  async function artifact(): Promise<string> {
    dir = await mkdtemp(join(tmpdir(), 'package-publish-dry-run-'));
    const path = join(dir, 'objectstack.json');
    await writeFile(path, JSON.stringify({ manifest: { id: 'com.acme.crm', name: 'Acme CRM', version: '1.2.0' }, objects: [] }));
    process.env.OS_CLOUD_URL = 'http://cloud.test';
    process.env.OS_CLOUD_API_KEY = 'tok_123';
    return path;
  }

  function stub(offers: boolean, { widened = true }: { widened?: boolean } = {}): Array<{ url: string; body: any }> {
    const calls: Array<{ url: string; body: any }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: any = {}) => {
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ url, body });
      const json = (status: number, payload: unknown) => ({ ok: status < 300, status, statusText: '', json: async () => payload }) as any;
      if (!url.endsWith('/versions')) return json(200, { success: true, data: { id: 'pkg_1', created: false } });
      if (body.version === undefined) {
        return offers
          ? json(400, { success: false, error: { code: 'VALIDATION_ERROR', details: { field: 'install_env_id' } } })
          : json(400, { success: false, error: 'version is required (semver string)' });
      }
      if (body.dry_run === true) {
        return json(200, { success: true, data: {
          dry_run: true, previous_version: '1.1.0', version: body.version,
          plan: { fields: { added: [{ object: 'acme_lead', field: 'score', type: 'number' }], removed: [] } },
          verdict: { requires_confirmation: false, findings: [] },
          environment: null,
          environment_unavailable: { reason: 'environment_unavailable' },
          permissions: widened
            ? { requires_reconsent: true, granted: {}, requested: { network: ['api.acme.test'] }, widened: { network: ['api.acme.test'], scopes: [] } }
            : { requires_reconsent: false, granted: {}, requested: {}, widened: {} },
        } });
      }
      return json(200, { success: true, data: { id: 'ver_1', version: body.version, installation: { environment_id: body.install_env_id } } });
    }));
    return calls;
  }

  async function run(args: string[]): Promise<number | undefined> {
    try {
      await PackagePublish.run(args);
      return undefined;
    } catch (err: any) {
      const exit = err?.oclif?.exit ?? err?.exitCode;
      if (exit === undefined) throw err;
      return exit;
    }
  }

  describe('without --install: what the publish would send', () => {
    const prevCwd = process.cwd();
    const prevHome = process.env.HOME;
    const prevToken = process.env.OS_TOKEN;
    afterEach(() => {
      process.chdir(prevCwd);
      process.env.HOME = prevHome;
      if (prevToken === undefined) delete process.env.OS_TOKEN; else process.env.OS_TOKEN = prevToken;
    });

    /** The artifact beside a listing file with a second language, and no key anywhere. */
    async function listing(): Promise<string> {
      const path = await artifact();
      await writeFile(join(dir, 'README.zh-CN.md'), '# 客户管理');
      await writeFile(join(dir, 'icon.png'), new Uint8Array([1, 2, 3]));
      await writeFile(join(dir, 'icon.gif'), new Uint8Array([1, 2, 3]));
      await writeFile(join(dir, 'objectstack.manifest.json'), JSON.stringify({
        description: 'Customers in one place',
        translations: { 'zh-CN': { description: '客户都在一处', readme: 'README.zh-CN.md' } },
      }));
      process.chdir(dir);
      process.env.HOME = dir;
      delete process.env.OS_CLOUD_API_KEY;
      delete process.env.OS_TOKEN;
      return path;
    }

    /** The JSON bodies printed, in order. */
    const bodies = (): any[] => output.filter((line) => line.startsWith('{')).map((line) => JSON.parse(line));

    it('prints both requests and the checksum with no key, sends nothing, exit 0', async () => {
      const path = await listing();
      const calls = stub(true);
      const flags = ['--visibility', 'marketplace', '--submit', '--org', 'org_1', '--note', 'first'];
      expect(await run([path, '--dry-run', ...flags]), output.join('\n')).toBeUndefined();
      expect(calls).toHaveLength(0);
      const [pkg, version] = bodies();
      const printed = output.join('\n');
      expect(printed).toContain('POST http://cloud.test/api/v1/cloud/packages');
      expect(printed).toContain(createHash('sha256').update(await readFile(path)).digest('hex'));
      expect(printed).toContain('asks for a review (--submit)');
      expect(printed).toContain('nothing was sent');
      expect(pkg.translations['zh-CN']).toEqual({ description: '客户都在一处', readme: '# 客户管理' });

      // The same flags without `--dry-run` send exactly what was printed.
      process.env.OS_CLOUD_API_KEY = 'tok_123';
      await run([path, ...flags]);
      expect(calls.map((c) => c.url)).toEqual(['http://cloud.test/api/v1/cloud/packages', 'http://cloud.test/api/v1/cloud/packages/pkg_1/versions']);
      expect(pkg).toEqual(calls[0].body);
      expect({ ...version, bundle: null }).toEqual({ ...calls[1].body, bundle: null });
      expect(version.bundle).toMatch(/^<the artifact, /);
    });

    it('says what is not sent, and that the version stays a draft', async () => {
      const path = await listing();
      stub(true);
      expect(await run([path, '--dry-run']), output.join('\n')).toBeUndefined();
      const printed = output.join('\n');
      expect(printed).toContain('an existing package keeps its own');
      expect(printed).toContain('stays a draft');
    });

    it('lists the icon upload, and refuses an icon the publish would refuse; neither leaves a request', async () => {
      const path = await listing();
      const calls = stub(true);
      expect(await run([path, '--dry-run', '--icon-file', join(dir, 'icon.png')]), output.join('\n')).toBeUndefined();
      expect(output.join('\n')).toContain('Request 2 of 3: POST http://cloud.test/api/v1/cloud/packages/<package id>/icon');
      expect(await run([path, '--dry-run', '--icon-file', join(dir, 'icon.gif')])).toBe(1);
      expect(await run([path, '--dry-run', '--icon-file', join(dir, 'missing.png')])).toBe(1);
      process.env.OS_CLOUD_API_KEY = 'tok_123';
      expect(await run([path, '--icon-file', join(dir, 'icon.gif')])).toBe(1);
      expect(calls).toHaveLength(0);
    });
  });

  it('where offered: prints the plan, writes nothing (no package upsert, no version), exit 0', async () => {
    const path = await artifact();
    const calls = stub(true);
    expect(await run([path, '--install', '--env', 'env_acme', '--dry-run']), output.join('\n')).toBeUndefined();
    expect(calls.map((c) => [c.url.replace('http://cloud.test/api/v1/cloud/', ''), c.body?.dry_run ?? null, c.body?.version ?? null]))
      .toEqual([['packages/com.acme.crm/versions', true, null], ['packages/com.acme.crm/versions', true, '1.2.0']]);
    const printed = output.join('\n');
    expect(printed).toContain('+ acme_lead.score (number)');
    // Card Expected 1's permission-widening group, and a reading the control plane could not get.
    expect(printed).toContain('Permission widening (the install asks for these beyond what the installation granted)');
    expect(printed).toContain('+ network: api.acme.test');
    expect(printed).not.toContain('+ scopes:');
    expect(printed).toContain("The environment's own readings (rows held, rows a seed would overwrite) could not be read");
    // The publish route sends no consent, so a widening is refused (PERMISSION_RECONSENT_REQUIRED): never "would apply".
    expect(printed).toContain('The install would be refused');
    expect(printed).not.toContain('without asking');
  });

  it('where offered, no widening and no stop: says the install would apply without asking', async () => {
    const path = await artifact();
    stub(true, { widened: false });
    expect(await run([path, '--install', '--env', 'env_acme', '--dry-run']), output.join('\n')).toBeUndefined();
    const printed = output.join('\n');
    expect(printed).toContain('Dry run: the install would apply this plan without asking');
    expect(printed).not.toContain('Permission widening');
    expect(printed).not.toContain('The install would be refused');
  });

  it('where NOT offered: only the capability read is sent, exit 1, and it says why', async () => {
    const path = await artifact();
    const calls = stub(false);
    expect(await run([path, '--install', '--env', 'env_acme', '--dry-run'])).toBe(1);
    expect(calls.map((c) => c.body)).toEqual([{ dry_run: true }]);
    expect(output.join('\n')).toContain('does not offer a dry run of an install');
  });

  it('a real publish where offered: the dry run first, then the one version POST without dry_run', async () => {
    const path = await artifact();
    const calls = stub(true);
    expect(await run([path, '--install', '--env', 'env_acme']), output.join('\n')).toBeUndefined();
    const versionCalls = calls.filter((c) => c.url.endsWith('/versions'));
    expect(versionCalls.map((c) => [c.body.dry_run ?? null, c.body.version ?? null])).toEqual([[true, null], [true, '1.2.0'], [null, '1.2.0']]);
    const printed = output.join('\n');
    expect(printed.indexOf('+ acme_lead.score (number)')).toBeLessThan(printed.indexOf('Installed into environment'));
  });
});
