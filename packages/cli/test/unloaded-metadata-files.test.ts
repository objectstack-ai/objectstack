// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A metadata file its folder's `index.ts` does not export is in no bundle, so
 * what it declares does not exist at run time. `os validate`, `os lint` and
 * `os build` each name that file as a warning, `--strict` promotes it like any
 * other, and `--json` carries it.
 *
 * Every positive case has its control in the same project: the exported
 * sibling, the test file, the nested project and the file imported for a
 * constant are all silent.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Compile from '../src/commands/compile';
import Lint from '../src/commands/lint';
import Validate from '../src/commands/validate';
import { loadConfig } from '../src/utils/config';
import { findUnloadedMetadataFiles } from '../src/utils/unloaded-metadata-files';
import { cleanStack } from './helpers/clean-stack.js';
import { linkSpec } from './helpers/define-stack-fixture.js';
// Paid at collection, not inside a clocked case: the commands reach these through dynamic imports.
import '@objectstack/objectql/core';
import '@objectstack/platform-objects/identity';
import '@objectstack/plugin-security';
import '@objectstack/runtime';
import '@objectstack/spec/migrations';

const CLI_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const RULE = 'metadata-file-not-loaded';

interface Run {
  code: number;
  stdout: string;
}

async function run(command: typeof Compile | typeof Lint | typeof Validate, argv: string[]): Promise<Run> {
  const chunks: string[] = [];
  const spy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown, ...rest: unknown[]) => {
    chunks.push(String(chunk));
    const done = rest.find((a) => typeof a === 'function') as ((e?: Error | null) => void) | undefined;
    done?.(null);
    return true;
  }) as never);
  const exitCodeBefore = process.exitCode;
  process.exitCode = 0;
  let code = 0;
  try {
    await command.run(argv, { root: CLI_ROOT });
    code = Number(process.exitCode ?? 0);
  } catch (error) {
    const exit = (error as { oclif?: { exit?: unknown } }).oclif?.exit;
    if (typeof exit !== 'number') throw error;
    code = exit;
  } finally {
    spy.mockRestore();
    process.exitCode = exitCodeBefore;
  }
  // eslint-disable-next-line no-control-regex
  return { code, stdout: chunks.join('').replace(/\u001b\[[0-9;]*m/g, '') };
}

/** The shared clean stack, its object moved into a module of its own. */
const STACK = cleanStack('clean');
const { objects: [TICKET], ...REST } = STACK;

const moduleOf = (exported: string, value: unknown) => `export const ${exported} = ${JSON.stringify(value, null, 2)};\n`;

/** A project no command warns about, so `--strict` answers for the one finding under test. */
const CLEAN: Readonly<Record<string, string>> = {
  'objectstack.config.ts': `import { defineStack } from '@objectstack/spec';
import * as objects from './src/objects';

export default defineStack({ ...${JSON.stringify(REST)}, objects: Object.values(objects) }, { strict: false });
`,
  'src/objects/index.ts': `export { Ticket } from './ticket.object';\n`,
  'src/objects/ticket.object.ts': moduleOf('Ticket', TICKET),
};
const FORGOTTEN = 'src/objects/forgotten.object.ts';
const FORGOTTEN_MODULE = moduleOf('Forgotten', { ...TICKET, name: 'clean_forgotten' });

let root = '';

/** A project directory with `files` written and `@objectstack/spec` linked; answers the config's path. */
function project(label: string, files: Readonly<Record<string, string>>): string {
  const dir = join(root, label);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: label, version: '0.0.0', private: true, type: 'module' }));
  linkSpec(dir);
  return join(dir, 'objectstack.config.ts');
}

async function unloadedPaths(config: string): Promise<string[]> {
  const { absolutePath, loadedFiles } = await loadConfig(config);
  return findUnloadedMetadataFiles(absolutePath, loadedFiles).map((row) => row.path);
}

let clean = '';
let forgotten = '';

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'os-unloaded-metadata-files-'));
  clean = project('clean', CLEAN);
  forgotten = project('forgotten', { ...CLEAN, [FORGOTTEN]: FORGOTTEN_MODULE });
});

afterAll(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

describe('findUnloadedMetadataFiles', { timeout: 60_000 }, () => {
  it('names every metadata file the config does not load, by the registry suffix, in path order', async () => {
    const config = project('several', {
      ...CLEAN,
      [FORGOTTEN]: FORGOTTEN_MODULE,
      'src/hooks/stamp.hook.ts': 'export const Stamp = {};\n',
      'src/mail/welcome.email-template.ts': 'export const Welcome = {};\n',
    });
    expect(await unloadedPaths(config)).toEqual([
      'src/hooks/stamp.hook.ts',
      'src/mail/welcome.email-template.ts',
      FORGOTTEN,
    ]);
  });

  it('is silent for a file that is not this project\'s metadata, or that the config does load', async () => {
    const config = project('silent', {
      ...CLEAN,
      // Imported for a constant, its definition exported by nobody: loaded, so a known limit.
      'src/objects/ticket.object.ts':
        `import { LABEL } from './limits.object';\nexport const Ticket = { ...${JSON.stringify(TICKET)}, label: LABEL };\n`,
      'src/objects/limits.object.ts': `export const LABEL = 'Ticket';\nexport const Limits = {};\n`,
      'src/objects/ticket.object.test.ts': 'export {};\n',
      'src/objects/__tests__/fake.object.ts': 'export {};\n',
      'src/objects/ambient.object.d.ts': 'export {};\n',
      'src/objects/helpers.ts': 'export {};\n',
      'src/plugins/other/package.json': '{ "name": "other" }',
      'src/plugins/other/thing.object.ts': 'export {};\n',
      'src/plugins/app/objectstack.config.ts': 'export default {};\n',
      'src/plugins/app/thing.object.ts': 'export {};\n',
      'scripts/outside.object.ts': 'export {};\n',
    });
    const { absolutePath, loadedFiles } = await loadConfig(config);
    expect(loadedFiles.some((file) => file.endsWith('limits.object.ts'))).toBe(true);
    expect(findUnloadedMetadataFiles(absolutePath, loadedFiles)).toEqual([]);
  });

  it('compares real paths, so a project opened through a symlink reports the same', async () => {
    const link = join(root, 'linked');
    symlinkSync(join(root, 'forgotten'), link, 'dir');
    expect(await unloadedPaths(join(link, 'objectstack.config.ts'))).toEqual([FORGOTTEN]);
  });

  it('a project with no src directory answers nothing', () => {
    const config = join(root, 'no-src', 'objectstack.config.ts');
    mkdirSync(join(root, 'no-src'));
    expect(findUnloadedMetadataFiles(config, [])).toEqual([]);
  });
});

// The first in-process command run loads oclif and the spec (~5 s on a shared box).
describe('the three authoring commands report it', { timeout: 60_000 }, () => {
  const row = { severity: 'warning', rule: RULE, path: FORGOTTEN };

  it('os validate: named on both faces, exit 0; --strict exits 1, and 0 on the clean project', async () => {
    const text = await run(Validate, [forgotten]);
    expect(text.code).toBe(0);
    expect(text.stdout).toContain(FORGOTTEN);

    const json = await run(Validate, [forgotten, '--json', '--strict']);
    expect(json.code).toBe(1);
    const payload = JSON.parse(json.stdout) as { valid: boolean; warnings: unknown[] };
    expect(payload.valid).toBe(true);
    expect(payload.warnings).toEqual([expect.objectContaining(row)]);

    const control = await run(Validate, [clean, '--json', '--strict']);
    expect(control.code).toBe(0);
    expect((JSON.parse(control.stdout) as { warnings: unknown[] }).warnings).toEqual([]);
  });

  it('os lint: an issue of severity warning; --strict exits 1, and 0 on the clean project', async () => {
    const text = await run(Lint, [forgotten]);
    expect(text.code).toBe(0);
    expect(text.stdout).toContain(FORGOTTEN);

    const json = await run(Lint, [forgotten, '--json', '--strict']);
    expect(json.code).toBe(1);
    expect((JSON.parse(json.stdout) as { issues: unknown[] }).issues).toEqual([expect.objectContaining(row)]);

    const control = await run(Lint, [clean, '--json', '--strict']);
    expect(control.code).toBe(0);
    expect((JSON.parse(control.stdout) as { issues: unknown[] }).issues).toEqual([]);
  });

  it('os build: named on both faces, and the build still succeeds', async () => {
    const out = join(root, 'forgotten', 'dist', 'objectstack.json');
    const text = await run(Compile, [forgotten, '--output', out]);
    expect(text.code).toBe(0);
    expect(text.stdout).toContain(FORGOTTEN);

    const json = await run(Compile, [forgotten, '--output', out, '--json']);
    expect(json.code).toBe(0);
    const payload = JSON.parse(json.stdout) as { success: boolean; warnings: unknown[] };
    expect(payload.success).toBe(true);
    expect(payload.warnings).toEqual([expect.objectContaining(row)]);
  });
});
