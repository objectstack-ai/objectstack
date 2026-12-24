// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#13718] `os serve --prebuilt` loads a compiled config, so the `logic/` files
 * a `handler` function would be bundled from are gone. Booted all the same, a
 * hook of that form ran in the server process, outside the sandbox and without
 * its capability list, and an action or a job did nothing.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runServe } from './helpers/serve-process.js';

const CONFIG = `const run = async () => {};
export default {
  manifest: { id: 'com.example.prebuilt', name: 'Prebuilt', namespace: 'bnd', version: '1.0.0', type: 'app' },
  hooks: [
    { name: 'bnd_mark', object: 'bnd_note', events: ['beforeInsert'], handler: run, capabilities: [] },
    { name: 'bnd_inline', object: 'bnd_note', events: ['beforeInsert'], handler: run },
  ],
  objects: [{ name: 'bnd_note', actions: [{ name: 'bnd_post', type: 'script', handler: run, capabilities: [] }] }],
  jobs: [{ name: 'bnd_named', handler: 'by_name' }, { name: 'bnd_check', handler: run, capabilities: [] }],
};
`;

let dir = '';
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'os-prebuilt-handler-'));
  writeFileSync(join(dir, 'config.mjs'), CONFIG);
});
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

describe('os serve --prebuilt with `handler` functions that wait for a build', () => {
  it('refuses the boot, names them, and says to build', async () => {
    const { stderr, exitCode } = await runServe(dir, ['--prebuilt'], { waitFor: /Press Ctrl\+C to stop/, config: 'config.mjs' });
    expect(exitCode, stderr).toBe(1);
    expect(stderr).toContain('turns into scripts: hook "bnd_mark", job "bnd_check", action "bnd_post" of object "bnd_note". Run `os build`');
  }, 120_000);
});
