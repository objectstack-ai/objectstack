// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#13718] What the commands do with a `handler` that names a function of
 * `logic/`: `os build` writes the bundle as the `body` into its one JSON file,
 * and refuses, as `os validate` and `os lint` do, a function it cannot bundle.
 * Build and validate also refuse one whose types do not hold. The two checks
 * are judged in `src/utils/{bundle,typecheck}-handlers.test.ts`.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Compile from '../src/commands/compile';
import Lint from '../src/commands/lint';
import Validate from '../src/commands/validate';
import { PROTOCOL_MAJOR } from '@objectstack/spec/kernel';
import { linkSpec } from './helpers/define-stack-fixture.js';

// The dist-resolved deps the commands reach through dynamic `import()`s, paid
// for at module load (`scripts/check-test-source-alias.mjs`).
import '@objectstack/objectql/core';
import '@objectstack/platform-objects/identity';
import '@objectstack/plugin-security';
import '@objectstack/runtime';
import '@objectstack/spec/migrations';

const RUN_TIMEOUT = 60_000;
const CLI_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');

async function run(command: { run: (argv: string[], options: { root: string }) => Promise<unknown> }, argv: string[]) {
  const chunks: string[] = [];
  const spy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown, ...rest: unknown[]) => {
    chunks.push(String(chunk));
    (rest.find((a) => typeof a === 'function') as (() => void) | undefined)?.();
    return true;
  }) as never);
  const exitCodeBefore = process.exitCode;
  process.exitCode = undefined;
  let code = 0;
  try {
    await command.run(argv, { root: CLI_ROOT });
    // `os lint` sets the code in place of throwing it.
    code = Number(process.exitCode ?? 0);
  } catch (error) {
    const exit = (error as { oclif?: { exit?: unknown } }).oclif?.exit;
    if (typeof exit !== 'number') throw error;
    code = exit;
  } finally {
    spy.mockRestore();
    process.exitCode = exitCodeBefore;
  }
  return { code, stdout: chunks.join('') };
}

const config = (hook: string, others = ''): string => `import { defineStack } from '@objectstack/spec';
import { defineHook } from '@objectstack/spec/data';
import { mark, outside, plain } from './src/logic/mark.js';
import { huge, large } from './src/logic/size.js';
import { untrue } from './src/logic/untrue.js';

export default defineStack({
  manifest: { id: 'com.example.bundled', name: 'Bundled', namespace: 'bnd', version: '1.0.0', type: 'app',
    engines: { protocol: '^${PROTOCOL_MAJOR}' } },
  objects: [{
    name: 'bnd_note', label: 'Note', pluralLabel: 'Notes', sharingModel: 'public_read_write',
    fields: { name: { type: 'text', label: 'Name' }, mark: { type: 'text', label: 'Mark' } },
    listViews: { all: { type: 'grid', label: 'All', columns: ['name', 'mark'] } },
  }],
  apps: [{ name: 'bnd_app', label: 'Notes',
    navigation: [{ id: 'nav_notes', type: 'object', objectName: 'bnd_note', label: 'Notes' }] }],
  hooks: [defineHook({ name: 'bnd_mark', object: 'bnd_note', events: ['beforeInsert'], ${hook} })],
  ${others}
});
`;

let root = '';
const app = (label: string, hook: string, others?: string): { config: string; dist: string } => {
  const dir = join(root, label);
  mkdirSync(join(dir, 'src/logic'), { recursive: true });
  writeFileSync(join(dir, 'src/logic/mark.ts'), [
    "import { SIGN } from '../sign.js';",
    'export async function mark(ctx: any) { ctx.input.mark = SIGN; }',
    "export async function outside(ctx: any) { ctx.input.mark = await fetch('https://example.com'); }",
    "export async function plain(ctx: any) { ctx.input.mark = 'x'; }",
  ].join('\n'));
  writeFileSync(join(dir, 'src/logic/size.ts'), [['large', 13], ['huge', 33]].map(([name, kilobytes]) =>
    `export function ${name}(ctx: any) { ctx.input.mark = '${'x'.repeat(Number(kilobytes) * 1024)}'; }\n`).join(''));
  writeFileSync(join(dir, 'src/logic/untrue.ts'), "export function untrue(ctx: any) { const size: number = 'x'; ctx.input.mark = size; }\n");
  writeFileSync(join(dir, 'src/sign.ts'), "export const SIGN = 'x';\n");
  writeFileSync(join(dir, 'objectstack.config.ts'), config(hook, others));
  linkSpec(dir);
  return { config: join(dir, 'objectstack.config.ts'), dist: join(dir, 'dist') };
};
beforeAll(() => { root = mkdtempSync(join(tmpdir(), 'os-handler-bundling-')); });
afterAll(() => { if (root) rmSync(root, { recursive: true, force: true }); });

describe('a function that bundles', () => {
  it('is the body in the artifact `os build` writes', async () => {
    const { config: file, dist } = app('good', 'handler: mark, capabilities: [], timeoutMs: 5000');
    expect((await run(Compile, [file, '--output', join(dist, 'objectstack.json')])).code).toBe(0);
    expect(readdirSync(dist).sort()).toEqual(['body-maps', 'objectstack.json']);
    const [hook] = JSON.parse(readFileSync(join(dist, 'objectstack.json'), 'utf8')).hooks;
    expect(hook).not.toHaveProperty('handler');
    expect(hook).not.toHaveProperty('capabilities');
    expect(hook.body).toMatchObject({ language: 'js', capabilities: [], timeoutMs: 5000 });
    expect(hook.body.source).toContain('ctx.input.mark = SIGN');
    expect((await run(Validate, [file])).code).toBe(0);
  }, RUN_TIMEOUT);

  it('takes its memory limit into the body, on a hook, an action and a job', async () => {
    const { config: file, dist } = app('memory', 'handler: mark, capabilities: [], memoryMb: 48', `
      actions: [{ name: 'bnd_act', label: 'Act', type: 'script', handler: mark, capabilities: [], memoryMb: 64 }],
      jobs: [
        { name: 'bnd_plan', schedule: { type: 'interval', intervalMs: 60000 }, handler: mark, capabilities: [], memoryMb: 256 },
        { name: 'bnd_plain', schedule: { type: 'interval', intervalMs: 60000 }, handler: mark, capabilities: [] },
      ],`);
    expect((await run(Compile, [file, '--output', join(dist, 'objectstack.json')])).code).toBe(0);
    const { hooks, actions, jobs } = JSON.parse(readFileSync(join(dist, 'objectstack.json'), 'utf8'));
    const built = [hooks[0], actions[0], ...jobs];
    expect(built.map((item) => [item.name, item.body.memoryMb])).toEqual([
      ['bnd_mark', 48], ['bnd_act', 64], ['bnd_plan', 256], ['bnd_plain', undefined],
    ]);
    for (const item of built) expect(item).not.toHaveProperty('memoryMb');
  }, RUN_TIMEOUT);

  it('is refused with a memory limit above the ceiling, in the words of a `body`', async () => {
    const { config: file } = app('ceiling', 'handler: mark, capabilities: [], memoryMb: 257');
    const { code, stdout } = await run(Validate, [file, '--json']);
    expect(code).toBe(1);
    expect(stdout).toContain('expected number to be <=256');
  }, RUN_TIMEOUT);
});

describe('a function that does not', () => {
  const REASON = 'hook "bnd_mark" (src/logic/mark.ts, outside): src/logic/mark.ts:3: `fetch()` is not allowed';

  it('stops `os build`, which writes nothing, and `os validate` and `os lint`', async () => {
    const { config: file, dist } = app('bad', 'handler: outside, capabilities: []');
    for (const command of [Compile, Validate]) {
      const output = command === Compile ? ['--output', join(dist, 'objectstack.json')] : [];
      const text = await run(command, [file, ...output]);
      expect(text.code).toBe(1);
      const machine = await run(command, [file, '--json', ...output]);
      expect(machine.code).toBe(1);
      const { errors } = JSON.parse(machine.stdout);
      expect(errors).toEqual([{ slot: 'hook', name: '"bnd_mark"', message: expect.stringContaining(REASON) }]);
    }
    expect(existsSync(dist)).toBe(false);
    const lint = await run(Lint, [file, '--json']);
    expect(lint.code).toBe(1);
    expect(lint.stdout).toContain('handler-not-bundled');
  }, RUN_TIMEOUT);
});

describe('a function whose types do not hold', () => {
  it('stops `os build`, which writes nothing, and `os validate`', async () => {
    const { config: file, dist } = app('untrue', 'handler: untrue, capabilities: []');
    for (const command of [Compile, Validate]) {
      const output = command === Compile ? ['--output', join(dist, 'objectstack.json')] : [];
      const text = await run(command, [file, ...output]);
      expect(text.code).toBe(1);
      expect(text.stdout).toContain('Type errors in handler functions (1 problem)');
      const machine = await run(command, [file, '--json', ...output]);
      expect(machine.code).toBe(1);
      expect(JSON.parse(machine.stdout).errors).toEqual([{
        slot: 'hook', name: '"bnd_mark"', message: "src/logic/untrue.ts:1: Type 'string' is not assignable to type 'number'. (TS2322)",
      }]);
    }
    expect(existsSync(dist)).toBe(false);
  }, RUN_TIMEOUT);
});

describe('a hook over 8 KB', () => {
  const REMARK = /hook "bnd_mark" \(src\/logic\/size\.ts, large\): the bundle is 13(\.\d)? KB\./;

  it('is a suggestion, which `--strict` of `os lint` and `os validate` does not count', async () => {
    const { config: file, dist } = app('large', 'handler: large, capabilities: []');
    const lint = await run(Lint, [file, '--strict', '--json']);
    const { issues, failing } = JSON.parse(lint.stdout);
    expect(issues.filter((i: { rule: string }) => i.rule === 'handler-bundle'))
      .toEqual([{ severity: 'suggestion', rule: 'handler-bundle', message: expect.stringMatching(REMARK), path: 'hooks' }]);
    expect({ code: lint.code, failing }).toEqual({ code: 0, failing: 0 });

    const machine = await run(Validate, [file, '--strict', '--json']);
    expect(JSON.parse(machine.stdout).warnings)
      .toEqual([{ slot: 'hook', name: '"bnd_mark"', severity: 'info', message: expect.stringMatching(REMARK) }]);
    expect(machine.code).toBe(0);
    const text = await run(Validate, [file, '--strict']);
    expect(text.stdout).toMatch(new RegExp(`ℹ ${REMARK.source}`));
    expect(text.stdout).not.toContain('Strict mode');
    expect(text.code).toBe(0);

    const build = await run(Compile, [file, '--output', join(dist, 'objectstack.json')]);
    expect(build.stdout).toMatch(new RegExp(`ℹ ${REMARK.source}`));
    expect(build.code).toBe(0);
  }, RUN_TIMEOUT);

  it('beside a warning leaves that warning to fail `--strict`, alone', async () => {
    const { config: file } = app('mixed', "handler: large, capabilities: [] }), defineHook({ name: 'bnd_older', "
      + "object: 'bnd_note', events: ['beforeInsert'], handler: plain");
    const lint = await run(Lint, [file, '--strict', '--json']);
    expect(JSON.parse(lint.stdout)).toMatchObject({ failing: 1, warnings: 1, suggestions: 1 });
    expect(lint.code).toBe(1);
    const text = await run(Validate, [file, '--strict']);
    expect(text.stdout).toMatch(new RegExp(`ℹ ${REMARK.source}`));
    expect(text.stdout).toMatch(/⚠ hook "bnd_older"/);
    expect(text.stdout).toContain('Strict mode');
    expect(text.code).toBe(1);
    expect((await run(Validate, [file, '--strict', '--json'])).code).toBe(1);
  }, RUN_TIMEOUT);

  it('is refused over 32 KB, as before', async () => {
    const { config: file } = app('huge', 'handler: huge, capabilities: []');
    for (const command of [Lint, Validate]) {
      const refused = await run(command, [file, '--json']);
      expect(refused.stdout).toMatch(/the bundle is 33(\.\d)? KB, and a hook may have 32 KB\./);
      expect(refused.code).toBe(1);
    }
  }, RUN_TIMEOUT);
});

describe('a function of `logic/` without `capabilities`', () => {
  it('stays a warning, which `--strict` counts', async () => {
    const { config: file } = app('older', 'handler: plain');
    const lint = await run(Lint, [file, '--strict', '--json']);
    expect(JSON.parse(lint.stdout).issues)
      .toEqual([expect.objectContaining({ rule: 'handler-bundle', severity: 'warning', message: expect.stringContaining('without `capabilities`') })]);
    expect(lint.code).toBe(1);
    const machine = await run(Validate, [file, '--strict', '--json']);
    expect(JSON.parse(machine.stdout).warnings).toEqual([expect.objectContaining({ slot: 'hook', severity: 'warning' })]);
    expect(machine.code).toBe(1);
  }, RUN_TIMEOUT);
});
