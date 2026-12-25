// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45158] Two stacks split into packages that the app runs as written, held at
 * the four commands that used to refuse them:
 *
 *  1. a menu entry opens a list that a SIBLING package gives the same object,
 *     while the entry's own package gives that object a list too
 *     (`view-ref-nav-view-missing`);
 *  2. a package's view and menu entry use an object that only the TOP LEVEL of
 *     the stack declares (`object-reference-unknown`).
 *
 * `os validate`, `os build` and `os lint` run in process, as oclif commands.
 * `os verify` is read at `judgeAuthorTimeRules`, the stage that refused both
 * before it boots anything; `verify-author-time-stage.test.ts` holds the command
 * to that stage's verdict. Each command also refuses the same stack with the one
 * name misspelt, or a pass here would hold of a check that stopped judging.
 *
 * What the run resolves, rule by rule, is `src/utils/artifact-packages.test.ts`.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { composeStacks, defineStack } from '@objectstack/spec';
// Clocked windows measure behaviour, never loading: the commands reach each of
// these through a dynamic import, so its first load is paid here
// (`pnpm check:test-source-alias`).
import '@objectstack/objectql/core';
import '@objectstack/platform-objects/identity';
import '@objectstack/plugin-security';
import '@objectstack/runtime';
import '@objectstack/spec/migrations';
import Compile from '../src/commands/compile.js';
import Lint from '../src/commands/lint.js';
import Validate from '../src/commands/validate.js';
import { judgeAuthorTimeRules, VERIFY_RULE_COMMAND } from '../src/utils/author-time-rules.js';
import { linkSpec } from './helpers/define-stack-fixture.js';

const CLI_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');

class ExitCalled extends Error {
  constructor(readonly code: number) { super(`process.exit(${code})`); }
}

interface Runnable { run(argv: string[], options: { root: string }): Promise<unknown> }

async function exitOf(command: Runnable, argv: string[]): Promise<{ code: number; out: string }> {
  const chunks: string[] = [];
  const log = vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => { chunks.push(a.map(String).join(' ')); });
  const write = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown, ...rest: unknown[]) => {
    chunks.push(String(chunk));
    (rest.find((a) => typeof a === 'function') as ((e?: Error | null) => void) | undefined)?.(null);
    return true;
  }) as never);
  const exit = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => { throw new ExitCalled(code ?? 0); }) as never);
  const saved = process.exitCode;
  process.exitCode = undefined;
  let code = 0;
  try {
    await command.run(argv, { root: CLI_ROOT });
    code = Number(process.exitCode ?? 0);
  } catch (error) {
    const asked = error instanceof ExitCalled ? error.code : (error as { oclif?: { exit?: unknown } }).oclif?.exit;
    if (typeof asked !== 'number') throw error;
    code = asked;
  } finally {
    log.mockRestore();
    write.mockRestore();
    exit.mockRestore();
    process.exitCode = saved;
  }
  return { code, out: chunks.join('\n') };
}

const manifest = (id: string, extra: Record<string, unknown> = {}) => ({
  id: `com.example.pp.${id}`, name: `pp ${id}`, namespace: 'pp', version: '1.0.0', type: 'module',
  engines: { protocol: '^19' }, ...extra,
});
const OBJECTS = [{
  name: 'pp_order', label: 'Order', pluralLabel: 'Orders', sharingModel: 'private',
  fields: { name: { type: 'text', label: 'Order Number', required: true } },
}];
const views = (object: string, key: string) => [{
  object,
  listViews: { [key]: { label: key, type: 'grid', data: { provider: 'object', object }, columns: ['name'] } },
}];
const apps = (viewName: string) => [{
  name: 'pp_desk', label: 'Desk',
  navigation: [{ id: 'nav_order', type: 'object', objectName: 'pp_order', viewName, label: 'Orders' }],
}];

/** Stack 1. `viewName` is a list of the `orders` package; the entry is in `desk`. */
const siblingList = (viewName: string) => composeStacks([
  defineStack({ manifest: manifest('orders'), objects: OBJECTS, views: views('pp_order', 'mine') } as never),
  defineStack({
    manifest: manifest('desk', { type: 'app', dependencies: { 'com.example.pp.orders': '^1.0.0' } }),
    views: views('pp_order', 'extra'),
    apps: apps(viewName),
  } as never),
], { manifest: 'preserve' }) as unknown as Record<string, unknown>;

/** Stack 2. `object` is the top level's; the view and the entry on it are in `desk`. */
const topLevelObject = (object: string) => defineStack({
  manifest: manifest('app', { type: 'app' }),
  objects: OBJECTS,
  packages: [{ manifest: { ...manifest('desk', { type: 'app' }), views: views(object, 'mine'), apps: apps('mine') } }],
} as never, { strict: false }) as unknown as Record<string, unknown>;

const CASES = [
  { title: 'a menu entry on a list a sibling package gives the same object', right: siblingList('mine'), wrong: siblingList('mnie'), rule: 'view-ref-nav-view-missing' },
  { title: 'a view and a menu entry on an object only the top level declares', right: topLevelObject('pp_order'), wrong: topLevelObject('pp_ordr'), rule: 'object-reference-unknown' },
];

describe('a stack split into packages passes the four commands (#45158)', () => {
  let dir: string;
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'os-package-run-context-'));
    linkSpec(dir);
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'package-run-context', private: true, type: 'module' }));
    // The first run of a command loads what it imports on demand.
    const file = configFile('warm', CASES[0].right);
    for (const [command, extra] of [[Validate, []], [Compile, ['--output', join(dir, 'dist', 'warm.json')]], [Lint, []]] as const) {
      await exitOf(command as unknown as Runnable, [file, '--json', ...extra]);
    }
  }, 120_000);
  afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

  /** The stack as a config module. `defineStack` re-declares a composed stack as it is. */
  const configFile = (name: string, stack: Record<string, unknown>): string => {
    const file = join(dir, `${name}.config.ts`);
    writeFileSync(
      file,
      `import { defineStack } from '@objectstack/spec';\nexport default defineStack(${JSON.stringify(stack)}, { strict: false });\n`,
    );
    return file;
  };

  CASES.forEach(({ title, right, wrong, rule }, i) => {
    it(title, async () => {
      const files = { right: configFile(`right-${i}`, right), wrong: configFile(`wrong-${i}`, wrong) };
      const output = ['--output', join(dir, 'dist', 'objectstack.json')];
      for (const [name, command, extra] of [['validate', Validate, []], ['build', Compile, output], ['lint', Lint, []]] as const) {
        const passed = await exitOf(command as unknown as Runnable, [files.right, '--json', ...extra]);
        expect(passed.code, `os ${name}:\n${passed.out}`).toBe(0);
        const refused = await exitOf(command as unknown as Runnable, [files.wrong, '--json', ...extra]);
        expect(refused.code, `os ${name} accepted the misspelt name:\n${refused.out}`).toBe(1);
        expect(refused.out, `os ${name}`).toContain(rule);
      }

      expect(judgeAuthorTimeRules(VERIFY_RULE_COMMAND, right, dir).refusal).toBeNull();
      const verdict = judgeAuthorTimeRules(VERIFY_RULE_COMMAND, wrong, dir).refusal;
      expect(verdict !== null && 'errors' in verdict ? verdict.errors.map((f) => f.rule) : verdict).toEqual([rule]);
    });
  });
});
