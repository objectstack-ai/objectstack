// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os validate` refuses the protocol range the boot refuses, with the boot's
 * code and words (ADR-0087 D1; ruling record 7337736429).
 *
 * ## The defect, measured before the fix
 *
 * On this protocol-19 checkout (`origin/main` 78148226), a `defineStack`
 * project whose manifest declared `engines: { protocol: '^18' }` passed
 * `os validate` at exit 0 on both faces: the text face printed the range as a
 * non-blocking `⚠` drift advisory, and `--json` answered `valid: true` with
 * the range only under `protocolVersionGap`. `os dev` on the same config
 * refuses to start (`OS_PROTOCOL_INCOMPATIBLE`, from `AppPlugin`'s
 * `assertProtocolCompat`). The check an upgrade is told to run first said
 * green for the one thing that stops the boot.
 *
 * ## One judge
 *
 * The verdict is the boot's handshake and the words are the boot's answer
 * (`protocolIncompatibleAnswer`), so every pin below compares the CLI's output
 * with what those two functions return for the same manifest, never with a
 * literal copy of the prose. The parity battery runs the handshake over a set
 * of ranges and holds `findProtocolRangeRefusal` to it range by range, so a
 * range the boot admits (one admitting both 18 and 19, say) passes here
 * because the boot admits it, not because this file says so.
 *
 * Three CLI spawns, started together in `beforeAll`: the refused range on
 * both faces, and the admitted range as the control that keeps the refusal
 * from being "validate now refuses everything". The CLI runs through
 * `bin/run-dev.js`; its dependencies resolve through `exports` to `dist/`.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertProtocolCompat,
  checkProtocolCompat,
  isProtocolIncompatibleError,
  protocolIncompatibleAnswer,
  type ProtocolIncompatibleAnswer,
} from '@objectstack/metadata-core';
import { PROTOCOL_VERSION } from '@objectstack/spec/kernel';
import { findProtocolRangeRefusal } from '../utils/protocol-version-gap.js';
// The registry `findProtocolRangeRefusal` imports lazily on a refusal, loaded
// here at collection so no clocked case pays its first transform.
import '@objectstack/spec/migrations';

const HERE = resolve(fileURLToPath(import.meta.url), '..');
const CLI = resolve(HERE, '../../bin/run-dev.js');
/** A cold spawn of the CLI source entry runs well past vitest's 5 s default. */
const SPAWN_TIMEOUT_MS = 120_000;

/**
 * The `test/helpers/define-stack-fixture.ts` spelling of a fixture project —
 * a `defineStack` config with `@objectstack/spec` linked beside it — local
 * here because this file lives under `src/`, outside the test helpers'
 * tsconfig root (the reason `validate-json-strict-exit.e2e.test.ts` gives).
 */
const SPEC_PACKAGE_ROOT = dirname(createRequire(import.meta.url).resolve('@objectstack/spec/package.json'));
function writeFixture(dir: string, value: unknown): void {
  writeFileSync(
    join(dir, 'objectstack.config.ts'),
    `import { defineStack } from '@objectstack/spec';\n\nexport default defineStack(${JSON.stringify(value, null, 2)});\n`,
  );
  mkdirSync(join(dir, 'node_modules', '@objectstack'), { recursive: true });
  symlinkSync(SPEC_PACKAGE_ROOT, join(dir, 'node_modules', '@objectstack', 'spec'), 'dir');
}

/** This process's environment for a child, minus the families `test/helpers/serve-process.ts` strips. */
function childEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key === 'TEST' || key === 'VITEST' || key.startsWith('VITEST_') || key === 'NODE_PATH') continue;
    env[key] = value;
  }
  return { ...env, NO_COLOR: '1' };
}

interface Run {
  code: number;
  stdout: string;
  stderr: string;
}

function runCli(args: string[], cwd: string): Promise<Run> {
  return new Promise((resolvePromise) => {
    execFile(
      process.execPath,
      [CLI, ...args],
      { cwd, maxBuffer: 16 * 1024 * 1024, env: childEnv() },
      (err, stdout, stderr) => {
        resolvePromise({
          code: err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as unknown as { code: number }).code : 1) : 0,
          stdout: String(stdout),
          stderr: String(stderr),
        });
      },
    );
  });
}

function payloadOf(run: Run, label: string): Record<string, any> {
  try {
    return JSON.parse(run.stdout) as Record<string, any>;
  } catch {
    throw new Error(`${label}: stdout was not one JSON document (exit ${run.code})\n${run.stdout}\n${run.stderr}`);
  }
}

const NS = 'prr';
const ID = `com.example.${NS}`;
const REFUSED = '^18';
const ADMITTED = '^19';

function manifest(range: string | undefined): Record<string, unknown> {
  return {
    id: ID,
    name: NS,
    version: '1.0.0',
    type: 'app',
    namespace: NS,
    ...(range === undefined ? {} : { engines: { protocol: range } }),
  };
}

function stack(range: string): Record<string, unknown> {
  return {
    manifest: manifest(range),
    objects: [
      { name: `${NS}_thing`, label: 'Thing', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } },
    ],
  };
}

/** The boot's answer for this manifest, the way `AppPlugin` reaches it: `undefined` when it admits. */
function bootAnswer(m: Record<string, unknown>): ProtocolIncompatibleAnswer | undefined {
  try {
    assertProtocolCompat(m, undefined, () => {});
  } catch (e) {
    if (isProtocolIncompatibleError(e)) return protocolIncompatibleAnswer(e);
    throw e;
  }
  return undefined;
}

let root = '';
const runs: Record<string, Run> = {};

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'os-validate-protocol-range-'));
  const make = (label: string, range: string) => {
    const dir = join(root, label);
    mkdirSync(dir, { recursive: true });
    writeFixture(dir, stack(range));
    return dir;
  };
  const refused = make('refused', REFUSED);
  const admitted = make('admitted', ADMITTED);
  const [json, text, control] = await Promise.all([
    runCli(['validate', '--json'], refused),
    runCli(['validate'], refused),
    runCli(['validate', '--json'], admitted),
  ]);
  runs.json = json;
  runs.text = text;
  runs.control = control;
}, SPAWN_TIMEOUT_MS);

afterAll(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

describe('os validate refuses the protocol range the boot refuses', () => {
  it(`premise: on protocol ${PROTOCOL_VERSION} the boot refuses the refused range and admits the control`, () => {
    // Without this the pins below could agree with a handshake that had
    // stopped refusing anything.
    expect(bootAnswer(manifest(REFUSED))?.code).toBe('OS_PROTOCOL_INCOMPATIBLE');
    expect(bootAnswer(manifest(ADMITTED))).toBeUndefined();
  });

  it('THE PIN: --json exits 1 with the boot\'s code, words, details and the registered entry', () => {
    const payload = payloadOf(runs.json, 'refused --json');
    expect(runs.json.code).toBe(1);
    expect(payload.valid).toBe(false);
    expect(payload.errors).toHaveLength(1);

    const boot = bootAnswer(manifest(REFUSED))!;
    const [row] = payload.errors;
    expect(row.code).toBe(boot.code);
    expect(row.httpStatus).toBe(boot.status);
    expect(row.message).toBe(boot.message);
    expect(row.details).toEqual(boot.details);
    expect(row.details.migrateCommand).toBe('objectstack migrate meta --from 18');
    expect(row.path).toBe('manifest.engines.protocol');
    expect(row.migrationEntries).toContain('protocol-18-range-refused');
  });

  it('the text face exits 1 and prints the code, the boot\'s words and the registered entry', () => {
    expect(runs.text.code).toBe(1);
    expect(runs.text.stdout).not.toContain('Validation passed');
    const boot = bootAnswer(manifest(REFUSED))!;
    expect(runs.text.stdout).toContain(boot.code);
    expect(runs.text.stdout).toContain(boot.message);
    expect(runs.text.stdout).toContain('protocol-18-range-refused');
  });

  it('CONTROL: a range the boot admits validates', () => {
    const payload = payloadOf(runs.control, 'admitted --json');
    expect(payload.valid, JSON.stringify(payload.errors ?? payload.error)).toBe(true);
    expect(runs.control.code).toBe(0);
  });
});

describe('findProtocolRangeRefusal holds to the boot\'s verdict, range by range', () => {
  // The answer for each range is the handshake's, read in the test; no range
  // here carries an expected verdict of its own.
  const RANGES = ['^18', '^19', '>=18 <20', '^18 || ^19', '>=18', '^20', '^15', '18.x', 'not-a-range', undefined];

  for (const range of RANGES) {
    it(`${range === undefined ? 'no range' : `'${range}'`}: refused exactly when the boot refuses, in its words`, async () => {
      const m = manifest(range);
      const boot = bootAnswer(m);
      const row = await findProtocolRangeRefusal({ manifest: m });
      if (boot === undefined) {
        expect(row).toBeNull();
        return;
      }
      expect(row).not.toBeNull();
      expect(row!.code).toBe(boot.code);
      expect(row!.message).toBe(boot.message);
      expect(row!.details).toEqual(boot.details);
      // An entry is named only beside a command that lists it.
      if (boot.details.migrateCommand === undefined) expect(row!.migrationEntries).toEqual([]);
    });
  }

  it('the battery is not vacuous: it holds both verdicts', () => {
    const verdicts = new Set(RANGES.map((r) => checkProtocolCompat(manifest(r)).status));
    expect(verdicts.has('incompatible')).toBe(true);
    expect(verdicts.has('ok')).toBe(true);
  });

  it('reads the slice the boot reads: the manifest, else the stack itself', async () => {
    const bare = await findProtocolRangeRefusal(manifest(REFUSED));
    expect(bare?.path).toBe('engines.protocol');
    expect(bare?.message).toBe(bootAnswer(manifest(REFUSED))!.message);
  });
});
