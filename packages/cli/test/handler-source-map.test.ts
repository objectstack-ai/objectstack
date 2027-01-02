// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The place of a failure in a bundled `handler`, from the build to the log.
 *
 * `os build` writes the source map beside the artifact and not into it; the test
 * kit, which boots that artifact, logs the file and the line of a throw two
 * imports deep; `os locate` reads the same place out of a production log.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import fs, { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import Compile from '../src/commands/compile';
import Locate from '../src/commands/locate';
import { bodyChecksum } from '../src/utils/body-maps';
import { linkSpec } from './helpers/define-stack-fixture.js';

// The dist-resolved deps the commands reach through dynamic `import()`s, paid
// for at module load (`scripts/check-test-source-alias.mjs`).
import '@objectstack/objectql/core';
import '@objectstack/platform-objects/identity';
import '@objectstack/plugin-security';
import '@objectstack/runtime';
import '@objectstack/spec/migrations';

const CLI_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');

/** What `fn` answered, and what the process printed meanwhile. */
async function printedBy<T>(fn: () => Promise<T>): Promise<{ answer: T; printed: string }> {
  let printed = '';
  const spies = [process.stdout, process.stderr].map((stream) =>
    vi.spyOn(stream, 'write').mockImplementation(((chunk: unknown, ...rest: unknown[]) => {
      printed += String(chunk);
      (rest.find((a) => typeof a === 'function') as (() => void) | undefined)?.();
      return true;
    }) as never));
  const log = vi.spyOn(console, 'log').mockImplementation((...args) => { printed += `${args.join(' ')}\n`; });
  try {
    return { answer: await fn(), printed };
  } finally {
    for (const spy of [...spies, log]) spy.mockRestore();
  }
}

async function run(command: { run: (argv: string[], options: { root: string }) => Promise<unknown> }, argv: string[]) {
  const { answer: code, printed } = await printedBy(async () => {
    try {
      await command.run(argv, { root: CLI_ROOT });
      return 0;
    } catch (error) {
      const exit = (error as { oclif?: { exit?: unknown } }).oclif?.exit;
      if (typeof exit !== 'number') throw error;
      return exit;
    }
  });
  return { code, printed };
}

const FILES: Record<string, string> = {
  'src/logic/guard.ts': [
    "import { stockAfter } from './stock.js';",
    '',
    'export async function guard(ctx: any): Promise<void> {',
    '  ctx.input.left = stockAfter(ctx.input.qty);',
    '}',
  ].join('\n'),
  'src/logic/stock.ts': [
    "import { price } from './price.js';",
    '',
    'interface Left { left: number }',
    '',
    'export function stockAfter(qty: number): number {',
    '  const result: Left = { left: price(qty) };',
    '  return result.left;',
    '}',
  ].join('\n'),
  'src/logic/price.ts': [
    '/** What a quantity costs. */',
    'type Rates = { rate: number } | undefined;',
    '',
    'export function price(qty: number): number {',
    '  const rates = undefined as Rates;',
    '  const 数量 = qty; return \'😀😀😀😀😀😀\'.length * 数量 * rates!.rate;',
    '}',
  ].join('\n'),
  'objectstack.config.ts': `import { defineStack } from '@objectstack/spec';
import { defineHook } from '@objectstack/spec/data';
import { guard } from './src/logic/guard.js';

export default defineStack({
  manifest: { id: 'com.example.mapped', name: 'Mapped', namespace: 'mpd', version: '1.0.0', type: 'app' },
  objects: [{
    name: 'mpd_note', label: 'Note', pluralLabel: 'Notes', sharingModel: 'public_read_write',
    fields: { qty: { type: 'number', label: 'Quantity' }, left: { type: 'number', label: 'Left' } },
  }],
  hooks: [defineHook({ name: 'mpd_guard', object: 'mpd_note', events: ['beforeInsert'], handler: guard, capabilities: [] })],
});
`,
};
const WRITTEN = 'src/logic/price.ts:6:55 (called from src/logic/stock.ts:6:32; src/logic/guard.ts:4:20)';

let dir = '';
let artifact = '';
let source = '';
let stack: VerifyStack;
let failure = '';
let answer = '';
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'os-source-map-'));
  mkdirSync(join(dir, 'src/logic'), { recursive: true });
  for (const [file, text] of Object.entries(FILES)) writeFileSync(join(dir, file), text);
  linkSpec(dir);
  artifact = join(dir, 'dist/objectstack.json');
  // A map of an older build, and a file that is not one of ours.
  mkdirSync(join(dir, 'dist/body-maps'), { recursive: true });
  writeFileSync(join(dir, 'dist/body-maps', `${'0'.repeat(64)}.json`), '{}');
  writeFileSync(join(dir, 'dist/body-maps/notes.txt'), 'mine');
  const built = await run(Compile, [join(dir, 'objectstack.config.ts'), '--output', artifact]);
  expect(built.code, built.printed).toBe(0);
  source = JSON.parse(readFileSync(artifact, 'utf8')).hooks[0].body.source;

  stack = await bootStack({ manifest: { id: 'com.example.mapped' } }, { artifact });
  const token = await stack.signIn();
  const { answer: text, printed } = await printedBy(async () =>
    (await stack.apiAs(token, 'POST', '/data/mpd_note', { qty: 2 })).text());
  answer = text;
  failure = printed.split('\n').find((line) => line.includes('sandboxed hook threw')) ?? '';
}, 180_000);
afterAll(async () => {
  await stack?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('the place of a failure in a bundled handler', () => {
  it('the build keeps the map of each body beside the artifact, and says nothing of it inside', () => {
    expect(readdirSync(join(dir, 'dist')).sort()).toEqual(['body-maps', 'objectstack.json']);
    expect(readdirSync(join(dir, 'dist/body-maps')).sort()).toEqual([`${bodyChecksum(source)}.json`, 'notes.txt']);
    expect(readFileSync(artifact, 'utf8')).not.toMatch(/mappings|body-maps|sourceMappingURL|checksum/);
  });

  it('the test kit logs the file and line of a throw two imports deep, and the answer does not', () => {
    expect(failure).toContain(`"source":"${WRITTEN}"`);
    expect(answer).not.toMatch(/src\/logic|checksum|line \d/);
  });

  it('`os locate` finds the same place in a log without it', async () => {
    const log = join(dir, 'server.log');
    writeFileSync(log, `INFO started\n${failure.replace(/"source":"[^"]*",/, '')}\n${failure}\n`);
    const { code, printed } = await run(Locate, [log, '--artifact', artifact]);
    expect(printed.split('\n').map((line) => line.trim())).toEqual([
      expect.stringMatching(/^hook 'mpd_guard' line \d+, column \d+ \(called from /),
      'src/logic/price.ts:6:55',
      'called from src/logic/stock.ts:6:32',
      'called from src/logic/guard.ts:4:20',
      '',
    ]);
    expect(code).toBe(0);
  });

  it('`os locate` reads a piped log when no file is named', async () => {
    const stdin = Object.getOwnPropertyDescriptor(process, 'stdin')!;
    const read = fs.readFileSync;
    // Both readers of standard input: the command, and oclif, which offers it as the missing argument.
    Object.defineProperty(process, 'stdin', { configurable: true, value: Readable.from([failure]) });
    const spy = vi.spyOn(fs, 'readFileSync').mockImplementation(((file: never, options: never) =>
      (file === 0 ? failure : read(file, options))) as never);
    try {
      const { code, printed } = await run(Locate, ['--artifact', artifact]);
      expect(printed).toContain('  src/logic/price.ts:6:55\n');
      expect(code).toBe(0);
    } finally {
      spy.mockRestore();
      Object.defineProperty(process, 'stdin', stdin);
    }
  });

  it('`os locate` says when the build is not the one that ran, and when the log names no body', async () => {
    const log = join(dir, 'other.log');
    writeFileSync(log, failure.replace(/"checksum":"[0-9a-f]{12}"/, '"checksum":"0123456789ab"'));
    const other = await run(Locate, [log, '--artifact', artifact]);
    expect(other).toMatchObject({ code: 1, printed: expect.stringContaining('no source map for 0123456789ab') });
    writeFileSync(log, 'INFO started\n');
    expect(await run(Locate, [log, '--artifact', artifact])).toMatchObject({ code: 1 });
  });
});
