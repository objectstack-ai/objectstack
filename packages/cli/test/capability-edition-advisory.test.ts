// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 50 — spawns the real producer once per single-cause fixture: four spawns of the source CLI, one per distinct (command, fixture) pair (`os validate --json` and `os verify --json` on the stack that declares the token and on the same stack without it), the two verify spawns each booting the app; local reading 39.92 s file duration, 25.00 s in tests (shared box, under the verify lock), x 1.25, rounded up

/**
 * PIN — a stack that grants a record depth (`readScope: 'unit_and_below'`) is
 * accepted by `os validate` AND `os verify` with no capability finding, whether
 * or not it declares `requires: ['hierarchy-security']`.
 *
 * Record sharing applies the depths itself (ADR-0057), so nothing has to be
 * declared for them; the token stays accepted, so a stack written while it was
 * required keeps passing. Before, the declared stack was told that only the
 * enterprise edition enforces the depth, and the undeclared one did not build.
 *
 * Spawned rather than run in-process: the `--json` document and the exit code
 * are the contract an agent reads, and only a real process produces them. The
 * per-token battery (every `enterprise` and `cloud` registry row) is unit-level,
 * in `capability-preflight.test.ts`.
 */

import { afterAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CLI, childEnv } from './helpers/serve-process.js';
import { defineStackSourceFromLiteral, linkSpec } from './helpers/define-stack-fixture.js';

const TOKEN = 'hierarchy-security';

/** The stack: one private object, one grant at a hierarchy depth, the token declared or not. */
function stackLiteral(declared: boolean): string {
  return `{
  manifest: { id: 'com.example.edition-advisory', namespace: 'ea', version: '1.0.0', name: 'Edition Advisory', type: 'app', engines: { protocol: '^19' } },${declared ? `\n  requires: ['${TOKEN}'],` : ''}
  objects: [
    { name: 'ea_note', label: 'Note', pluralLabel: 'Notes', sharingModel: 'private', fields: { title: { type: 'text', label: 'Title' } } },
  ],
  permissions: [
    { name: 'ea_member', label: 'Member', objects: { ea_note: { allowRead: true, allowCreate: true, allowEdit: true, readScope: 'unit_and_below' } } },
  ],
}`;
}

function projectDir(declared: boolean): string {
  const dir = mkdtempSync(join(tmpdir(), `os-edition-advisory-${declared ? 'declared' : 'plain'}-`));
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: 'edition-advisory-fixture', private: true, type: 'module' }),
  );
  writeFileSync(join(dir, 'objectstack.config.mjs'), defineStackSourceFromLiteral(stackLiteral(declared)));
  linkSpec(dir);
  return dir;
}

interface Run {
  status: number | null;
  stdout: string;
  stderr: string;
}

function runCli(dir: string, args: string[]): Run {
  // `bin/run-dev.js` runs this checkout's `src/` through tsx, never `dist/`.
  const r = spawnSync(process.execPath, [CLI, ...args], {
    cwd: dir,
    encoding: 'utf8',
    env: childEnv({ NO_COLOR: '1' }),
    maxBuffer: 64 * 1024 * 1024,
  });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

type Finding = { token?: string; message?: string };

/** The capability findings of one `--json` document: validate's `warnings`/`errors`, verify's `capabilities`. */
function capabilityFindings(doc: Record<string, unknown>): Finding[] {
  const lists = [doc.warnings, doc.errors, doc.capabilities].filter(Array.isArray) as unknown[][];
  return lists.flat().filter((f): f is Finding => typeof (f as Finding)?.token === 'string');
}

describe('a record depth needs no capability at `os validate` and `os verify`', () => {
  const dirs: string[] = [];
  const fixture = (declared: boolean): string => {
    const dir = projectDir(declared);
    dirs.push(dir);
    return dir;
  };

  afterAll(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  it.each([
    ['the token declared', true],
    ['the token absent', false],
  ])('%s: both doors exit 0 with no capability finding', (_label, declared) => {
    const dir = fixture(declared);
    const validate = runCli(dir, ['validate', '--json']);
    expect(validate.status, `os validate --json:\n${validate.stdout}\n${validate.stderr}`).toBe(0);
    expect(capabilityFindings(JSON.parse(validate.stdout))).toEqual([]);

    const verify = runCli(dir, ['verify', '--json']);
    expect(verify.status, `os verify --json:\n${verify.stdout}\n${verify.stderr}`).toBe(0);
    const verifyDoc = JSON.parse(verify.stdout) as Record<string, unknown>;
    // Present and empty: the stage ran and found nothing, not "never ran".
    expect(verifyDoc.capabilities).toEqual([]);
  }, 180_000);
});
