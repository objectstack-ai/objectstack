// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { composeStacks, defineStack } from '@objectstack/spec';
import { runAuthoringRules } from './authoring-rules.js';
import { SEED_RECORD_KEY_REPEATED, validateSeedRepeatedKeys } from './validate-seed-repeated-keys.js';

/**
 * [#41986] Two `upsert` / `update` datasets of one object, in one stack, that
 * name one key and set a column both name to different values: the later
 * record is refused, naming both datasets, both records, the key and the
 * column. Every shape that settles, or that the load does not judge, stays
 * unrefused: the rule is no stricter than the load, so it compares only
 * fields the stack declares with a type the load compares by value. The load's
 * own refusal (one package at a time) is pinned in
 * `packages/metadata-protocol/src/seed-loader-repeated-key-41938.test.ts`.
 */

const PR_TASK = {
  name: 'pr_task',
  fields: {
    name: { type: 'text' }, sku: { type: 'text' }, n: { type: 'number' }, m: { type: 'number' }, note: { type: 'text' },
    at: { type: 'time' }, day: { type: 'date' }, when: { type: 'datetime' }, total: { type: 'summary' },
    api_key: { type: 'secret' }, pass: { type: 'password' }, account: { type: 'lookup', reference: 'pr_account' },
    flag: { type: 'boolean' }, target_object: { type: 'text' }, target_id: { type: 'text', referenceVia: 'target_object' },
  },
};

const seed = (mode: string | undefined, records: Record<string, unknown>[], extra: Record<string, unknown> = {}) => ({
  object: 'pr_task',
  ...(mode === undefined ? {} : { mode }),
  records,
  ...extra,
});

const judge = (...datasets: unknown[]) =>
  validateSeedRepeatedKeys({ objects: [PR_TASK], data: datasets }).map((f) => [f.rule, f.path, f.where]);

describe('validateSeedRepeatedKeys across datasets of one object (#41986)', () => {
  it('A: upsert n=10 / upsert n=20 refuses the later record, naming both datasets, the key and the column', () => {
    const findings = validateSeedRepeatedKeys({
      objects: [PR_TASK],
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
    ["M1: a time spelled '09:15' and '09:15:00'", [
      seed('upsert', [{ name: 'e', at: '09:15' }]), seed('upsert', [{ name: 'e', at: '09:15:00' }])]],
    ["M1: a datetime spelled '2026-03-01' and '2026-03-01T00:00:00Z'", [
      seed('upsert', [{ name: 'e', when: '2026-03-01' }]), seed('upsert', [{ name: 'e', when: '2026-03-01T00:00:00Z' }])]],
    ['M1: a roll-up (summary) column', [seed('upsert', [{ name: 'e', total: 1 }]), seed('upsert', [{ name: 'e', total: 2 }])]],
    ['M1: a masked column (secret)', [seed('upsert', [{ name: 'e', api_key: 'sk-one' }]), seed('upsert', [{ name: 'e', api_key: 'sk-two' }])]],
    ['M1: a masked column (password)', [seed('upsert', [{ name: 'e', pass: 'one' }]), seed('upsert', [{ name: 'e', pass: 'two' }])]],
    ['M1: `id` on a dataset keyed on another field', [
      seed('upsert', [{ name: 'e', id: 'row-a' }]), seed('update', [{ name: 'e', id: 'row-b' }])]],
    ['M1: a reference by natural key and by id', [
      seed('upsert', [{ name: 'e', account: 'acme' }]), seed('upsert', [{ name: 'e', account: '3f2504e0-4f89-41d3-9a0c-0305e82c3301' }])]],
    ['a field the stack does not declare', [seed('upsert', [{ name: 'e', extra: 'a' }]), seed('upsert', [{ name: 'e', extra: 'b' }])]],
    ['S8: a pointer column (`referenceVia`) by natural key and by id', [
      seed('upsert', [{ name: 'e', target_object: 'pr_account', target_id: 'acme' }]),
      seed('upsert', [{ name: 'e', target_object: 'pr_account', target_id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301' }])]],
    ["S8: a number blank as whitespace and as null (the write door stores both as null)", [
      seed('upsert', [{ name: 'e', n: '  ' }]), seed('upsert', [{ name: 'e', n: null }])]],
    ["S8: a boolean blank as whitespace and as ''", [seed('upsert', [{ name: 'e', flag: ' ' }]), seed('upsert', [{ name: 'e', flag: '' }])]],
    // N8: two types are not compared at the load (`seedLiteralsComparable`), a blank string included.
    ["N8: a number blank as '' against a number", [seed('upsert', [{ name: 'e', n: '' }]), seed('upsert', [{ name: 'e', n: 5 }])]],
    ['N8: a number blank as whitespace against a number', [seed('upsert', [{ name: 'e', n: 5 }]), seed('upsert', [{ name: 'e', n: '  ' }])]],
    ["N8: a boolean blank as '' against a boolean", [seed('upsert', [{ name: 'e', flag: true }]), seed('upsert', [{ name: 'e', flag: '' }])]],
  ])('control: %s is not refused', (_label, datasets) => {
    expect(judge(...datasets)).toEqual([]);
  });

  it('judges nothing on an object the stack does not declare (the load is the judge there)', () => {
    expect(validateSeedRepeatedKeys({
      data: [seed('upsert', [{ name: 'e', n: 10 }]), seed('upsert', [{ name: 'e', n: 20 }])],
    })).toEqual([]);
  });

  it('S5: a masked column is neither compared nor printed', () => {
    const findings = validateSeedRepeatedKeys({
      objects: [PR_TASK],
      data: [
        seed('upsert', [{ name: 'e', api_key: 'sk-first-credential', n: 10 }]),
        seed('upsert', [{ name: 'e', api_key: 'sk-later-credential', n: 20 }]),
      ],
    });
    expect(findings.map((f) => f.path)).toEqual(['data[1].records[0].n']);
    const text = `${findings[0].message} ${findings[0].hint}`;
    expect(text).not.toContain('api_key');
    expect(text).not.toContain('sk-first-credential');
    expect(text).not.toContain('sk-later-credential');
  });

  it('refuses env lists that overlap, and a blank against a value', () => {
    expect(judge(
      seed('upsert', [{ name: 'e', n: 10 }], { env: ['dev', 'test'] }), seed('upsert', [{ name: 'e', n: 20 }], { env: ['test'] }),
    )).toHaveLength(1);
    expect(judge(seed('upsert', [{ name: 'e', note: null }]), seed('upsert', [{ name: 'e', note: 'x' }]))).toHaveLength(1);
    // A text column stores whitespace as written, so there it is a value, not a blank (the load refuses this pair too).
    expect(judge(seed('upsert', [{ name: 'e', note: null }]), seed('upsert', [{ name: 'e', note: ' ' }]))).toHaveLength(1);
  });

  it('N8: null against a number is still compared, as the load compares it', () => {
    expect(judge(seed('upsert', [{ name: 'e', n: null }]), seed('upsert', [{ name: 'e', n: 5 }]))).toHaveLength(1);
  });

  it("N7: a non-text column carrying `referenceVia` is compared, as the load's pointer predicate reads only `text`", () => {
    const withNumberVia = { ...PR_TASK, fields: { ...PR_TASK.fields, rank: { type: 'number', referenceVia: 'target_object' } } };
    expect(validateSeedRepeatedKeys({
      objects: [withNumberVia],
      data: [seed('upsert', [{ name: 'e', rank: 1 }]), seed('upsert', [{ name: 'e', rank: 2 }])],
    }).map((f) => f.path)).toEqual(['data[1].records[0].rank']);
  });

  it('does not judge a record its own dataset already refuses for repeating a key', () => {
    expect(judge(
      seed('upsert', [{ name: 'e', n: 10 }]),
      seed('upsert', [{ name: 'e', n: 10 }, { name: 'e', n: 30 }]),
    ).map(([, path]) => path)).toEqual(['data[1].records[1].name']);
  });
});

/**
 * [#41986] M2: a composed multi-package stack. `os validate`, `os build` and
 * `os lint` run the rule table twice: once over the union (`authoringRuleUnionStack`
 * in `@objectstack/cli` folds every package body's `data` into one list, reusing
 * the bodies' own dataset objects) and once per package (`packageBodyAsStack`:
 * the body is its own manifest, the artifact's `packages[]` its resolution
 * context). Both views are built here as those two functions build them; the
 * real seams, at every door, are pinned in `packages/cli/test/
 * seed-cross-dataset-doors-41986.test.ts`. One package is judged by its own
 * run; two packages are judged once, by the union run, in `packages[]` order
 * (#42086). Which is which is read from content, never object identity (S9).
 */
describe('validateSeedRepeatedKeys on a composed multi-package stack (#41986 M2)', () => {
  const BASE = 'com.example.seedbase';
  const ADDON = 'com.example.seedaddon';
  const compose = (baseData: unknown[], addonData: unknown[]) => {
    const base = defineStack({
      manifest: { id: BASE, namespace: 'pr', name: 'seedbase', version: '1.0.0', type: 'app' },
      objects: [PR_TASK],
      data: baseData,
    } as never);
    const addon = defineStack({
      manifest: { id: ADDON, namespace: 'pr', name: 'seedaddon', version: '1.0.0', type: 'module', dependencies: { [BASE]: '^1.0.0' } },
      data: addonData,
    } as never);
    return composeStacks([base, addon], { manifest: 'preserve' }) as unknown as Record<string, unknown> & {
      packages: Array<{ manifest: Record<string, unknown> }>;
    };
  };
  /** `authoringRuleUnionStack`: an absent top-level collection is folded from the bodies, by reference. */
  const unionOf = (composed: ReturnType<typeof compose>) => ({
    ...composed,
    objects: composed.packages.flatMap((p) => (p.manifest.objects as unknown[] | undefined) ?? []),
    data: composed.packages.flatMap((p) => (p.manifest.data as unknown[] | undefined) ?? []),
  });
  /** `packageBodyAsStack`, one per package entry. */
  const perPackageOf = (composed: ReturnType<typeof compose>) =>
    composed.packages.map((p) => ({ ...p.manifest, manifest: p.manifest, packages: composed.packages }));
  const seedFindings = (stack: Record<string, unknown>) =>
    runAuthoringRules('build', { normalized: stack, parsed: stack })
      .filter((f) => f.rule === SEED_RECORD_KEY_REPEATED)
      .map((f) => [f.path, f.where]);

  it('two packages that clash (#42086): the union run reports it once, naming both packages; neither package run does', () => {
    const composed = compose([seed('upsert', [{ name: 'e', n: 10 }])], [seed('upsert', [{ name: 'e', n: 20 }])]);
    expect(composed.data).toBeUndefined();
    const union = unionOf(composed);
    expect(union.data).toHaveLength(2);
    expect(seedFindings(union)).toEqual([['packages[1].manifest.data[0].records[0].n', `seed "pr_task" · package '${ADDON}' data[0].records[0]`]]);
    expect(perPackageOf(composed).map(seedFindings)).toEqual([[], []]);
  });

  it('the same pair inside one package: the per-package run refuses it, once, and the union leaves it to that run', () => {
    const composed = compose([], [seed('upsert', [{ name: 'e', n: 10 }]), seed('upsert', [{ name: 'e', n: 20 }])]);
    expect(seedFindings(unionOf(composed))).toEqual([]);
    // The add-on declares no `pr_task`: it is resolved through `packages[]`, as the load resolves it in one registry.
    expect(perPackageOf(composed).map(seedFindings)).toEqual([
      [],
      [['data[1].records[0].n', 'seed "pr_task" · data[1].records[0]']],
    ]);
  });

  it('S9: a flattened copy of a body\'s dataset is that package\'s, whether it is the same object or a copy', () => {
    const composed = compose([seed('upsert', [{ name: 'e', n: 10 }])], [seed('upsert', [{ name: 'e', n: 20 }])]);
    // The additive shape as `os lint` reads it (the bodies' own objects) and as a parse hands it (copies).
    const shared = { ...unionOf(composed) };
    const parsedCopies = { ...shared, data: JSON.parse(JSON.stringify(shared.data)) };
    // [#42086] Never judged as one package; the two packages' clash is the union run's cross-package finding.
    expect(seedFindings(shared)).toEqual([['packages[1].manifest.data[0].records[0].n', `seed "pr_task" · package '${ADDON}' data[0].records[0]`]]);
    expect(seedFindings(parsedCopies)).toEqual([['packages[1].manifest.data[0].records[0].n', `seed "pr_task" · package '${ADDON}' data[0].records[0]`]]);
  });

  it('S9: one package\'s run is still one package when its body arrives as a copy', () => {
    const composed = compose([], [seed('upsert', [{ name: 'e', n: 10 }]), seed('upsert', [{ name: 'e', n: 20 }])]);
    const copied = JSON.parse(JSON.stringify(composed)) as typeof composed;
    const views = copied.packages.map((p) => ({
      ...p.manifest, data: [...(p.manifest.data as unknown[] ?? [])], manifest: p.manifest, packages: copied.packages,
    }));
    expect(views.map(seedFindings)).toEqual([[], [['data[1].records[0].n', 'seed "pr_task" · data[1].records[0]']]]);
  });

  it('S9: top-level datasets no body carries are judged together, by their index in the top-level data', () => {
    const composed = compose([seed('upsert', [{ name: 'e', n: 10 }])], []);
    const additive = {
      ...unionOf(composed),
      data: [
        ...JSON.parse(JSON.stringify(unionOf(composed).data)),
        seed('upsert', [{ name: 'e', n: 30 }]),
        seed('upsert', [{ name: 'e', n: 40 }]),
      ],
    };
    // The pair of extras is refused; neither is judged against the package's copy at data[0].
    expect(seedFindings(additive)).toEqual([['data[2].records[0].n', 'seed "pr_task" · data[2].records[0]']]);
  });
});
