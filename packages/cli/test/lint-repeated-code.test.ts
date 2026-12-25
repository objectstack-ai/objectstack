// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `repeated-code` on the two faces of `os lint`: the console lists ten blocks
 * and counts the rest, `--json` lists all, and neither fails the run. What is
 * a repeated block is `src/lint/repeated-code.test.ts`'s.
 */

import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Lint from '../src/commands/lint';
import { linkSpec } from './helpers/define-stack-fixture.js';

const CLI_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const BLOCKS = 12;
const TIMEOUT = 60_000;

let dir = '';
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'os-lint-repeated-'));
  mkdirSync(join(dir, 'src'));
  // The first line of each body is the file's own, so the blocks stay apart.
  const functions = (name: string) => Array.from({ length: BLOCKS }, (_, n) =>
    `export function f${n}(out: number[]) {\n  const ${name}${n} = 0;\n${[1, 2, 3, 4, 5].map((i) => `  out.push(${n * 10 + i});`).join('\n')}\n}`).join('\n');
  for (const name of ['one', 'two']) writeFileSync(join(dir, 'src', `${name}.ts`), functions(name));
  writeFileSync(join(dir, 'objectstack.config.ts'), `import { defineStack } from '@objectstack/spec';
import { f0 as one } from './src/one.js';
import { f0 as two } from './src/two.js';

one([]);
two([]);
export default defineStack({
  manifest: { id: 'com.example.repeated', name: 'Repeated', namespace: 'rpt', version: '1.0.0', type: 'app', engines: { protocol: '*' } },
});
`);
  linkSpec(dir);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

async function lint(...flags: string[]): Promise<{ code: number; printed: string }> {
  let printed = '';
  let code = 0;
  const print = (chunk: unknown) => { printed += String(chunk); };
  const spies = [
    vi.spyOn(console, 'log').mockImplementation((...args) => print(`${args.join(' ')}\n`)),
    vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown, ...rest: unknown[]) => {
      print(chunk);
      (rest.find((arg) => typeof arg === 'function') as (() => void) | undefined)?.();
      return true;
    }) as never),
    vi.spyOn(process, 'exit').mockImplementation(((status?: number) => { code = status ?? 0; }) as never),
  ];
  try {
    await Lint.run([join(dir, 'objectstack.config.ts'), '--strict', ...flags], { root: CLI_ROOT });
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
  return { code, printed };
}

it('lists the ten largest on the console and counts the others', async () => {
  const { code, printed } = await lint();
  expect(code, printed).toBe(0);
  expect(printed.match(/the same 5 lines of code are in 2 places: src\/one\.ts:\d+, src\/two\.ts:\d+/g)).toHaveLength(10);
  expect(printed).toContain('2 smaller block(s) not listed');
}, TIMEOUT);

it('lists all of them in the JSON, with their places', async () => {
  const { code, printed } = await lint('--json');
  expect(code, printed).toBe(0);
  const { passed, issues } = JSON.parse(printed) as { passed: boolean; issues: { rule: string; places?: string[] }[] };
  expect(passed).toBe(true);
  const repeated = issues.filter(({ rule }) => rule === 'repeated-code');
  expect(repeated).toHaveLength(BLOCKS);
  expect(repeated[0].places).toEqual(['src/one.ts:3', 'src/two.ts:3']);
}, TIMEOUT);
