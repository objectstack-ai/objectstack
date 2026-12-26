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
import { packageDirectoriesOf, projectPackagesOf } from './package-directories.js';

const TMP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'tmp');
const manifest = (id: string, namespace: string): string =>
  `manifest: { id: '${id}', namespace: '${namespace}', version: '0.1.0', type: 'app', name: '${namespace}', engines: { protocol: '^19' } }`;
const stack = (id: string, namespace: string, rest = ''): string =>
  `import { defineStack } from '@objectstack/spec';\nexport default defineStack({ ${manifest(id, namespace)}, ${rest} });\n`;
const object = (name: string): string => `{ name: '${name}', label: '${name}', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } }`;
const objectFile = (name: string): string =>
  `import { ObjectSchema } from '@objectstack/spec/data';\nexport const leave_request = ObjectSchema.create(${object(name)});\n`;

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
  'packages/com.acme.leave/objects/leave_request.object.ts': objectFile('leave_request'),
};
/** The objects a stack defines, whichever of its packages holds them. */
const names = (config: any): string[] => [config, ...(config.packages ?? []).flatMap((p: any) => [p, p.manifest])]
  .flatMap((body: any) => body.objects ?? []).map((o: { name: string }) => o.name).sort();

afterEach(() => {
  vi.restoreAllMocks();
});
afterAll(() => { for (const root of roots) fs.rmSync(root, { recursive: true, force: true }); });

describe('packages/ID of a project', () => {
  it('is part of what the config loads, and the project keeps its own identity', async () => {
    const { config, packageFolders } = await loadConfig(project({ ...CONFIG, ...LEAVE }).config);
    expect(names(config)).toEqual(['desk_note', 'leave_request']);
    expect(packageFolders).toEqual(['packages/com.acme.leave']);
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
    const { config, packageFolders } = await loadConfig(project({
      ...LEAVE,
      'objectstack.config.ts': `import { composeStacks, defineStack } from '@objectstack/spec';
import leave from './packages/com.acme.leave/index.js';
export default composeStacks([leave, defineStack({ ${manifest('com.acme.desk', 'desk')} })], { manifest: 'preserve' });
`,
    }).config);
    expect(names(config)).toEqual(['leave_request']);
    expect(packageFolders).toEqual([]);
  });

  // A project may have such a folder for a reason of its own. It built before
  // these folders were looked at, so it builds the same now, and nothing in the
  // folder is evaluated: each of these throws when it runs.
  it.each([
    ['another package id', `${stack('com.acme.other', 'other')}throw new Error('evaluated');\n`, "declares manifest.id 'com.acme.other'"],
    ['no stack', "throw new Error('evaluated');\nexport const nothing = 1;\n", 'does not end in'],
    ['a defineStack of its own', `const defineStack = (x: unknown) => { throw x; };\nexport default defineStack({ ${manifest('com.acme.leave', 'leave')} });\n`, 'does not end in'],
    ['an id it computes', "import { defineStack } from '@objectstack/spec';\nthrow new Error('evaluated');\nexport default defineStack({ manifest: { id: ['com.acme', 'leave'].join('.') } as never });\n", 'does not end in'],
    ['text that does not parse', 'export default oops(((\n', 'does not end in'],
  ])('is left out with a warning, unevaluated, when its index.ts holds %s', async (_what, text, said) => {
    const warned = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { root, config: file } = project({ ...CONFIG, 'packages/com.acme.leave/index.ts': text });
    expect(JSON.stringify((await loadConfig(file)).config)).toBe(JSON.stringify((await loadConfig(project(CONFIG).config)).config));
    expect(warned.mock.calls.flat().join('\n')).toContain(`packages/com.acme.leave/index.ts ${said}`);
    expect(projectPackagesOf(root)).toEqual([]);
  });

  it('is left out, unevaluated, when the config exports a plain object, which goes on loading', async () => {
    const warned = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { config } = await loadConfig(project({
      'objectstack.config.ts': `export default { ${manifest('com.acme.desk', 'desk')} };\n`,
      'packages/com.acme.leave/index.ts': `${stack('com.acme.leave', 'leave')}throw new Error('evaluated');\n`,
    }).config);
    expect(config.packages).toBeUndefined();
    expect(warned.mock.calls.flat().join('\n')).toContain('packages/com.acme.leave');
  });

  it('is refused, not left out, while a publish into it is judged', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const judged = (files: Record<string, string>, over: string): Promise<unknown> => {
      const { root, config } = project(files);
      return loadConfig(config, { overlay: { [path.join(root, over)]: stack('com.acme.other', 'other') } });
    };
    await expect(judged(CONFIG, 'packages/com.acme.leave/index.ts')).rejects.toThrow(/com\.acme\.other/);
    await expect(judged({ 'objectstack.config.ts': `export default { ${manifest('com.acme.desk', 'desk')} };\n` }, 'packages/com.acme.other/index.ts'))
      .rejects.toThrow(/plain object/);
    // A folder the publish does not touch is left out as in any build.
    await expect(judged({ ...CONFIG, 'packages/com.acme.old/index.ts': 'export {};\n' }, 'packages/com.acme.other/index.ts')).resolves.toBeDefined();
  });

  it('is read as a pending publish leaves it, with no file written', async () => {
    const { root, config: file } = project({ ...CONFIG, ...LEAVE });
    const at = (name: string): string => path.join(root, 'packages', name);
    const overlay = {
      [at('com.acme.leave/objects/leave_request.object.ts')]: objectFile('leave_day'),
      [at('com.acme.new/index.ts')]: stack('com.acme.new', 'new', `objects: [${object('new_thing')}]`),
    };
    expect(names((await loadConfig(file, { overlay })).config)).toEqual(['desk_note', 'leave_day', 'new_thing']);
    expect(packageDirectoriesOf(root).map((p) => p.id)).toEqual(['com.acme.leave']);
    expect(fs.readdirSync(root).filter((name) => name.includes('bundled'))).toEqual([]);
  });
});
