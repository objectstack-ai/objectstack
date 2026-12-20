// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41986] `seed-record-key-repeated` judges two writing datasets of one object
 * against each other inside one package by that package's run, and [#42086]
 * two packages once, by the union run in `packages[]` order; every
 * author-time door must answer alike for one stack. This file pins that through the real seams, one
 * case per stack shape:
 *
 * - no `packages[]`: every dataset is one package's;
 * - a `manifest: 'preserve'` composition that carries no flattened top level
 *   (each body owns its datasets, the union run folds them in);
 * - the additive shape: top-level `data` beside `packages[]`, which
 *   `'preserve'` emits whenever an input has no manifest. Its top level holds
 *   a copy of every body's dataset plus the datasets no body carries.
 *
 * The seams: `authoringRuleUnionStack` + `runAuthoringRules` (the union run
 * `os build` and `os validate` make over the parsed stack),
 * `runPerPackageAuthoringRules` (the per-package pass of all three doors),
 * `judgeAuthorTimeRules` (`os verify`'s copy of `os validate`'s pipeline,
 * which parses), and `lintConfig` (`os lint`, which never parses and hands
 * the rule the composition's own objects). A parse hands the rule a flattened
 * copy and a body copy that are two objects; `os lint` hands it one object in
 * both places. The rule reads which package a dataset belongs to from content,
 * so both answer the same; a reading by object identity split them (S9).
 */

import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectStackDefinitionSchema, composeStacks, defineStack, normalizeStackInput } from '@objectstack/spec';
import { runAuthoringRules } from '@objectstack/lint';
import { authoringRuleUnionStack } from '../src/utils/stack-collections.js';
import { runPerPackageAuthoringRules } from '../src/utils/artifact-packages.js';
import { judgeAuthorTimeRules } from '../src/utils/author-time-rules.js';
import { lintConfig } from '../src/commands/lint.js';

const RULE = 'seed-record-key-repeated';
const BASE = 'com.example.seedbase';
const ADDON = 'com.example.seedaddon';
const CONFIG_DIR = mkdtempSync(join(tmpdir(), 'seed-doors-41986-'));
afterAll(() => rmSync(CONFIG_DIR, { recursive: true, force: true }));

const PR_TASK = {
  name: 'pr_task',
  label: 'Task',
  sharingModel: 'private',
  fields: {
    name: { type: 'text', label: 'Name' },
    n: { type: 'number', label: 'N' },
  },
};

const seed = (n: number) => ({ object: 'pr_task', mode: 'upsert', records: [{ name: 'e', n }] });

const baseStack = (data: unknown[]) => defineStack({
  manifest: { id: BASE, namespace: 'pr', name: 'seedbase', version: '1.0.0', type: 'app' },
  objects: [PR_TASK],
  data,
} as never) as Record<string, unknown>;

const addonStack = (data: unknown[]) => defineStack({
  manifest: {
    id: ADDON, namespace: 'pr', name: 'seedaddon', version: '1.0.0', type: 'module',
    dependencies: { [BASE]: '^1.0.0' },
  },
  data,
} as never) as Record<string, unknown>;

/** An input with no manifest: no body can own its datasets, so the composition stays additive. */
const looseStack = (data: unknown[]) => defineStack({ data } as never) as Record<string, unknown>;

type Composed = Record<string, unknown> & { packages?: Array<{ manifest: Record<string, unknown> }> };
const compose = (...stacks: Record<string, unknown>[]): Composed =>
  composeStacks(stacks as never, { manifest: 'preserve' }) as unknown as Composed;

/** One door's verdict on the rule: each finding as `[path, where]`. */
type Verdict = Array<[string, string]>;
const pick = (findings: ReadonlyArray<{ rule: string; path: string; where: string }>): Verdict =>
  findings.filter((f) => f.rule === RULE).map((f) => [f.path, f.where]);

/** `os build` / `os validate`'s two runs over the parsed stack, through the real seams. */
function unionAndPerPackage(config: Composed): { union: Verdict; perPackage: Verdict } {
  const parsed = ObjectStackDefinitionSchema.parse(normalizeStackInput(config)) as Record<string, unknown>;
  const union = authoringRuleUnionStack(parsed);
  const unionFindings = runAuthoringRules('build', { normalized: union, parsed: union });
  const perPackage = runPerPackageAuthoringRules({ command: 'build', parsed, unionFindings });
  return { union: pick(unionFindings), perPackage: pick(perPackage.findings) };
}

/** `os verify`'s stage (`os validate`'s pipeline): which stage refused, and the rule's findings there. */
function verify(config: Composed): { stage: string | null; findings: Verdict } {
  const verdict = judgeAuthorTimeRules('build', config, CONFIG_DIR);
  if (verdict.refusal === null) return { stage: null, findings: [] };
  if (verdict.refusal.stage === 'schema') return { stage: 'schema', findings: [] };
  // Nothing else refuses the fixture, so the stage the verdict names is this rule's.
  expect(verdict.refusal.errors.filter((e) => e.rule !== RULE)).toEqual([]);
  return { stage: verdict.refusal.stage, findings: pick(verdict.refusal.errors) };
}

/** `os lint`: the rule's issues, `where` read back off the message's head. */
function lint(config: Composed): Verdict {
  return lintConfig(normalizeStackInput(config))
    .filter((issue) => issue.rule === RULE)
    .map((issue) => [issue.path ?? '', issue.message.slice(0, issue.message.indexOf(': '))]);
}

const IN_UNION = (di: number): [string, string] => [`data[${di}].records[0].n`, `seed "pr_task" · data[${di}].records[0]`];
/** [#42086] The union run's one finding for a clash between the two packages, naming the later. */
const ACROSS: [string, string] = [
  'packages[1].manifest.data[0].records[0].n', `seed "pr_task" · package '${ADDON}' data[0].records[0]`,
];
const IN_ADDON = (di: number): [string, string] =>
  [`data[${di}].records[0].n`, `package '${ADDON}' — seed "pr_task" · data[${di}].records[0]`];

describe('seed-record-key-repeated across datasets, at every door (#41986 S9)', () => {
  it('no packages[]: two datasets of the stack are one package and the union run refuses the later', () => {
    const config = baseStack([seed(10), seed(20)]) as Composed;
    expect(config.packages).toBeUndefined();
    expect(unionAndPerPackage(config)).toEqual({ union: [IN_UNION(1)], perPackage: [] });
    expect(verify(config)).toEqual({ stage: 'rules', findings: [IN_UNION(1)] });
    expect(lint(config)).toEqual([IN_UNION(1)]);
  });

  describe("a 'preserve' composition with no flattened top level", () => {
    it('a clash between two packages is refused once, by the union run, at every door (#42086)', () => {
      const config = compose(baseStack([seed(10)]), addonStack([seed(20)]));
      expect(config.data).toBeUndefined();
      expect(config.packages).toHaveLength(2);
      expect(unionAndPerPackage(config)).toEqual({ union: [ACROSS], perPackage: [] });
      expect(verify(config)).toEqual({ stage: 'rules', findings: [ACROSS] });
      expect(lint(config)).toEqual([ACROSS]);
    });

    it('[#42086] L2 S3: the add-on listed first is still judged after its base (dependency order), at every door', () => {
      const config = compose(addonStack([seed(20)]), baseStack([seed(10)]));
      expect(config.packages!.map((p) => p.manifest.id)).toEqual([ADDON, BASE]);
      const addonFirst: [string, string] = [
        'packages[0].manifest.data[0].records[0].n', `seed "pr_task" · package '${ADDON}' data[0].records[0]`,
      ];
      expect(unionAndPerPackage(config)).toEqual({ union: [addonFirst], perPackage: [] });
      expect(verify(config)).toEqual({ stage: 'rules', findings: [addonFirst] });
      expect(lint(config)).toEqual([addonFirst]);
    });

    it("the same pair inside one package is refused once, by that package's run, at every door", () => {
      const config = compose(baseStack([]), addonStack([seed(10), seed(20)]));
      expect(config.data).toBeUndefined();
      expect(unionAndPerPackage(config)).toEqual({ union: [], perPackage: [IN_ADDON(1)] });
      expect(verify(config)).toEqual({ stage: 'package-rules', findings: [IN_ADDON(1)] });
      expect(lint(config)).toEqual([IN_ADDON(1)]);
    });
  });

  describe('the additive shape (top-level data beside packages[])', () => {
    it("a clash between two packages' flattened copies is refused once, by the union run, parsed or not (#42086)", () => {
      const config = compose(baseStack([seed(10)]), addonStack([seed(20)]), looseStack([]));
      expect(config.packages).toHaveLength(2);
      expect(config.data).toHaveLength(2);
      // `os lint` is handed the composition's own objects: the copy IS the body's dataset.
      expect((config.data as unknown[])[1]).toBe((config.packages![1].manifest.data as unknown[])[0]);
      expect(unionAndPerPackage(config)).toEqual({ union: [ACROSS], perPackage: [] });
      expect(verify(config)).toEqual({ stage: 'rules', findings: [ACROSS] });
      expect(lint(config)).toEqual([ACROSS]);
    });

    it("the same pair inside one package is refused once, by that package's run, at every door", () => {
      const config = compose(baseStack([]), addonStack([seed(10), seed(20)]), looseStack([]));
      expect(config.packages).toHaveLength(2);
      expect(config.data).toHaveLength(2);
      expect(unionAndPerPackage(config)).toEqual({ union: [], perPackage: [IN_ADDON(1)] });
      expect(verify(config)).toEqual({ stage: 'package-rules', findings: [IN_ADDON(1)] });
      expect(lint(config)).toEqual([IN_ADDON(1)]);
    });

    it('top-level datasets no body carries are judged together by the union run, indexed in the top-level data; never against a copy', () => {
      const config = compose(baseStack([seed(10)]), addonStack([]), looseStack([seed(30), seed(40)]));
      expect(config.packages).toHaveLength(2);
      expect(config.data).toHaveLength(3);
      expect(unionAndPerPackage(config)).toEqual({ union: [IN_UNION(2)], perPackage: [] });
      expect(verify(config)).toEqual({ stage: 'rules', findings: [IN_UNION(2)] });
      expect(lint(config)).toEqual([IN_UNION(2)]);
    });
  });
});
