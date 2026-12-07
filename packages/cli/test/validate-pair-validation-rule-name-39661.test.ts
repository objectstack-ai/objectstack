// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #39661, ruling 7411414171 (B) — `os validate` refuses what the
 * `object_extension` save door refuses: a validation rule a `.custom`
 * package's object extension adds whose name does not end in `__c`, or that
 * carries the name of a rule another package of the artifact ships for the
 * same object. The verdict is the save door's own judge, so the sentence is
 * the door's. Pinned at the command: each case exits 1 with the rule's
 * `name` path on `errors`; the suffixed rule validates clean.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { childEnv } from './helpers/serve-process.js';
import { linkSpec } from './helpers/define-stack-fixture.js';

const HERE = resolve(fileURLToPath(import.meta.url), '..');
const CLI = resolve(HERE, '../bin/run-dev.js');
const TSX = resolve(HERE, '../../../node_modules/.bin/tsx');

/** A `.custom` stack extending the base's `crm_account` with one rule named `rule`. */
const pairStack = (rule: string) => `
import { defineStack } from '@objectstack/spec';

export default defineStack({
  manifest: {
    id: 'com.acme.crm.custom', name: 'crm-custom', version: '1.0.0', type: 'app', namespace: 'crm_custom',
    dependencies: { 'com.acme.crm': '^1.0.0' },
  },
  objectExtensions: [
    { extend: 'crm_account', validations: [
      { type: 'script', name: '${rule}', message: 'Too big.', condition: 'record.amount > 100' },
    ] },
  ],
}, { strict: false });
`;

/** A two-package artifact: the base ships `credit_cap`, and its `.custom` pair adds a rule of the same name. */
const SAME_NAME_ARTIFACT = `
import { defineStack } from '@objectstack/spec';

const account = {
  name: 'crm_account', label: 'Account', sharingModel: 'private',
  fields: { amount: { type: 'number', label: 'Amount', required: true } },
  validations: [{ type: 'script', name: 'credit_cap', message: 'Over the cap.', condition: 'record.amount > 100' }],
};
const baseManifest = { id: 'com.acme.crm', name: 'crm', version: '1.0.0', type: 'app', namespace: 'crm' };
const pairManifest = {
  id: 'com.acme.crm.custom', name: 'crm-custom', version: '1.0.0', type: 'module', namespace: 'crm_custom',
  dependencies: { 'com.acme.crm': '^1.0.0' },
};
const extension = {
  extend: 'crm_account',
  validations: [{ type: 'script', name: 'credit_cap', message: 'Off.', condition: 'record.amount > 100', active: false }],
};

export default defineStack({
  manifest: baseManifest,
  objects: [account],
  packages: [
    { manifest: { ...baseManifest, objects: [account] } },
    { manifest: { ...pairManifest, objectExtensions: [extension] } },
  ],
}, { strict: false });
`;

interface Run {
  code: number;
  stdout: string;
  stderr: string;
}

function runValidate(cwd: string, json = true): Promise<Run> {
  return new Promise((resolvePromise) => {
    execFile(
      TSX,
      [CLI, 'validate', ...(json ? ['--json'] : [])],
      // `childEnv()`, never a bulk `process.env` copy (check:cli-test-child-env).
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

const dirs: Record<'unsuffixed' | 'sameName' | 'suffixed', string> = { unsuffixed: '', sameName: '', suffixed: '' };

beforeAll(() => {
  const make = (key: keyof typeof dirs, source: string) => {
    dirs[key] = mkdtempSync(join(tmpdir(), `os-validate-pair-rule-${key}-`));
    writeFileSync(join(dirs[key], 'objectstack.config.ts'), source);
    linkSpec(dirs[key]);
  };
  make('unsuffixed', pairStack('big_deal'));
  make('sameName', SAME_NAME_ARTIFACT);
  make('suffixed', pairStack('big_deal__c'));
});

afterAll(() => {
  for (const dir of Object.values(dirs)) if (dir) rmSync(dir, { recursive: true, force: true });
});

describe('#39661 — `os validate` refuses the pair rule names the save door refuses', () => {
  it('an unsuffixed rule in a `.custom` package\'s extension exits 1, the rule\'s name path on `errors`', async () => {
    const run = await runValidate(dirs.unsuffixed);
    expect(run.code, run.stdout + run.stderr).toBe(1);
    const payload = JSON.parse(run.stdout) as { valid: boolean; errors: Array<Record<string, unknown>> };
    expect(payload.valid).toBe(false);
    expect(payload.errors.map((e) => [e.path, e.code, e.packageId])).toEqual([
      ['objectExtensions[0].validations[0].name', 'VALIDATION_ERROR', 'com.acme.crm.custom'],
    ]);
    expect(String(payload.errors[0]!.message)).toContain('big_deal__c');
  }, 120_000);

  it('a rule named like another package\'s rule for the object exits 1, printed without `--json`', async () => {
    const run = await runValidate(dirs.sameName, false);
    expect(run.code, run.stdout + run.stderr).toBe(1);
    expect(run.stdout + run.stderr).toContain('packages[1].manifest.objectExtensions[0].validations[0].name [VALIDATION_ERROR]');
  }, 120_000);

  it('CONTROL — a suffixed rule of its own name validates clean', async () => {
    const run = await runValidate(dirs.suffixed);
    expect(run.code, run.stdout + run.stderr).toBe(0);
    expect((JSON.parse(run.stdout) as { valid: boolean }).valid).toBe(true);
  }, 120_000);
});
