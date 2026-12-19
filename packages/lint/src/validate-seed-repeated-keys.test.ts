// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { explainRule } from './rule-explanations.js';
import { AUTHORING_RULES } from './authoring-rules.js';
import { runRuntimeAuthoringRules, runtimeAuthoringRulesFor } from './runtime-gate.js';
import { SEED_RECORD_KEY_REPEATED, validateSeedRepeatedKeys } from './validate-seed-repeated-keys.js';

/**
 * [#41938] A seed record that repeats the key of an earlier record of its
 * dataset: refused at author time and at the runtime `seed` save door. The
 * load's own refusal is pinned in
 * `packages/metadata-protocol/src/seed-loader-repeated-key-41938.test.ts`.
 */

const TASK = {
  name: 'pr_task',
  label: 'Task',
  sharingModel: 'private',
  fields: { name: { type: 'text', label: 'Name' }, sku: { type: 'text', label: 'Sku' }, n: { type: 'number', label: 'N' } },
};

const seed = (records: Record<string, unknown>[], extra: Record<string, unknown> = {}) => ({
  object: 'pr_task',
  mode: 'upsert',
  records,
  ...extra,
});

const judge = (...datasets: unknown[]) =>
  validateSeedRepeatedKeys({ objects: [TASK], data: datasets }).map((f) => [f.rule, f.path, f.message.split('(')[0]]);

describe('validateSeedRepeatedKeys (#41938)', () => {
  it('refuses the later record of a repeated key, naming both records, under the default `name` key', () => {
    const findings = validateSeedRepeatedKeys({ data: [seed([{ name: 'e', n: 10 }, { name: 'e', n: 20 }])] });
    expect(findings.map((f) => [f.rule, f.severity, f.path, f.where])).toEqual([
      [SEED_RECORD_KEY_REPEATED, 'error', 'data[0].records[1].name', 'seed "pr_task" · records[1]'],
    ]);
    expect(findings[0].message).toMatch(/^seed record 1 repeats the externalId 'name' key of record 0 \(name = "e"\)/);
  });

  it('reports each later repeat against the first record of its key', () => {
    expect(judge(seed([{ name: 'a' }, { name: 'b' }, { name: 'a' }, { name: 'b' }, { name: 'a' }]))).toEqual([
      [SEED_RECORD_KEY_REPEATED, 'data[0].records[2].name', 'seed record 2 repeats the externalId \'name\' key of record 0 '],
      [SEED_RECORD_KEY_REPEATED, 'data[0].records[3].name', 'seed record 3 repeats the externalId \'name\' key of record 1 '],
      [SEED_RECORD_KEY_REPEATED, 'data[0].records[4].name', 'seed record 4 repeats the externalId \'name\' key of record 0 '],
    ]);
  });

  it('judges a composite key on every component, and `update` as `upsert`', () => {
    expect(judge(seed(
      [{ name: 'y', sku: 'c1' }, { name: 'y', sku: 'c2' }, { name: 'y', sku: 'c1' }],
      { externalId: ['name', 'sku'], mode: 'update' },
    ))).toEqual([
      [SEED_RECORD_KEY_REPEATED, 'data[0].records[2].name', 'seed record 2 repeats the externalId \'name+sku\' key of record 0 '],
    ]);
  });

  it('does not judge `ignore` (the default mode), which never writes a row it matched', () => {
    expect(judge(seed([{ name: 'x' }, { name: 'x' }], { mode: 'ignore' }))).toEqual([]);
    expect(judge({ object: 'pr_task', records: [{ name: 'x' }, { name: 'x' }] })).toEqual([]);
  });

  it('compares values as text, as the load does: `1` and `\'1\'` are one key', () => {
    expect(judge(seed([{ name: 1 }, { name: '1' }]))).toHaveLength(1);
  });

  it('keeps each dataset to itself: the same key in two datasets is not a repeat here', () => {
    expect(judge(seed([{ name: 'e' }]), seed([{ name: 'e' }]))).toEqual([]);
  });

  it('leaves to the load a blank key field and a key the load computes or resolves first', () => {
    expect(judge(seed([{ name: '' }, { name: '' }]))).toEqual([]);
    expect(judge(seed([{ n: 1 }, { n: 2 }]))).toEqual([]);
    expect(judge(seed([{ name: null }, { name: null }]))).toEqual([]);
    const envelope = { dialect: 'cel', source: '"e"' };
    expect(judge(seed([{ name: envelope }, { name: envelope }]))).toEqual([]);
    expect(judge(seed([{ name: { $file: 'a.pdf' } }, { name: { $file: 'a.pdf' } }]))).toEqual([]);
  });

  it('control: distinct keys pass', () => {
    expect(judge(seed([{ name: 'e' }, { name: 'f' }]), seed([{ name: 'y', sku: 'c1' }, { name: 'y', sku: 'c2' }], { externalId: ['name', 'sku'] }))).toEqual([]);
  });

  it('is registered as a gating rule on all three commands', () => {
    const entry = AUTHORING_RULES.find((r) => r.name === 'validateSeedRepeatedKeys');
    expect(entry?.tier).toBe('gating');
    expect(entry?.commands).toEqual(expect.arrayContaining(['validate', 'build', 'lint']));
  });
});

describe('validateSeedRepeatedKeys at the runtime `seed` save door (#41938)', () => {
  it('is dispatched for seed writes', () => {
    expect(runtimeAuthoringRulesFor('seed').map((r) => r.name)).toContain('validateSeedRepeatedKeys');
  });

  it('refuses a seed write whose records repeat a key', () => {
    const result = runRuntimeAuthoringRules({
      type: 'seed',
      item: seed([{ name: 'e', n: 10 }, { name: 'e', n: 20 }]),
      context: { objects: [TASK] },
    });
    expect(result.errors.map((e) => [e.rule, e.severity, e.path])).toEqual([
      [SEED_RECORD_KEY_REPEATED, 'error', 'data[0].records[1].name'],
    ]);
  });

  it('passes the same write once the keys differ', () => {
    const result = runRuntimeAuthoringRules({
      type: 'seed',
      item: seed([{ name: 'e', n: 10 }, { name: 'f', n: 20 }]),
      context: { objects: [TASK] },
    });
    expect(result.errors).toEqual([]);
    expect(result.rulesRun).toContain('validateSeedRepeatedKeys');
  });
});

describe('`os explain seed-record-key-repeated` (#41938)', () => {
  it('has an entry that names the remedy', () => {
    const entry = explainRule('seed-record-key-repeated');
    expect(entry?.rule).toBe('seed-record-key-repeated');
    expect(entry?.paragraphs.join('\n')).toContain('give the later one a key value of its own');
  });
});
