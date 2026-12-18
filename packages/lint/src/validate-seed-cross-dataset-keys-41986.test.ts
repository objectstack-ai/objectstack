// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { SEED_RECORD_KEY_REPEATED, validateSeedRepeatedKeys } from './validate-seed-repeated-keys.js';

/**
 * [#41986] Two `upsert` / `update` datasets of one object, in one stack, that
 * name one key and set a column both name to different values: the later
 * record is refused, naming both datasets, both records, the key and the
 * column. Every shape that settles stays unrefused. The load's own refusal,
 * across every package of one load, is pinned in
 * `packages/metadata-protocol/src/seed-loader-cross-dataset-key-41986.test.ts`.
 */

const seed = (mode: string | undefined, records: Record<string, unknown>[], extra: Record<string, unknown> = {}) => ({
  object: 'pr_task',
  ...(mode === undefined ? {} : { mode }),
  records,
  ...extra,
});

const judge = (...datasets: unknown[]) =>
  validateSeedRepeatedKeys({ data: datasets }).map((f) => [f.rule, f.path, f.where]);

describe('validateSeedRepeatedKeys across datasets of one object (#41986)', () => {
  it('A: upsert n=10 / upsert n=20 refuses the later record, naming both datasets, the key and the column', () => {
    const findings = validateSeedRepeatedKeys({
      data: [seed('upsert', [{ name: 'e', n: 10 }]), seed('upsert', [{ name: 'e', n: 20 }])],
    });
    expect(findings.map((f) => [f.rule, f.severity, f.path, f.where])).toEqual([
      [SEED_RECORD_KEY_REPEATED, 'error', 'data[1].records[0].n', 'seed "pr_task" · data[1].records[0]'],
    ]);
    expect(findings[0].message).toMatch(
      /^seed record 0 of data\[1\] \(a 'upsert' dataset of "pr_task"\) has the externalId 'name' key \(name = "e"\) of data\[0\]\.records\[0\] \(a 'upsert' dataset\), and the two set 'n' \(20 here, 10 there\)\./,
    );
  });

  it('F: upsert n=10 / update n=20 refuses the later record', () => {
    expect(judge(seed('upsert', [{ name: 'e', n: 10 }]), seed('update', [{ name: 'e', n: 20 }]))).toEqual([
      [SEED_RECORD_KEY_REPEATED, 'data[1].records[0].n', 'seed "pr_task" · data[1].records[0]'],
    ]);
  });

  it('judges a third dataset against every earlier writing one, and a composite key in any field order', () => {
    expect(judge(
      seed('upsert', [{ name: 'e', n: 10 }]),
      seed('upsert', [{ name: 'e', m: 5 }]),
      seed('update', [{ name: 'e', m: 6 }]),
    )).toEqual([[SEED_RECORD_KEY_REPEATED, 'data[2].records[0].m', 'seed "pr_task" · data[2].records[0]']]);
    expect(judge(
      seed('upsert', [{ name: 'y', sku: 'c1', n: 1 }], { externalId: ['name', 'sku'] }),
      seed('upsert', [{ name: 'y', sku: 'c1', n: 2 }], { externalId: ['sku', 'name'] }),
    )).toHaveLength(1);
  });

  it.each([
    ['B: upsert n / upsert m (columns not both named)', [seed('upsert', [{ name: 'e', n: 10 }]), seed('upsert', [{ name: 'e', m: 5 }])]],
    ['C: equal values', [seed('upsert', [{ name: 'e', n: 10 }]), seed('upsert', [{ name: 'e', n: 10 }])]],
    ['D: ignore n=10 / update n=20', [seed('ignore', [{ name: 'e', n: 10 }]), seed('update', [{ name: 'e', n: 20 }])]],
    ['E: ignore n=10 / update m=5', [seed('ignore', [{ name: 'e', n: 10 }]), seed('update', [{ name: 'e', m: 5 }])]],
    ['G: ignore / upsert differ', [seed('ignore', [{ name: 'e', n: 10 }]), seed('upsert', [{ name: 'e', n: 20 }])]],
    ['H: upsert / ignore differ', [seed('upsert', [{ name: 'e', n: 10 }]), seed('ignore', [{ name: 'e', n: 20 }])]],
    ['the default mode (no mode) on one side', [seed(undefined, [{ name: 'e', n: 10 }]), seed('upsert', [{ name: 'e', n: 20 }])]],
    ['different keys', [seed('upsert', [{ name: 'e', n: 10 }]), seed('upsert', [{ name: 'f', n: 20 }])]],
    ['another object', [seed('upsert', [{ name: 'e', n: 10 }]), { ...seed('upsert', [{ name: 'e', n: 20 }]), object: 'pr_other' }]],
    ['env lists that share no environment', [
      seed('upsert', [{ name: 'e', n: 10 }], { env: ['dev'] }), seed('upsert', [{ name: 'e', n: 20 }], { env: ['prod'] })]],
    ['locale lists that share no tag', [
      seed('upsert', [{ name: 'e', n: 10 }], { locale: ['en'] }), seed('upsert', [{ name: 'e', n: 20 }], { locale: ['zh-CN'] })]],
    ['a column written on create only', [
      seed('upsert', [{ name: 'e', n: 10 }], { columns: { n: { applyOn: 'create' } } }), seed('upsert', [{ name: 'e', n: 20 }])]],
    ['an expression, or values of two types', [
      seed('upsert', [{ name: 'e', n: 10, note: 'x' }]),
      seed('upsert', [{ name: 'e', n: '20', note: { dialect: 'cel', source: "'y'" } }])]],
    ['null and an empty string (one blank)', [seed('upsert', [{ name: 'e', note: null }]), seed('upsert', [{ name: 'e', note: '' }])]],
  ])('control: %s is not refused', (_label, datasets) => {
    expect(judge(...datasets)).toEqual([]);
  });

  it('refuses env lists that overlap, and a blank against a value', () => {
    expect(judge(
      seed('upsert', [{ name: 'e', n: 10 }], { env: ['dev', 'test'] }), seed('upsert', [{ name: 'e', n: 20 }], { env: ['test'] }),
    )).toHaveLength(1);
    expect(judge(seed('upsert', [{ name: 'e', note: null }]), seed('upsert', [{ name: 'e', note: 'x' }]))).toHaveLength(1);
  });

  it('does not judge a record its own dataset already refuses for repeating a key', () => {
    expect(judge(
      seed('upsert', [{ name: 'e', n: 10 }]),
      seed('upsert', [{ name: 'e', n: 10 }, { name: 'e', n: 30 }]),
    ).map(([, path]) => path)).toEqual(['data[1].records[1].name']);
  });
});
