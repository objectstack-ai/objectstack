// Copyright (c) 2027 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47976] `os package install FILE` sends each action bound to an object once,
 * in the top-level `actions`, to a server whose discovery answer says 19.1.0 or
 * newer. Any other still gets the file as before. An object whose list a runtime would not put back
 * as it is travels with its own `actions`; the file on disk is not changed.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PackageInstall from '../src/commands/package/install.js';

const act = (name: string, objectName?: string) => ({ name, type: 'script', ...(objectName ? { objectName } : {}), body: { language: 'js', source: 'return 1;' } });
const ARTIFACT = {
  manifest: { id: 'com.acme.once', version: '1.0.0', name: 'once' },
  objects: [
    { name: 'once_bound', actions: [act('a', 'once_bound'), act('b', 'once_bound')] },
    { name: 'once_mixed', actions: [act('own'), act('c', 'once_mixed')] },
  ],
  actions: [act('a', 'once_bound'), act('b', 'once_bound'), act('c', 'once_mixed')],
};

describe('[#47976] os package install FILE', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'os-install-once-')); });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  /** A server whose discovery answers `version` (`undefined`: no such route). Gives back what was installed and what was said. */
  async function install(version: string | undefined, extra: string[] = [], refuse = false) {
    const sent: any[] = [];
    const answer = (status: number, body: unknown) => ({
      ok: status < 400, status, statusText: '', headers: { get: () => null }, json: async () => body,
    }) as any;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: { body?: string }) => {
      if (url === 'http://runtime.test/api/v1/discovery') return version === undefined ? answer(404, null) : answer(200, { version });
      sent.push(JSON.parse(init!.body!));
      if (refuse) return answer(413, { success: false, error: { code: 'PAYLOAD_TOO_LARGE', message: 'The request body is larger than this server accepts.' } });
      return answer(200, { success: true, data: { manifestId: 'com.acme.once', version: '1.0.0', hotLoaded: true, ...(extra.length > 0 ? { dryRun: true, plan: {} } : {}) } });
    }));
    const lines: string[] = [];
    for (const method of ['log', 'error', 'warn'] as const) {
      vi.spyOn(console, method).mockImplementation((...parts: unknown[]) => { lines.push(parts.map(String).join(' ')); });
    }
    const file = join(dir, 'objectstack.json');
    writeFileSync(file, JSON.stringify(ARTIFACT));
    const run = PackageInstall.run([file, '--url', 'http://runtime.test', ...extra]);
    await (refuse ? expect(run).rejects.toThrow() : run);
    expect(sent).toHaveLength(1);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(ARTIFACT);
    return { manifest: sent[0].manifest, said: lines.join('\n') };
  }
  const AS_BEFORE = { ...ARTIFACT, id: 'com.acme.once', version: '1.0.0' };
  const ONCE = { ...AS_BEFORE, objects: [{ name: 'once_bound' }, ARTIFACT.objects[1]] };

  it.each([
    ['19.1.0', [], ONCE],
    ['19.1.0', ['--dry-run'], ONCE],
    ['20.0.0', [], ONCE],
    ['19.0.9', [], AS_BEFORE],
    ['19.0.9', ['--dry-run'], AS_BEFORE],
    ['19.1.0-rc', [], AS_BEFORE],
    ['unknown', [], AS_BEFORE],
    [undefined, [], AS_BEFORE],
  ])('a server of version %s (%j)', async (version, extra, expected) => {
    expect((await install(version, extra)).manifest).toEqual(expected);
  });

  it('names the upgrade when a server that got the file as before refuses its size', async () => {
    expect((await install('19.0.9', [], true)).said).toMatch(/Install failed \(413 PAYLOAD_TOO_LARGE\)[\s\S]*19\.1\.0 or newer .*upgrade the server/);
    expect((await install('19.1.0', [], true)).said).not.toMatch(/upgrade the server/);
  });

  it('a refusal for size prints what the package weighs', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: false, status: 413, statusText: 'Payload Too Large', headers: { get: () => null },
      json: async () => ({ success: false, error: { code: 'PAYLOAD_TOO_LARGE', message: 'The request body is larger than this server accepts (10485760 bytes).' } }),
    }) as any));
    const lines: string[] = [];
    const keep = (...parts: unknown[]) => { lines.push(parts.map(String).join(' ')); };
    vi.spyOn(console, 'log').mockImplementation(keep);
    vi.spyOn(console, 'error').mockImplementation(keep);
    vi.spyOn(console, 'warn').mockImplementation(keep);
    const file = join(dir, 'objectstack.json');
    writeFileSync(file, JSON.stringify({ ...ARTIFACT, docs: ['x'.repeat(11 * 1024 * 1024)] }));
    await expect(PackageInstall.run([file, '--url', 'http://runtime.test'])).rejects.toThrow();

    const said = lines.join('\n');
    expect(said).toMatch(/The package to install is 11\.0 MiB \(docs 11\.0\)\. A server older than this CLI may take only 10 MiB/);
    expect(said).toMatch(/Install failed \(413 PAYLOAD_TOO_LARGE\)/);
    expect(said).toMatch(/The package sent is 11\.0 MiB \(docs 11\.0\)/);
  });
});
