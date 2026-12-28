// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42788] `os validate` and `os build` refuse an object extension that would
 * stop people from signing up: the marketplace install door's own judge
 * (`judgeExtensionSignUp`), over the walk `utils/extension-sign-up-refusals.ts`
 * takes, whose own file pins which packages and objects it judges.
 *
 * What is pinned here is the two commands: each refused setting exits 1 from
 * `os validate` with one located row; `os build` answers the same rows and the
 * same exit code and writes NOTHING to `dist/`. The neighbouring settings that
 * work validate and build. A setting the package's own hook may satisfy passes
 * both with a warning. Both commands run in-process (`Command.run`), not as
 * spawned CLIs.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Compile from '../src/commands/compile';
import Validate from '../src/commands/validate';
import { defineStackSource, linkSpec } from './helpers/define-stack-fixture.js';

// Pay the first transform of the dist-resolved deps the commands reach through
// dynamic `import()`s at MODULE LOAD, not inside a clocked case
// (`scripts/check-test-source-alias.mjs`).
import '@objectstack/objectql/core';
import '@objectstack/platform-objects/identity';
import '@objectstack/plugin-security';
import '@objectstack/runtime';
import '@objectstack/spec/migrations';

const CLI_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const APP = 'com.acme.people';

interface Run {
  /** The exit code `this.exit(n)` threw, or 0 when the command returned. */
  code: number;
  stdout: string;
}

/** Runs one command in-process; stdout captured ANSI-free, the write callback honoured. */
async function run(command: typeof Compile | typeof Validate, argv: string[]): Promise<Run> {
  const chunks: string[] = [];
  const spy = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown, ...rest: unknown[]) => {
    chunks.push(String(chunk));
    const done = rest.find((a) => typeof a === 'function') as ((e?: Error | null) => void) | undefined;
    done?.(null);
    return true;
  }) as never);
  const exitCodeBefore = process.exitCode;
  let code = 0;
  try {
    await command.run(argv, { root: CLI_ROOT });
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

const json = (r: Run, label: string): Record<string, any> => {
  try {
    return JSON.parse(r.stdout) as Record<string, any>;
  } catch {
    throw new Error(`${label}: stdout was not one JSON document (exit ${r.code})\n${r.stdout}`);
  }
};

const cel = (source: string) => ({ dialect: 'cel', source });
const text = (over: Record<string, unknown>) => ({ acme_code: { type: 'text', label: 'Code', ...over } });
const FIELD = 'objectExtensions[0].fields.acme_code';
const INDEX = 'objectExtensions[0].indexes[0]';
const RULE = 'objectExtensions[0].validations[0]';
const rule = (source: string) => ({ type: 'script', name: 'acme_rule', label: 'Rule', message: 'Give the person a code.', condition: cel(source) });

/** The `sys_user` extension of each refused setting, with the row both commands answer: path, rule. */
const REFUSED: Record<string, [Record<string, unknown>, string, string]> = {
  required: [{ fields: text({ required: true }) }, FIELD, 'required'],
  requiredCurrentUser: [{ fields: { acme_code: { type: 'lookup', label: 'By', reference: 'sys_user', required: true, defaultValue: 'current_user' } } }, FIELD, 'required'],
  requiredWhen: [{ fields: text({ requiredWhen: cel("record.role == 'user'") }) }, FIELD, 'required-when'],
  defaultRefused: [{ fields: { acme_code: { type: 'number', label: 'Code', min: 5, defaultValue: 1 } } }, FIELD, 'default-refused'],
  notNull: [{ fields: text({ storage: { notNull: true } }) }, FIELD, 'not-null'],
  uniqueField: [{ fields: text({ unique: true, defaultValue: 'x' }) }, FIELD, 'unique'],
  uniqueIndex: [{ fields: text({ defaultValue: 'x' }), indexes: [{ name: 'acme_ix', fields: ['acme_code'], unique: 'global' }] }, INDEX, 'unique'],
  uniquePlatformIndex: [{ indexes: [{ name: 'acme_ix', fields: ['role'], unique: 'global' }] }, INDEX, 'unique'],
  validation: [{ fields: text({}), validations: [rule('record.acme_code == null')] }, RULE, 'validation'],
  redeclared: [{ fields: { name: { type: 'text', label: 'Name', required: true, maxLength: 3 } } }, 'objectExtensions[0].fields.name', 'redeclared-owner-field'],
};

/** Every working neighbour, on one extension: both commands admit it whole. */
const WORKING = {
  fields: {
    acme_literal: { type: 'text', label: 'Literal', required: true, defaultValue: 'x' },
    acme_option: { type: 'select', label: 'Option', required: true, options: [{ value: 'a', label: 'A', default: true }] },
    acme_now: { type: 'datetime', label: 'Now', required: true, defaultValue: 'NOW()' },
    acme_today: { type: 'date', label: 'Today', required: true, defaultValue: cel('today()') },
    acme_when_false: { type: 'text', label: 'When banned', requiredWhen: cel('record.banned == true') },
    acme_when_default: { type: 'text', label: 'When default', requiredWhen: cel('true'), defaultValue: 'x' },
    acme_unique: { type: 'text', label: 'Unique', unique: true },
    acme_number: { type: 'autonumber', label: 'Number' },
    acme_limits: { type: 'text', label: 'Limits', minLength: 2, maxLength: 5 },
  },
  indexes: [
    { name: 'acme_plain_ix', fields: ['acme_literal'] },
    { name: 'acme_pair_ix', fields: ['acme_literal', 'email'], unique: 'global' },
  ],
  // A rule such as "matches a pattern when present" is accepted.
  validations: [{
    type: 'format', name: 'acme_limits_pattern', label: 'Pattern', field: 'acme_limits', regex: '^[A-Z]+$', message: 'Capital letters only.',
  }],
};

let root = '';
const fixtures: Record<string, { config: string; dist: string; artifact: string }> = {};

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'os-extension-sign-up-'));
  const make = (label: string, extension: Record<string, unknown>, over: Record<string, unknown> = {}) => {
    const dir = join(root, label);
    mkdirSync(dir, { recursive: true });
    // `strict: false`: the content is the door's to judge, not the producer's.
    writeFileSync(join(dir, 'objectstack.config.ts'), defineStackSource({
      manifest: { id: APP, name: 'people', version: '1.0.0', type: 'app', namespace: 'acme' },
      objectExtensions: [{ extend: 'sys_user', ...extension }],
      ...over,
    }, { strict: false }));
    linkSpec(dir);
    fixtures[label] = {
      config: join(dir, 'objectstack.config.ts'),
      dist: join(dir, 'dist'),
      artifact: join(dir, 'dist', 'objectstack.json'),
    };
  };
  for (const [label, [extension]] of Object.entries(REFUSED)) make(label, extension);
  make('working', WORKING);
  make('ownHook', { fields: text({ required: true }) }, {
    hooks: [{
      name: 'acme_fill_code', object: 'sys_user', events: ['beforeInsert'],
      body: { language: 'js', source: "ctx.input.data.acme_code = 'x';", capabilities: [] },
    }],
  });
});

afterAll(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

const build = (label: string, ...flags: string[]) =>
  run(Compile, [fixtures[label].config, '--output', fixtures[label].artifact, ...flags]);
const validate = (label: string, ...flags: string[]) => run(Validate, [fixtures[label].config, ...flags]);

describe('#42788: os validate and os build refuse an extension that would stop people from signing up', () => {
  it.each(Object.entries(REFUSED).map(([label, [, path, rule]]) => [label, path, rule] as const))(
    'THE PIN (%s): validate --json exits 1 with one row at %s (%s); build answers the same and dist/ stays empty',
    async (label, path, rule) => {
      const validated = await validate(label, '--json');
      expect(validated.code, validated.stdout).toBe(1);
      const expected = json(validated, `validate ${label}`).errors as Array<Record<string, unknown>>;
      expect(expected.map((e) => [e.path, e.code, e.rule, e.object, e.packageId])).toEqual([[path, 'VALIDATION_ERROR', rule, 'sys_user', APP]]);

      const built = await build(label, '--json');
      const payload = json(built, `build ${label}`);
      expect(built.code).toBe(1);
      expect(payload.success).toBe(false);
      expect(payload.errors).toEqual(expected);
      expect(existsSync(fixtures[label].dist), 'os build wrote into dist/ for an artifact the doors refuse').toBe(false);
    }, 60_000);

  it('the text face exits 1 and prints the setting\'s path, what it stops and the fix', async () => {
    for (const door of [validate, build]) {
      const answered = await door('required');
      expect(answered.code).toBe(1);
      expect(answered.stdout).toContain('1 object extension setting refused on the sign-in tables');
      expect(answered.stdout).toContain(`${FIELD} [VALIDATION_ERROR]`);
      expect(answered.stdout).toContain('nobody could sign up or be created');
      expect(answered.stdout).not.toContain('Build complete');
    }
    expect(existsSync(fixtures.required.dist)).toBe(false);
  }, 60_000);

  it('CONTROL: every working neighbour validates clean and builds, with no warning about it', async () => {
    const validated = await validate('working', '--json');
    expect(validated.code, validated.stdout).toBe(0);
    const built = await build('working', '--json');
    const payload = json(built, 'build working');
    expect(payload.success, JSON.stringify(payload.errors ?? payload.error)).toBe(true);
    for (const report of [json(validated, 'validate working'), payload]) {
      expect((report.warnings as Array<{ path?: string }>).filter((w) => w?.path?.startsWith('objectExtensions['))).toEqual([]);
    }
  }, 60_000);

  it('a required field the package\'s own beforeInsert hook may fill passes both, with a warning naming the field and the hook', async () => {
    const validated = await validate('ownHook', '--json');
    expect(validated.code, validated.stdout).toBe(0);
    const built = await build('ownHook', '--json');
    const payload = json(built, 'build ownHook');
    expect(payload.success, JSON.stringify(payload.errors ?? payload.error)).toBe(true);
    for (const report of [json(validated, 'validate ownHook'), payload]) {
      const mine = (report.warnings as Array<{ path?: string; message?: string }>).filter((w) => w?.path === FIELD);
      expect(mine).toHaveLength(1);
      expect(mine[0]!.message).toContain("'acme_code'");
      expect(mine[0]!.message).toContain("'acme_fill_code'");
    }
    expect((await validate('ownHook')).stdout).toContain('may stop people from signing in or being created (1)');
  }, 60_000);
});
