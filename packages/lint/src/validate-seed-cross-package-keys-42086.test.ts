// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { composeStacks, defineStack } from '@objectstack/spec';
import { runAuthoringRules } from './authoring-rules.js';
import { SEED_RECORD_KEY_REPEATED } from './validate-seed-repeated-keys.js';

/**
 * [#42086] Author time, two packages of one composition (ruling 7865226946):
 * a record of a later package in `packages[]` whose key an `upsert` /
 * `update` record of an earlier package writes, with a different literal for
 * a column both name, is reported once by the union run, naming both
 * packages; the earlier one's value is the one the load keeps. A masked column
 * both packages set on one key is refused without comparing the values, named
 * by its column alone. Every shape
 * that settles stays legal. The load's half is pinned in
 * `packages/metadata-protocol/src/seed-loader-cross-package-42086.test.ts`;
 * the doors in `packages/cli/test/seed-cross-dataset-doors-41986.test.ts`.
 */

const PR_TASK = {
  name: 'pr_task',
  fields: {
    name: { type: 'text' }, n: { type: 'number' }, m: { type: 'number' }, note: { type: 'text' },
    at: { type: 'time' }, api_key: { type: 'secret' }, pass: { type: 'password' },
    account: { type: 'lookup', reference: 'pr_account' },
  },
};

const seed = (mode: string | undefined, records: Record<string, unknown>[], extra: Record<string, unknown> = {}) => ({
  object: 'pr_task',
  ...(mode === undefined ? {} : { mode }),
  records,
  ...extra,
});

const BASE = 'com.example.seedbase';
const ADDON = 'com.example.seedaddon';
const THIRD = 'com.example.seedthird';

const body = (id: string, data: unknown[], withObject = false, deps: Record<string, string> = {}) => defineStack({
  manifest: { id, namespace: 'pr', name: id.split('.').pop(), version: '1.0.0', type: withObject ? 'app' : 'module', dependencies: deps },
  ...(withObject ? { objects: [PR_TASK] } : {}),
  data,
} as never);

const composeOf = (...stacks: unknown[]) =>
  composeStacks(stacks as never, { manifest: 'preserve' }) as unknown as Record<string, unknown> & {
    packages: Array<{ manifest: Record<string, unknown> }>;
  };

/** `authoringRuleUnionStack`, as the #41986 M2 pins build it. */
const unionOf = (composed: ReturnType<typeof composeOf>) => ({
  ...composed,
  objects: composed.packages.flatMap((p) => (p.manifest.objects as unknown[] | undefined) ?? []),
  data: composed.packages.flatMap((p) => (p.manifest.data as unknown[] | undefined) ?? []),
});
const perPackageOf = (composed: ReturnType<typeof composeOf>) =>
  composed.packages.map((p) => ({ ...p.manifest, manifest: p.manifest, packages: composed.packages }));
const findingsOf = (stack: Record<string, unknown>) =>
  runAuthoringRules('build', { normalized: stack, parsed: stack }).filter((f) => f.rule === SEED_RECORD_KEY_REPEATED);

const two = (a: unknown[], b: unknown[]) =>
  composeOf(body(BASE, a, true), body(ADDON, b, false, { [BASE]: '^1.0.0' }));

describe('[#42086] seed-record-key-repeated across two packages of one composition', () => {
  it('refuses the later package\'s record once, from the union run, naming both packages; no package run reports it', () => {
    const composed = two([seed('upsert', [{ name: 'e', n: 10 }])], [seed('upsert', [{ name: 'e', n: 20 }])]);
    const [finding, ...rest] = findingsOf(unionOf(composed));
    expect(rest).toEqual([]);
    expect(finding.path).toBe('packages[1].manifest.data[0].records[0].n');
    expect(finding.message).toContain(`of package '${ADDON}' data[0]`);
    expect(finding.message).toContain(`of package '${BASE}' data[0].records[0] (a 'upsert' dataset)`);
    expect(finding.message).toContain(`'n' (20 here, another value there)`);
    expect(finding.message).not.toContain('10 there');
    expect(finding.message).toContain(`keeps the value of package '${BASE}'`);
    expect(perPackageOf(composed).map(findingsOf)).toEqual([[], []]);
  });

  it('packages[] order decides: the other order refuses the other package', () => {
    const composed = composeOf(
      body(ADDON, [seed('upsert', [{ name: 'e', n: 20 }])]),
      body(BASE, [seed('upsert', [{ name: 'e', n: 10 }])], true),
    );
    const [finding] = findingsOf(unionOf(composed));
    expect(finding.path).toBe('packages[1].manifest.data[0].records[0].n');
    expect(finding.message).toContain(`keeps the value of package '${ADDON}'`);
  });

  it('an `update` of the later package is refused as well', () => {
    const composed = two([seed('upsert', [{ name: 'e', n: 10 }])], [seed('update', [{ name: 'e', n: 20 }])]);
    expect(findingsOf(unionOf(composed)).map((f) => f.path)).toEqual(['packages[1].manifest.data[0].records[0].n']);
  });

  it('a third package is judged against both earlier ones; a refused record holds no key', () => {
    const composed = composeOf(
      body(BASE, [seed('upsert', [{ name: 'e', n: 10 }])], true),
      body(ADDON, [seed('upsert', [{ name: 'e', n: 20 }])]),
      body(THIRD, [seed('upsert', [{ name: 'e', n: 20 }])]),
    );
    const findings = findingsOf(unionOf(composed));
    expect(findings.map((f) => f.path)).toEqual([
      'packages[1].manifest.data[0].records[0].n',
      'packages[2].manifest.data[0].records[0].n',
    ]);
    expect(findings[1].message).toContain(`keeps the value of package '${BASE}'`);
  });

  it('a masked column clashing between two packages is named by its column alone', () => {
    const composed = two(
      [seed('upsert', [{ name: 'e', api_key: 'sk-first-secret', pass: 'pw-1' }])],
      [seed('upsert', [{ name: 'e', api_key: 'sk-second-secret', pass: 'pw-2' }])],
    );
    const [finding] = findingsOf(unionOf(composed));
    expect(finding.message).toContain("'api_key' (a masked column both packages set: not compared, no value shown)");
    expect(finding.message).toContain("'pass' (a masked column both packages set: not compared, no value shown)");
    expect(JSON.stringify(finding)).not.toMatch(/sk-first|sk-second|pw-1|pw-2/);
  });

  it('a masked column both packages set to the same value is refused as well: the values are not compared', () => {
    const composed = two(
      [seed('upsert', [{ name: 'e', api_key: 'sk-same' }])],
      [seed('upsert', [{ name: 'e', api_key: 'sk-same' }])],
    );
    const [finding] = findingsOf(unionOf(composed));
    expect(finding.path).toBe('packages[1].manifest.data[0].records[0].api_key');
    expect(JSON.stringify(finding)).not.toContain('sk-same');
  });

  /** What the hint says after the remedy, whichever columns clash. */
  const ORDER = ' Which value the load keeps follows the load order: a package loads after the packages it depends on, '
    + 'and reordering packages[] changes it only where neither depends on the other.';
  const SAME_VALUE = "one of the two packages stops setting the column on this record, gives it the same value, or makes its dataset 'ignore'.";
  it.each([
    ['plain columns alone: the same value is offered', { n: 10, m: 1 }, { n: 20, m: 2 }, `Keep one value: ${SAME_VALUE}`],
    ['masked columns alone: it is not', { api_key: 'sk-first', pass: 'pw-1' }, { api_key: 'sk-second', pass: 'pw-2' },
      "Keep one value: one of the two packages stops setting the column on this record, or makes its dataset 'ignore'."],
    ['a masked and a plain column: it is offered for the plain one, by name', { api_key: 'sk-first', n: 10 }, { api_key: 'sk-second', n: 20 },
      'Keep one value per column: one of the two packages stops setting the column on this record, or makes its dataset '
      + "'ignore'. Giving both the same value settles 'n' only: a masked column is refused whatever its values."],
  ])('[#39769] the hint offers only what settles the clash: %s', (_label, first, second, remedy) => {
    const composed = two([seed('upsert', [{ name: 'e', ...first }])], [seed('upsert', [{ name: 'e', ...second }])]);
    const [finding, ...rest] = findingsOf(unionOf(composed));
    expect(rest).toEqual([]);
    expect(finding.hint).toBe(remedy + ORDER);
  });

  it('L2 S3: a dependent listed ahead of its base in packages[] is still judged after it (dependency order)', () => {
    const composed = two([seed('upsert', [{ name: 'e', n: 10 }])], [seed('upsert', [{ name: 'e', n: 20 }])]);
    // The add-on (packages[1]) is listed first; the order the union fold hands the rule is the resolver's.
    const reordered = { ...composed, packages: [composed.packages[1], composed.packages[0]] };
    const union = unionOf(reordered);
    Object.defineProperty(union, Symbol.for('objectstack.stack.package-load-order'), { value: [BASE, ADDON] });
    const [finding] = findingsOf(union);
    expect(finding.path).toBe('packages[0].manifest.data[0].records[0].n');
    expect(finding.message).toContain(`keeps the value of package '${BASE}'`);
    // CONTROL: with no load order carried, packages[] order is read.
    const [byArray] = findingsOf(unionOf(reordered));
    expect(byArray.path).toBe('packages[1].manifest.data[0].records[0].n');
  });

  it('CONTROL: a masked column inside one package is still not compared (#41986)', () => {
    const composed = two([], [seed('upsert', [{ name: 'e', api_key: 'sk-1' }]), seed('upsert', [{ name: 'e', api_key: 'sk-2' }])]);
    expect(perPackageOf(composed).map(findingsOf)).toEqual([[], []]);
    expect(findingsOf(unionOf(composed))).toEqual([]);
  });

  it.each([
    ['disjoint columns', 'upsert', { name: 'e', n: 10 }, 'upsert', { name: 'e', m: 5 }],
    ['the same value', 'upsert', { name: 'e', n: 10 }, 'upsert', { name: 'e', n: 10 }],
    ["an 'ignore' side (hotcrm's shape)", undefined, { name: 'e', n: 10, note: 'a' }, 'update', { name: 'e', m: 7 }],
    ["an 'ignore' later", 'upsert', { name: 'e', n: 10 }, undefined, { name: 'e', n: 20 }],
    ['a time (left to the load)', 'upsert', { name: 'e', at: '09:00' }, 'upsert', { name: 'e', at: '09:00:00' }],
    ['a reference (left to the load)', 'upsert', { name: 'e', account: 'Acme' }, 'upsert', { name: 'e', account: 'acc_1' }],
    ['different keys', 'upsert', { name: 'e', n: 10 }, 'upsert', { name: 'f', n: 20 }],
  ])('CONTROL, settles across packages: %s', (_label, ma, ra, mb, rb) => {
    const composed = two([seed(ma, [ra])], [seed(mb, [rb])]);
    expect(findingsOf(unionOf(composed))).toEqual([]);
  });

  it('CONTROL: env lists that never meet are not compared', () => {
    const composed = two([seed('upsert', [{ name: 'e', n: 10 }], { env: ['dev'] })], [seed('upsert', [{ name: 'e', n: 20 }], { env: ['prod'] })]);
    expect(findingsOf(unionOf(composed))).toEqual([]);
  });
});
