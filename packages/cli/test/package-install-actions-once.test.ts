// Copyright (c) 2027 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47976] `os package install FILE` sends each action bound to an object once,
 * in the top-level `actions`. An object whose list a runtime would not put back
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

  it.each([[[]], [['--dry-run']]])('sends each bound action once (%j)', async (extra) => {
    const sent: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: { body?: string }) => {
      if (init?.body) sent.push(JSON.parse(init.body));
      return {
        ok: true, status: 200, statusText: 'OK', headers: { get: () => null },
        json: async () => ({ success: true, data: { manifestId: 'com.acme.once', version: '1.0.0', hotLoaded: true, ...(extra.length > 0 ? { dryRun: true, plan: {} } : {}) } }),
      } as any;
    }));
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const file = join(dir, 'objectstack.json');
    writeFileSync(file, JSON.stringify(ARTIFACT));
    await PackageInstall.run([file, '--url', 'http://runtime.test', ...extra]);

    expect(sent).toHaveLength(1);
    expect(sent[0].manifest).toEqual({
      ...ARTIFACT, id: 'com.acme.once', version: '1.0.0',
      objects: [{ name: 'once_bound' }, ARTIFACT.objects[1]],
    });
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(ARTIFACT);
  });
});
