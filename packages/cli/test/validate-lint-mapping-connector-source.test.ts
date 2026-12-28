// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 20 — spawns the real producer once per single-cause fixture: three source-CLI spawns, one per distinct (command, fixture) pair (`os validate --json` and `os lint --json` on the card stack, `os lint --json` on the control stack); slowest CI reading 15.7 s (run 41217827347) of the five scheduled ci.yml runs 41199450735 to 41271604267 (slice 23's offender table), x 1.25, rounded up

/**
 * [#21127] `os validate` and `os lint` judge a stack whose mapping authors
 * `connectorSource` — they do not crash on it.
 *
 * ## The defect, measured before the fix
 *
 * `mapping.connectorSource` was re-graded `live` in the liveness ledger (the
 * connector sync executor reads every key) with its `authorWarn: true` kept.
 * The author-side liveness lint picks the verdict it shows from a warned row's
 * status and throws its ledger-integrity error on `live`, by design — so on
 * this fixture both commands exited 1 and the whole answer was
 * `lintLivenessProperties: ledger entry has unrecognised status "live" …`. The
 * row carries no warning now, and `check:liveness` refuses a warned `live` row.
 *
 * ## The control
 *
 * A warned row still warns at the same door: the second fixture also authors
 * `tool.outputSchema` (`experimental` in tree), and `os lint` reports it under
 * `liveness-experimental-property` — still exit 0, because a liveness finding
 * is advisory. (The control was `object.externalSharingModel`, `planned` +
 * `authorWarn`, until #23268 retired that key; the parse now refuses it.)
 *
 * The CLI runs through `bin/run-dev.js` (the source entry, spawned with this
 * node binary rather than through the `tsx` wrapper, as
 * `metadata-type-schema-gate.test.ts` does); `@objectstack/lint`
 * resolves through `exports` to `dist/`, and both read the ledger JSON the spec
 * package ships under `liveness/`.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { childEnv } from './helpers/serve-process.js';
import { defineStackSource, linkSpec } from './helpers/define-stack-fixture.js';

const HERE = resolve(fileURLToPath(import.meta.url), '..');
const CLI = resolve(HERE, '../bin/run-dev.js');
/** A cold spawn of the CLI source entry runs well past vitest's 5 s default. */
const SPAWN_TIMEOUT_MS = 120_000;

/** The lint's ledger-integrity error — the whole answer both doors gave before the fix. */
const SENTINEL = 'ledger entry has unrecognised status';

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
      { cwd, maxBuffer: 16 * 1024 * 1024, env: childEnv({ NO_COLOR: '1' }) },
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

/** The card's fixture: one object, one mapping that authors the pull binding. */
function stack(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    manifest: { id: 'com.example.fx-connector-source', name: 'fx', version: '0.1.0', type: 'app', namespace: 'fx' },
    objects: [
      {
        name: 'fx_account',
        label: 'Account',
        // [ADR-0153 D4] a mapping that pulls writes into a synced object only.
        managedBy: 'synced',
        sharingModel: 'public_read',
        fields: { name: { type: 'text', label: 'Name' }, external_id: { type: 'text', label: 'External ID' } },
      },
    ],
    mappings: [
      {
        name: 'fx_account_pull',
        label: 'Account pull',
        sourceFormat: 'json',
        targetObject: 'fx_account',
        mode: 'upsert',
        upsertKey: ['external_id'],
        fieldMapping: [
          { source: 'id', target: 'external_id', transform: 'none' },
          { source: 'name', target: 'name', transform: 'none' },
        ],
        connectorSource: { connector: 'crm_api', action: 'request' },
      },
    ],
    ...extra,
  };
}

const dirs: Record<string, string> = {};
let root = '';

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'os-validate-lint-connector-source-'));
  const make = (label: string, s: Record<string, unknown>) => {
    const dir = join(root, label);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'objectstack.config.ts'), defineStackSource(s));
    linkSpec(dir);
    dirs[label] = dir;
  };
  make('card', stack());
  // `tool.outputSchema` is `experimental` in tree, so it warns by verdict.
  make('control', stack({
    // The flow the tool binds is declared: an undeclared one is refused by
    // `ai-tool-binding-target-unknown`, which is not what this CONTROL proves.
    flows: [{
      name: 'fx_lookup_flow', label: 'Lookup flow', type: 'autolaunched',
      nodes: [{ id: 'start', type: 'start', label: 'Start' }, { id: 'end', type: 'end', label: 'End' }],
      edges: [{ id: 'e1', source: 'start', target: 'end', type: 'default' }],
    }],
    tools: [{
      name: 'fx_lookup',
      label: 'Lookup',
      description: 'Look up an account',
      parameters: { type: 'object', properties: {} },
      outputSchema: { type: 'object' },
      binding: { type: 'flow', name: 'fx_lookup_flow' },
      effect: 'read',
    }],
  }));
});

afterAll(() => {
  if (root) rmSync(root, { recursive: true, force: true });
});

describe('#21127 — a stack authoring `mapping.connectorSource` validates and lints', () => {
  it('`os validate --json` exits 0 and calls the stack valid', async () => {
    const run = await runCli(['validate', '--json'], dirs.card);
    const payload = payloadOf(run, 'validate');
    expect(`${run.stdout}${run.stderr}`).not.toContain(SENTINEL);
    expect(run.code, `${run.stdout}\n${run.stderr}`).toBe(0);
    expect(payload.valid).toBe(true);
  }, SPAWN_TIMEOUT_MS);

  it('`os lint --json` exits 0, passes, and says nothing about the live binding', async () => {
    const run = await runCli(['lint', '--json'], dirs.card);
    const payload = payloadOf(run, 'lint');
    expect(`${run.stdout}${run.stderr}`).not.toContain(SENTINEL);
    expect(run.code, `${run.stdout}\n${run.stderr}`).toBe(0);
    expect(payload.passed).toBe(true);
    const issues = (payload.issues ?? []) as Array<{ rule: string; message: string }>;
    expect(issues.filter((i) => i.message.includes('connectorSource'))).toEqual([]);
  }, SPAWN_TIMEOUT_MS);

  it('CONTROL: a warned (`experimental`) row still warns at the same door', async () => {
    const run = await runCli(['lint', '--json'], dirs.control);
    const payload = payloadOf(run, 'lint (control)');
    expect(run.code, `${run.stdout}\n${run.stderr}`).toBe(0);
    const issues = (payload.issues ?? []) as Array<{ rule: string; message: string; severity: string }>;
    const warned = issues.filter((i) => i.rule === 'liveness-experimental-property');
    expect(warned.map((i) => i.message).join(' | '), JSON.stringify(issues)).toContain('`outputSchema`');
    expect(warned.every((i) => i.severity === 'warning')).toBe(true);
    expect(issues.filter((i) => i.message.includes('connectorSource'))).toEqual([]);
  }, SPAWN_TIMEOUT_MS);
});
