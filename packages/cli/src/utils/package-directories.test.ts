// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A project loads its own `packages/ID/` with no line in its config, and a
 * project without one loads exactly as it did.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from './config.js';
import { FILE_OVERLAY_ENV, packageDirectoriesOf } from './package-directories.js';

const TMP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'tmp');
const manifest = (id: string, namespace: string): string =>
  `manifest: { id: '${id}', namespace: '${namespace}', version: '0.1.0', type: 'app', name: '${namespace}', engines: { protocol: '^19' } }`;
const stack = (id: string, namespace: string, rest = ''): string =>
  `import { defineStack } from '@objectstack/spec';\nexport default defineStack({ ${manifest(id, namespace)}, ${rest} });\n`;
const object = (name: string): string => `{ name: '${name}', label: '${name}', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } }`;

const roots: string[] = [];
function project(files: Record<string, string>): { root: string; config: string } {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const root = fs.mkdtempSync(path.join(TMP_ROOT, 'package-directories-'));
  roots.push(root);
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  return { root, config: path.join(root, 'objectstack.config.ts') };
}
const CONFIG = { 'objectstack.config.ts': stack('com.acme.desk', 'desk', `objects: [${object('desk_note')}]`) };
const LEAVE = {
  'packages/com.acme.leave/index.ts': `import { defineStack } from '@objectstack/spec';
import { leave_request } from './objects/leave_request.object.js';
export default defineStack({ ${manifest('com.acme.leave', 'leave')}, objects: [leave_request] });
`,
  'packages/com.acme.leave/objects/leave_request.object.ts': `export const leave_request = ${object('leave_request')} as const;\n`,
};
/** The objects a stack defines, whichever of its packages holds them. */
const names = (config: any): string[] => [config, ...(config.packages ?? []).flatMap((p: any) => [p, p.manifest])]
  .flatMap((body: any) => body.objects ?? []).map((o: { name: string }) => o.name).sort();

afterEach(() => {
  delete process.env[FILE_OVERLAY_ENV];
  vi.restoreAllMocks();
});
afterAll(() => { for (const root of roots) fs.rmSync(root, { recursive: true, force: true }); });

describe('packages/ID of a project', () => {
  it('is part of what the config loads, and the project keeps its own identity', async () => {
    const { config } = await loadConfig(project({ ...CONFIG, ...LEAVE }).config);
    expect(names(config)).toEqual(['desk_note', 'leave_request']);
    expect(config.manifest.id).toBe('com.acme.desk');
    expect(config.packages.map((p: any) => p.manifest.id).sort()).toEqual(['com.acme.desk', 'com.acme.leave']);
  });

  it('changes nothing for a project that has none, or whose packages/ holds something else', async () => {
    const plain = (await loadConfig(project(CONFIG).config)).config;
    const monorepo = (await loadConfig(project({ ...CONFIG, 'packages/web/index.ts': 'throw new Error("not a package");\n' }).config)).config;
    expect(plain.packages).toBeUndefined();
    expect(JSON.stringify(monorepo)).toBe(JSON.stringify(plain));
  });

  it('is not loaded twice when the config imports it', async () => {
    const { config } = await loadConfig(project({
      ...LEAVE,
      'objectstack.config.ts': `import { composeStacks, defineStack } from '@objectstack/spec';
import leave from './packages/com.acme.leave/index.js';
export default composeStacks([leave, defineStack({ ${manifest('com.acme.desk', 'desk')} })], { manifest: 'preserve' });
`,
    }).config);
    expect(names(config)).toEqual(['leave_request']);
  });

  it('is refused when the folder is not named after the package', async () => {
    const { config } = project({ ...CONFIG, 'packages/com.acme.leave/index.ts': stack('com.acme.other', 'other') });
    await expect(loadConfig(config)).rejects.toThrow(/com\.acme\.other/);
  });

  it('is skipped, saying so, when it exports no stack', async () => {
    const warned = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { config } = await loadConfig(project({ ...CONFIG, 'packages/com.acme.leave/index.ts': 'export const nothing = 1;\n' }).config);
    expect(names(config)).toEqual(['desk_note']);
    expect(warned.mock.calls.flat().join('\n')).toContain('packages/com.acme.leave/index.ts is not loaded');
  });

  it('is read as a pending publish leaves it, with no file written', async () => {
    const { root, config: file } = project({ ...CONFIG, ...LEAVE });
    const at = (name: string): string => path.join(root, 'packages', name);
    const overlay = path.join(root, 'overlay.json');
    fs.writeFileSync(overlay, JSON.stringify({
      [at('com.acme.leave/objects/leave_request.object.ts')]: `export const leave_request = ${object('leave_day')} as const;\n`,
      [at('com.acme.new/index.ts')]: stack('com.acme.new', 'new', `objects: [${object('new_thing')}]`),
    }));
    process.env[FILE_OVERLAY_ENV] = overlay;
    expect(names((await loadConfig(file)).config)).toEqual(['desk_note', 'leave_day', 'new_thing']);
    expect(packageDirectoriesOf(root).map((p) => p.id)).toEqual(['com.acme.leave']);
    expect(fs.readdirSync(root).filter((name) => name.includes('bundled'))).toEqual([]);
  });
});
