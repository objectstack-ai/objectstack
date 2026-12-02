// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os build` refuses the protocol range the boot refuses, with the boot's code
 * and words, before it writes anything (ADR-0087 D1; ruling record 7337736429,
 * carried from `os validate` to the build).
 *
 * ## The defect, measured before the fix
 *
 * On this protocol-19 checkout (`origin/main` 9da8804fcc), a `defineStack`
 * project whose manifest declared `engines: { protocol: '^18' }` passed
 * `os build` at exit 0 on both faces and wrote `dist/objectstack.json`: the
 * text face printed `✓ Build complete` and the range only as the non-blocking
 * `⚠` drift advisory, and `--json` answered `success: true` with the range
 * under `protocolVersionGap`. `os validate` on the same project already exited
 * 1 with `OS_PROTOCOL_INCOMPATIBLE`, and the boot refuses the artifact. The
 * build handed out an artifact no server would load.
 *
 * ## One judge
 *
 * The build makes the call `os validate` makes (`findProtocolRangeRefusal`,
 * the boot's own handshake answered through `protocolIncompatibleAnswer`), so
 * every pin below compares the CLI's output with what those two functions
 * return for the same manifest, never with a literal copy of the prose. The
 * parity pins hold the build's verdict to validate's on the same project, range
 * by range; the range-by-range battery against the boot lives beside
 * validate's door, in `validate-protocol-range-refusal.test.ts`.
 *
 * All CLI spawns are started together in `beforeAll`. The CLI runs through
 * `bin/run-dev.js`; its dependencies resolve through `exports` to `dist/`.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, symlinkSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertProtocolCompat,
  isProtocolIncompatibleError,
  protocolIncompatibleAnswer,
  type ProtocolIncompatibleAnswer,
} from '@objectstack/metadata-core';
import { PROTOCOL_VERSION } from '@objectstack/spec/kernel';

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

const NS = 'bprr';
const ID = `com.example.${NS}`;
const REFUSED = '^18';
const ADMITTED = '^19';
/** Refused with no `migrate meta` step: a range ahead of the runtime. */
const AHEAD = '^20';
/** The ranges the parity pins run through both doors. */
const PARITY_RANGES = [REFUSED, ADMITTED, AHEAD] as const;

function manifest(range: string): Record<string, unknown> {
  return { id: ID, name: NS, version: '1.0.0', type: 'app', namespace: NS, engines: { protocol: range } };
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
/** One project directory per (range, run), so no build reads another's output. */
const dirs: Record<string, string> = {};
const builds: Record<string, Run> = {};
const validates: Record<string, Run> = {};
let refusedText: Run;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'os-build-protocol-range-'));
  const make = (label: string, range: string) => {
    const dir = join(root, label);
    mkdirSync(dir, { recursive: true });
    writeFixture(dir, stack(range));
    dirs[label] = dir;
    return dir;
  };
  const textDir = make('refused-text', REFUSED);
  const jobs: Promise<void>[] = [
    runCli(['build'], textDir).then((r) => { refusedText = r; }),
  ];
  for (const range of PARITY_RANGES) {
    const buildDir = make(labelOf('build', range), range);
    const validateDir = make(labelOf('validate', range), range);
    jobs.push(runCli(['build', '--json'], buildDir).then((r) => { builds[range] = r; }));
    jobs.push(runCli(['validate', '--json'], validateDir).then((r) => { validates[range] = r; }));
  }
  await Promise.all(jobs);
}, SPAWN_TIMEOUT_MS);

afterAll(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

const artifactOf = (label: string) => join(dirs[label], 'dist', 'objectstack.json');
/** The directory label of one door's run over one range, spelled for the filesystem. */
function labelOf(door: 'build' | 'validate', range: string): string {
  return `${door}-${range.replace(/\W/g, '')}`;
}

describe('os build refuses the protocol range the boot refuses', () => {
  it(`premise: on protocol ${PROTOCOL_VERSION} the boot refuses '${REFUSED}' and '${AHEAD}' and admits '${ADMITTED}'`, () => {
    // Without this the pins below could agree with a handshake that had
    // stopped refusing anything.
    expect(bootAnswer(manifest(REFUSED))?.code).toBe('OS_PROTOCOL_INCOMPATIBLE');
    expect(bootAnswer(manifest(REFUSED))?.details.migrateCommand).toBeDefined();
    expect(bootAnswer(manifest(AHEAD))?.code).toBe('OS_PROTOCOL_INCOMPATIBLE');
    expect(bootAnswer(manifest(AHEAD))?.details.migrateCommand).toBeUndefined();
    expect(bootAnswer(manifest(ADMITTED))).toBeUndefined();
  });

  it('THE PIN: --json exits 1 with the boot\'s code, words, details and the registered entry, and writes no artifact', () => {
    const run = builds[REFUSED];
    const payload = payloadOf(run, `build ${REFUSED} --json`);
    expect(run.code).toBe(1);
    expect(payload.success).toBe(false);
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

    // Refused before the write: no artifact, not even its directory.
    expect(existsSync(artifactOf(labelOf('build', REFUSED)))).toBe(false);
    expect(existsSync(dirname(artifactOf(labelOf('build', REFUSED))))).toBe(false);
  });

  it('the text face exits 1, prints the code, the boot\'s words and the registered entry, and writes no artifact', () => {
    expect(refusedText.code).toBe(1);
    expect(refusedText.stdout).not.toContain('Build complete');
    const boot = bootAnswer(manifest(REFUSED))!;
    expect(refusedText.stdout).toContain(boot.code);
    expect(refusedText.stdout).toContain(boot.message);
    expect(refusedText.stdout).toContain('protocol-18-range-refused');
    expect(existsSync(artifactOf('refused-text'))).toBe(false);
  });

  it('a refused range with no migrate step names no registered entry', () => {
    const run = builds[AHEAD];
    const payload = payloadOf(run, `build ${AHEAD} --json`);
    expect(run.code).toBe(1);
    const [row] = payload.errors;
    expect(row.code).toBe('OS_PROTOCOL_INCOMPATIBLE');
    expect(row.message).toBe(bootAnswer(manifest(AHEAD))!.message);
    expect(row.migrationEntries).toEqual([]);
    expect(existsSync(artifactOf(labelOf('build', AHEAD)))).toBe(false);
  });

  it('CONTROL: a range the boot admits builds and writes the artifact', () => {
    const run = builds[ADMITTED];
    const payload = payloadOf(run, `build ${ADMITTED} --json`);
    expect(payload.success, JSON.stringify(payload.errors ?? payload.error)).toBe(true);
    expect(run.code).toBe(0);
    expect(existsSync(artifactOf(labelOf('build', ADMITTED)))).toBe(true);
  });
});

describe('os build gives os validate\'s verdict on the protocol range, range by range', () => {
  for (const range of PARITY_RANGES) {
    it(`'${range}': the same exit and, on a refusal, the same row`, () => {
      const build = builds[range];
      const validate = validates[range];
      const b = payloadOf(build, `build ${range} --json`);
      const v = payloadOf(validate, `validate ${range} --json`);
      expect(build.code).toBe(validate.code);
      expect(b.success).toBe(v.valid);
      if (v.valid === false) {
        // Both refusals are the protocol row; the rest of each payload is the
        // door's own envelope.
        expect(b.errors).toEqual(v.errors);
      }
    });
  }

  it('the parity pins are not vacuous: they hold both verdicts', () => {
    const verdicts = new Set(PARITY_RANGES.map((r) => validates[r].code));
    expect(verdicts.has(0)).toBe(true);
    expect(verdicts.has(1)).toBe(true);
  });
});
