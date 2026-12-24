// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// test-budget: 30 — spawns the real producer once per single-cause fixture: three `os verify --rls` spawns at the same time in one beforeAll, one per fixture (an app without a fault, the same app with a hole, the same app with a refusal nobody declared); local reading 17.66 s (vitest tests time) on a shared 4-vCPU container, no CI reading yet, x 1.25, rounded up

/**
 * PIN — the exit status of `os verify --rls` speaks of faults only (#45083).
 *
 * One small app holds what an app may declare: a ledger closed to everybody, an
 * object the API does not serve, a field with `requiredPermissions`, a refusal
 * a hook declares, a hook that puts a code in capitals, and a seed that names
 * one of its `demoStaff`. Each of these used to end the run with exit 1, so no
 * app with a ledger could put the check into its CI.
 *
 *  - **sound** — that app. The run passes, and names what it did not prove.
 *  - **hole** — the same app, and a plugin that runs every update as the
 *    system, so a member changes a record it cannot read. The run fails.
 *  - **undeclared** — the same app, and a hook that refuses a create with
 *    nothing declared. The run fails.
 *
 * What each row says is pinned in `@objectstack/verify`
 * (`verify.app-declared-refusals-45083.test.ts`). Spawned here rather than run
 * in-process: the exit status is the contract a CI gate reads.
 */

import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CLI, childEnv } from './helpers/serve-process.js';
import { defineStackSourceFromLiteral, linkSpec } from './helpers/define-stack-fixture.js';

const title = { type: 'text', label: 'Title', required: true };
const object = (name: string, fields: Record<string, unknown>, more: Record<string, unknown> = {}) =>
  ({ name, label: name, pluralLabel: name, sharingModel: 'public_read_write', fields, ...more });
const hook = (name: string, target: string, source: string, more: Record<string, unknown> = {}) =>
  ({ name, label: name, object: target, events: ['beforeInsert'], body: { language: 'js', source, capabilities: [] }, ...more });

const SOUND = {
  manifest: { id: 'com.example.verify-app-declared', namespace: 'vap', version: '1.0.0', name: 'Verify App Declared', type: 'app', engines: { protocol: '^19' } },
  objects: [
    object('vap_ledger', { title }, { managedBy: 'append-only' }),
    object('vap_notice', { title }, { enable: { apiEnabled: false } }),
    object('vap_line', { title, cost: { type: 'number', label: 'Cost', requiredPermissions: ['vap_see_costs'] } }),
    object('vap_unit', { title }),
    object('vap_item', { code: { type: 'text', label: 'Code', required: true } }),
    object('vap_house', { title, keeper: { type: 'user', label: 'Keeper', required: true } }),
  ],
  capabilities: [{ name: 'vap_see_costs', label: 'See costs' }],
  permissions: [{ name: 'vap_costs', label: 'Costs', systemPermissions: ['vap_see_costs'], objects: { vap_line: { allowRead: true } } }],
  positions: [{ name: 'vap_keeper', label: 'Keeper', permissionSets: ['vap_costs'] }],
  hooks: [
    hook('vap_unit_gate', 'vap_unit', "throw { code: 'VAP_UNIT_TAKEN' };", { refusals: { VAP_UNIT_TAKEN: { message: 'That unit is taken.', status: 400 } } }),
    hook('vap_item_caps', 'vap_item', 'ctx.input.code = ctx.input.code.toUpperCase();'),
  ],
  data: [{ object: 'vap_house', externalId: 'title', records: [{ title: 'North', keeper: 'Dana Whitfield' }] }],
  demoStaff: [{ name: 'Dana Whitfield', email: 'dana@example.com', position: 'vap_keeper' }],
};

/** Every update runs as the system, whoever asks: the by-id write that no record rule judges. */
const HOLE_PLUGIN = `{
  name: 'com.example.verify-app-declared.hole', version: '1.0.0',
  async init() {},
  async start(ctx) {
    const ql = ctx.getService('objectql');
    const update = ql.update.bind(ql);
    ql.update = (object, data, options) => update(object, data, { ...options, context: { ...options?.context, isSystem: true } });
  },
}`;

const UNDECLARED = {
  ...SOUND,
  objects: [...SOUND.objects, object('vap_mute', { title })],
  hooks: [...SOUND.hooks, hook('vap_mute_gate', 'vap_mute', "throw new Error('no');")],
};

type Run = { status: number | null; report: any; output: string };

function verify(appDir: string): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, 'verify', '--app', join(appDir, 'objectstack.config.mjs'), '--rls', '--json'], {
      cwd: appDir,
      env: childEnv({ NO_COLOR: '1' }),
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (status) => {
      const output = `${stdout}\n${stderr}`;
      try {
        resolve({ status, report: JSON.parse(stdout), output });
      } catch {
        reject(new Error(`os verify --json printed no JSON document (exit ${status}):\n${output}`));
      }
    });
  });
}

describe('os verify --rls exits by what is a fault, not by what the app declares (#45083)', () => {
  const dirs: string[] = [];
  let sound: Run;
  let hole: Run;
  let undeclared: Run;

  beforeAll(async () => {
    const literals = [
      JSON.stringify(SOUND),
      `{ ...${JSON.stringify(SOUND)}, plugins: [${HOLE_PLUGIN}] }`,
      JSON.stringify(UNDECLARED),
    ];
    for (const literal of literals) {
      const dir = mkdtempSync(join(tmpdir(), 'os-verify-app-declared-'));
      dirs.push(dir);
      writeFileSync(join(dir, 'objectstack.config.mjs'), defineStackSourceFromLiteral(literal));
      linkSpec(dir);
    }
    [sound, hole, undeclared] = await Promise.all(dirs.map(verify)) as [Run, Run, Run];
  }, 360_000);

  afterAll(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  it('sound: exit 0, with every object proven or listed with its reason', () => {
    expect(sound.status, sound.output).toBe(0);
    expect(sound.report.hardFailures).toBe(0);
    expect(sound.report.seed.totals).toMatchObject({ inserted: 1, rejected: 0, droppedRefs: 0 });
    const rows = Object.fromEntries(sound.report.crud.results.map((r: any) => [r.object, r]));
    expect(Object.fromEntries(Object.entries<any>(rows).map(([name, r]) => [name, r.status]))).toEqual({
      vap_ledger: 'skipped', vap_notice: 'skipped', vap_unit: 'needs-fixture',
      vap_line: 'verified', vap_item: 'verified', vap_house: 'verified',
    });
    for (const name of ['vap_ledger', 'vap_notice', 'vap_unit', 'vap_line', 'vap_item']) expect(rows[name].reason, name).toBeTruthy();
    expect(sound.report.rls.totals.holes).toBe(0);
    for (const r of sound.report.rls.results) if (r.status === 'skipped') expect(r.detail, r.object).toBeTruthy();
  });

  it('hole: exit 1, and the hole is what the run counts', () => {
    expect(hole.status, hole.output).toBe(1);
    expect(hole.report.rls.totals.holes).toBeGreaterThan(0);
    expect(hole.report.hardFailures).toBe(hole.report.rls.totals.holes);
  });

  it('undeclared: exit 1, for the one refusal nobody declared', () => {
    expect(undeclared.status, undeclared.output).toBe(1);
    expect(undeclared.report.hardFailures).toBe(1);
    expect(undeclared.report.crud.results.filter((r: any) => r.status === 'create-failed').map((r: any) => r.object)).toEqual(['vap_mute']);
  });
});
