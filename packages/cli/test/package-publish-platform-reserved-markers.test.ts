// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40601] `os package publish` refuses, before any network call, an artifact
 * that declares a platform-reserved marker: a namespace `ManifestSchema`
 * reserves ("base", "system", "sys"), `scope: 'system'`, or an id under
 * `com.objectstack.` — the artifact's own id or the one `--manifest-id` names.
 * The control plane's publish door is the authority; this is the author's
 * early, named answer from the same predicate the install doors ask.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import PackagePublish from '../src/commands/package/publish.js';

function artifactJson(manifest: Record<string, unknown>): string {
  return JSON.stringify({
    manifest: { id: 'com.acme.crm', name: 'Acme CRM', version: '1.2.0', namespace: 'crm', ...manifest },
    objects: [],
  });
}

function stubCloud(): string[] {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    calls.push(url);
    const data = url.endsWith('/versions')
      ? { id: 'ver_1', version: '1.2.0', listing_status: 'draft' }
      : { id: 'pkg_1', created: true, visibility: 'org' };
    return { ok: true, status: 200, statusText: 'OK', json: async () => ({ success: true, data }) } as any;
  }));
  return calls;
}

describe('[#40601] os package publish — platform-reserved markers', () => {
  let dir = '';
  const prevEnv = { url: process.env.OS_CLOUD_URL, key: process.env.OS_CLOUD_API_KEY };
  const prevCwd = process.cwd();

  afterEach(async () => {
    process.chdir(prevCwd);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    process.env.OS_CLOUD_URL = prevEnv.url;
    process.env.OS_CLOUD_API_KEY = prevEnv.key;
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  async function artifactAt(manifest: Record<string, unknown>): Promise<string> {
    dir = await mkdtemp(join(tmpdir(), 'package-publish-reserved-'));
    const path = join(dir, 'objectstack.json');
    await writeFile(path, artifactJson(manifest));
    process.env.OS_CLOUD_URL = 'http://cloud.test';
    process.env.OS_CLOUD_API_KEY = 'tok_123';
    return path;
  }

  async function runRefused(args: string[]): Promise<{ exitCode: number | undefined; output: string }> {
    const lines: string[] = [];
    const capture = (...a: unknown[]) => { lines.push(a.map(String).join(' ')); };
    vi.spyOn(console, 'error').mockImplementation(capture);
    vi.spyOn(console, 'log').mockImplementation(capture);
    let exitCode: number | undefined;
    try {
      await PackagePublish.run(args);
    } catch (err: any) {
      exitCode = err?.oclif?.exit ?? err?.exitCode;
    }
    return { exitCode, output: lines.join('\n') };
  }

  const cases: Array<[string, Record<string, unknown>, string[], string]> = [
    ["namespace 'sys'", { namespace: 'sys' }, [], "namespace: 'sys'"],
    ["namespace 'base'", { namespace: 'base' }, [], "namespace: 'base'"],
    ["scope 'system'", { scope: 'system' }, [], "scope: 'system'"],
    ["the artifact's id under 'com.objectstack.'", { id: 'com.objectstack.crm' }, [], "the id 'com.objectstack.crm'"],
    ["a --manifest-id under 'com.objectstack.'", {}, ['--manifest-id', 'com.objectstack.crm'], "the id 'com.objectstack.crm'"],
  ];
  for (const [label, manifest, flags, named] of cases) {
    it(`${label}: exit 1, the marker named, the cloud never called`, async () => {
      const path = await artifactAt(manifest);
      const calls = stubCloud();
      const { exitCode, output } = await runRefused([path, ...flags]);
      expect(exitCode).toBe(1);
      expect(calls).toEqual([]);
      expect(output).toContain(named);
      expect(output).toContain('reserved for the platform');
      expect(output).toContain('Nothing was published.');
    });
  }

  it('CONTROL: the same artifact with its own namespace, scope and id publishes', async () => {
    const path = await artifactAt({});
    const calls = stubCloud();
    await PackagePublish.run([path]);
    expect(calls).toHaveLength(2);
  });
});
