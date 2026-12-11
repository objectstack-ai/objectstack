// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The shared clean stack (`test/helpers/clean-stack.ts`) draws NOTHING from
 * `os validate` or `os lint`, under every namespace a caller builds it with.
 *
 * This is the per-PR half of the clean fixture the nightly e2e files use for
 * their "nothing to warn about" controls. Those files run only in the nightly
 * tiers, so a new author-time rule that fires on their clean stack would
 * otherwise go red a day after it merged, on a commit nobody is watching. Here
 * it goes red on the PR that adds the rule. The fix is in the helper (give the
 * clean stack what the new rule asks for), never in the rule's severity.
 *
 * Both commands run in-process (`Command.run`), the way
 * `validate-flow-region-shape.test.ts` runs them: the same command code the
 * CLI runs, without a process start per run. The flags are the strictest the
 * e2e controls use: `--strict` turns any warning into a failing exit, and the
 * assertions read the whole advisory set, not one class of it.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Lint from '../src/commands/lint';
import Validate from '../src/commands/validate';
import { linkSpec } from './helpers/define-stack-fixture.js';
import { CLEAN_STACK_NAMESPACES, cleanStack, cleanStackSource, type CleanStackNamespace } from './helpers/clean-stack.js';
// Pay the dynamic `import()`s the validate reach makes at MODULE LOAD, not inside a clocked case
// (`scripts/check-test-source-alias.mjs`, the clocked-window rule).
import '@objectstack/objectql/core';
import '@objectstack/plugin-security';
import '@objectstack/spec/migrations';

const CLI_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');

interface Run {
  code: number;
  stdout: string;
}

async function run(command: typeof Validate | typeof Lint, argv: string[]): Promise<Run> {
  const chunks: string[] = [];
  const spy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown, ...rest: unknown[]) => {
    chunks.push(String(chunk));
    const done = rest.find((a) => typeof a === 'function') as ((e?: Error | null) => void) | undefined;
    done?.(null);
    return true;
  }) as never);
  const exitCodeBefore = process.exitCode;
  process.exitCode = undefined;
  let code = 0;
  try {
    await command.run(argv, { root: CLI_ROOT });
    // `os lint --json` reports its verdict through `process.exitCode`.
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

function payloadOf(r: Run, label: string): Record<string, unknown> {
  try {
    return JSON.parse(r.stdout) as Record<string, unknown>;
  } catch {
    throw new Error(`${label}: stdout was not one JSON document (exit ${r.code})\n${r.stdout}`);
  }
}

let root = '';
const configs = {} as Record<CleanStackNamespace, string>;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'os-clean-stack-'));
  for (const ns of CLEAN_STACK_NAMESPACES) {
    const dir = join(root, ns);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'objectstack.config.ts'), cleanStackSource(cleanStack(ns)));
    linkSpec(dir);
    configs[ns] = join(dir, 'objectstack.config.ts');
  }
});

afterAll(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

describe('the shared clean stack draws nothing from os validate or os lint', () => {
  for (const ns of CLEAN_STACK_NAMESPACES) {
    it(`${ns}: os validate --json --strict exits 0 with no error, warning or notice`, async () => {
      const r = await run(Validate, [configs[ns], '--json', '--strict']);
      const payload = payloadOf(r, `validate ${ns}`);
      const said = JSON.stringify(payload, null, 2);
      expect(payload.warnings ?? [], `the clean stack drew advisories — give it what the rule asks for:\n${said}`).toEqual([]);
      expect(payload.errors ?? [], said).toEqual([]);
      expect(payload.conversions ?? [], said).toEqual([]);
      expect(payload.protocolVersionGap ?? null, said).toBeNull();
      expect(r.code, said).toBe(0);
    }, 60_000);

    it(`${ns}: os lint --json --strict reports zero findings and passes`, async () => {
      const r = await run(Lint, [configs[ns], '--json', '--strict']);
      const payload = payloadOf(r, `lint ${ns}`);
      const said = JSON.stringify(payload.issues ?? payload, null, 2);
      expect(payload.total, `the clean stack drew lint findings — give it what the rule asks for:\n${said}`).toBe(0);
      expect(payload.passed, said).toBe(true);
      expect(r.code, said).toBe(0);
    }, 60_000);
  }
});
