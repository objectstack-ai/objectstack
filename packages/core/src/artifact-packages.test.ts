// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `resolveArtifactPackageOrder`'s ABSENT branch is `undefined` only (#19926,
 * ruling A).
 *
 * `ObjectStackDefinitionSchema.packages` is `z.array(ArtifactPackageSchema)
 * .optional()`, and `.optional()` admits `undefined`, not `null`. So `null` is
 * a present, non-array `packages`: malformed, and refused with the same
 * envelope as `{}`, `0` or `'x'`. The rule is stated once, beside
 * `AssembledPackageBodySchema` (`@objectstack/spec`, `stack.zod.ts`).
 *
 * The resolver's wider behaviour (ordering, the entry gate, duplicates) is
 * pinned where its load path is, in `@objectstack/objectql`'s
 * `artifact-load-path.test.ts`. This file pins the one branch every reader of
 * `packages` inherits from here, and what an entry refusal ends on: shape
 * advice for an entry whose shape is wrong, the content refusal itself for an
 * entry wrapped correctly whose content is refused.
 */

import { describe, it, expect, vi } from 'vitest';
import { ArtifactPackageSchema } from '@objectstack/spec';
import {
  AT_REST_TOLERATED_RULES,
  BOOK_INCLUDE_QUESTION_MARK_RULE_ID,
  FLOW_CONCURRENT_PAUSE_RULE_ID,
  FLOW_SEQUENTIAL_PAUSE_RULE_ID,
  parseWithPosture,
} from '@objectstack/spec/automation';
import { resolveArtifactPackageEntries, resolveArtifactPackageOrder, type ArtifactPackageError } from './artifact-packages';

// Counted, never replaced: the real parse still runs, and #45931 below reads how often.
vi.mock('@objectstack/spec/automation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@objectstack/spec/automation')>();
  return { ...actual, parseWithPosture: vi.fn(actual.parseWithPosture) };
});

const manifest = { id: 'com.example.a', name: 'A', version: '1.0.0', type: 'app' };

function refusalOf(artifact: unknown): ArtifactPackageError | undefined {
  try {
    resolveArtifactPackageOrder(artifact, { posture: 'strict' });
    return undefined;
  } catch (err) {
    return err as ArtifactPackageError;
  }
}

describe('resolveArtifactPackageOrder — `packages: null` is malformed, not absent', () => {
  it('refuses `packages: null` with INVALID_ARTIFACT_PACKAGES / 422', () => {
    const refused = refusalOf({ manifest, packages: null });
    expect(refused).toBeInstanceOf(Error);
    expect(refused?.code).toBe('INVALID_ARTIFACT_PACKAGES');
    expect(refused?.status).toBe(422);
  });

  it.each([
    ['{}', {}],
    ['0', 0],
    ["'x'", 'x'],
  ])('refuses `packages: %s` with the same envelope — `null` is one of these, not a fourth case', (_label, packages) => {
    const refused = refusalOf({ manifest, packages });
    expect(refused?.code).toBe('INVALID_ARTIFACT_PACKAGES');
    expect(refused?.status).toBe(422);
  });

  it('control: an ABSENT `packages` (no key, or an explicit `undefined`) is the single-package branch, returned by identity', () => {
    const noKey = { manifest };
    const explicitUndefined = { manifest, packages: undefined };
    for (const artifact of [noKey, explicitUndefined]) {
      expect(refusalOf(artifact)).toBeUndefined();
      const resolved = resolveArtifactPackageOrder(artifact, { posture: 'strict' });
      expect(resolved).toHaveLength(1);
      expect(resolved[0]).toBe(artifact);
    }
  });

  it('control: an ARRAY `packages` resolves to its bodies, by reference', () => {
    const body = { ...manifest };
    const resolved = resolveArtifactPackageOrder({ packages: [{ manifest: body }] }, { posture: 'strict' });
    expect(resolved).toHaveLength(1);
    expect(resolved[0]).toBe(body);
    expect(resolveArtifactPackageOrder({ packages: [] }, { posture: 'strict' })).toEqual([]);
  });
});

describe('an entry refusal ends on what is wrong with the entry', () => {
  // Anchors on the two pieces of advice, not their whole wording: what is
  // pinned is WHICH entry is given which advice.
  const WRAPPER = 'wrap an inlined body as';
  const GLOBS = 'glob patterns';

  const entryRefusal = (entry: unknown): ArtifactPackageError => {
    const refused = refusalOf({ packages: [entry] });
    expect(refused?.code).toBe('INVALID_ARTIFACT_PACKAGE_ENTRY');
    expect(refused?.status).toBe(422);
    return refused!;
  };

  it.each([
    ['an inlined body', { ...manifest }],
    ['an entry that is not an object', 'x'],
    ['an entry with no `manifest`', {}],
    ['a `manifest` that is not an object', { manifest: 'x' }],
  ])('the WRAPPER is wrong — %s — so the refusal ends on the wrapper advice', (_label, entry) => {
    const { message } = entryRefusal(entry);
    expect(message).toContain(WRAPPER);
    expect(message).not.toContain(GLOBS);
  });

  it.each([
    ['`objects` carrying a glob', { manifest: { ...manifest, objects: ['./src/objects/*.object.ts'] } }],
    ['`datasources` carrying a glob', { manifest: { ...manifest, datasources: ['./src/*.datasource.ts'] } }],
    ['`objects` that is one glob string', { manifest: { ...manifest, objects: './src/objects/**' } }],
  ])('the BODY is the authoring stage — %s — so the refusal ends on the assembled-body advice', (_label, entry) => {
    const { message } = entryRefusal(entry);
    expect(message).toContain(GLOBS);
    expect(message).not.toContain(WRAPPER);
  });

  it.each([
    ['an invalid package id', { manifest: { ...manifest, id: '' } }],
    ['an undeclared key in the body (reported AT `manifest`)', { manifest: { ...manifest, bogus: 1 } }],
    ['an object definition that is not a valid definition', { manifest: { ...manifest, objects: [{ label: 'no name' }] } }],
    ['an undeclared `source`', { manifest: { ...manifest }, source: 'nope' }],
  ])('the entry is wrapped correctly and its CONTENT is refused — %s — so the refusal ends on that refusal', (_label, entry) => {
    const { message } = entryRefusal(entry);
    expect(message).not.toContain(WRAPPER);
    expect(message).not.toContain(GLOBS);
    // The last thing said is the schema's own sentence for the last issue,
    // read off the same parse the resolver runs rather than copied here.
    const verdict = ArtifactPackageSchema.safeParse(entry);
    expect(verdict.success).toBe(false);
    const issues = verdict.success ? [] : verdict.error.issues;
    expect(issues.length).toBeLessThanOrEqual(5);
    const last = issues[issues.length - 1].message.trimEnd().replace(/[.!?]$/, '');
    expect(message.trimEnd().replace(/[.!?]$/, '').endsWith(last)).toBe(true);
  });

  it('a content refusal with issues withheld ends on the count, with no advice after it', () => {
    const objects = Array.from({ length: 7 }, () => ({ label: 'no name' }));
    const { message } = entryRefusal({ manifest: { ...manifest, objects } });
    expect(message).toMatch(/\(\+\d+ more\)\.$/);
    expect(message).not.toContain(WRAPPER);
    expect(message).not.toContain(GLOBS);
  });
});

describe('packages that depend on each other in a cycle are refused with CYCLIC_ARTIFACT_PACKAGES', () => {
  const pkg = (id: string, dependencies?: Record<string, string>) => ({
    manifest: { id, name: id, version: '1.0.0', type: 'module', ...(dependencies ? { dependencies } : {}) },
  });

  it('a two-package cycle answers 422 CYCLIC_ARTIFACT_PACKAGES, naming the cycle in the message and in `details.cycle`', () => {
    const refused = refusalOf({
      packages: [pkg('com.example.a', { 'com.example.b': '^1.0.0' }), pkg('com.example.b', { 'com.example.a': '^1.0.0' })],
    });
    expect(refused).toBeInstanceOf(Error);
    expect(refused?.code).toBe('CYCLIC_ARTIFACT_PACKAGES');
    expect(refused?.status).toBe(422);
    expect(refused?.details).toEqual({ cycle: ['com.example.a', 'com.example.b', 'com.example.a'] });
    expect(refused?.message).toContain('"com.example.a" -> "com.example.b" -> "com.example.a"');
  });

  it('the cycle path skips packages outside it, and ignores a dependency on a package the artifact does not carry', () => {
    const refused = refusalOf({
      packages: [
        pkg('com.example.base', { '@external/auth': '^2.0.0' }),
        pkg('com.example.a', { 'com.example.base': '*', 'com.example.c': '*' }),
        pkg('com.example.b', { 'com.example.a': '*' }),
        pkg('com.example.c', { 'com.example.b': '*' }),
      ],
    });
    expect(refused?.code).toBe('CYCLIC_ARTIFACT_PACKAGES');
    expect(refused?.details).toEqual({ cycle: ['com.example.a', 'com.example.c', 'com.example.b', 'com.example.a'] });
  });

  it('control: the same packages without the closing edge resolve in dependency order', () => {
    const resolved = resolveArtifactPackageOrder({
      packages: [pkg('com.example.a', { 'com.example.b': '^1.0.0' }), pkg('com.example.b')],
    }, { posture: 'strict' }) as Array<{ id: string }>;
    expect(resolved.map((body) => body.id)).toEqual(['com.example.b', 'com.example.a']);
  });
});

/**
 * [#39282] An entry already published is LOADED past the two durable-pause
 * rules under the `at-rest` posture, with a finding; the `strict` posture
 * refuses it as before. The fixture is the shape that dropped HotCRM 7.0.1:
 * `quote_generation`'s `notify_owner`, two complementary CEL edges to two
 * `screen` nodes, in the revenue package at `packages[1]`.
 */
describe('#39282 — an at-rest read loads an entry past the durable-pause rules, with a finding', () => {
  const screen = (id: string) => ({ id, type: 'screen', label: id, config: { fields: [{ name: 'note', label: 'Note', type: 'text' }] } });
  const quoteGeneration = (edges: 'complementary' | 'unconditional') => ({
    name: 'quote_generation',
    label: 'Generate Quote',
    type: 'screen',
    variables: [{ name: 'skippedCount', type: 'number', isInput: false, isOutput: false, defaultValue: 0 }],
    nodes: [
      { id: 'start', type: 'start', label: 'Start' },
      { id: 'notify_owner', type: 'notify', label: 'Notify owner', config: { title: 'Quote ready', recipients: 'owner_user' } },
      screen('result'),
      screen('result_partial'),
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'notify_owner' },
      { id: 'e6', source: 'notify_owner', target: 'result', ...(edges === 'complementary' ? { condition: 'skippedCount == 0' } : {}) },
      { id: 'e16', source: 'notify_owner', target: 'result_partial', ...(edges === 'complementary' ? { condition: '!(skippedCount == 0)' } : {}) },
    ],
  });
  const artifact = (flow: unknown) => ({
    packages: [
      { manifest: { id: 'app.hotcrm.core', name: 'Core', version: '7.0.1', type: 'app' } },
      { manifest: { id: 'app.hotcrm.revenue', name: 'Revenue', version: '7.0.1', type: 'app', flows: [flow] } },
      { manifest: { id: 'app.hotcrm.service', name: 'Service', version: '7.0.1', type: 'app', dependencies: { 'app.hotcrm.revenue': '^7' } } },
    ],
  });

  it.each([
    ['sequential', 'complementary', FLOW_SEQUENTIAL_PAUSE_RULE_ID, 'manifest.flows.0.edges.1'],
    ['concurrent', 'unconditional', FLOW_CONCURRENT_PAUSE_RULE_ID, 'manifest.flows.0.edges.2'],
  ] as const)('%s rule: at rest every package loads, the finding rides on packages[1] only', (_label, edges, ruleId, path) => {
    const input = artifact(quoteGeneration(edges));
    const entries = resolveArtifactPackageEntries(input, { posture: 'at-rest' });
    expect(entries.map((e) => (e.manifest as { id: string }).id)).toEqual(['app.hotcrm.core', 'app.hotcrm.revenue', 'app.hotcrm.service']);
    // The ORIGINAL bodies, by reference, as on every read.
    expect(entries[1].manifest).toBe(input.packages[1].manifest);
    expect(entries[0].findings).toBeUndefined();
    expect(entries[2].findings).toBeUndefined();
    expect(entries[1].findings).toHaveLength(1);
    expect(entries[1].findings![0].ruleId).toBe(ruleId);
    expect(entries[1].findings![0].path.join('.')).toBe(path);
    expect(entries[1].findings![0].message).toContain('`notify_owner`');
    // The bodies-only projection loads the same three.
    expect(resolveArtifactPackageOrder(input, { posture: 'at-rest' })).toHaveLength(3);
  });

  it.each([
    ['sequential', 'complementary'],
    ['concurrent', 'unconditional'],
  ] as const)('%s rule: strict still refuses the artifact with INVALID_ARTIFACT_PACKAGE_ENTRY / 422 at packages[1]', (_label, edges) => {
    const refused = refusalOf(artifact(quoteGeneration(edges)));
    expect(refused?.code).toBe('INVALID_ARTIFACT_PACKAGE_ENTRY');
    expect(refused?.status).toBe(422);
    expect(refused?.message).toContain('`packages[1]`');
    expect(refused?.message).toContain('parks the run');
  });

  it.each([
    ['an unknown key on the flow', { bogus: 1 }],
    ['a wrong type on the flow (`label` a number)', { label: 42 }],
  ])('a structural error is still refused at rest: %s', (_label, extra) => {
    let refused: ArtifactPackageError | undefined;
    try {
      resolveArtifactPackageEntries(artifact({ ...quoteGeneration('complementary'), ...extra }), { posture: 'at-rest' });
    } catch (err) {
      refused = err as ArtifactPackageError;
    }
    expect(refused?.code).toBe('INVALID_ARTIFACT_PACKAGE_ENTRY');
    expect(refused?.status).toBe(422);
    expect(refused?.message).toContain('`packages[1]`');
  });

  it('an entry with no hit carries no `findings` key at rest (absent, never an empty array)', () => {
    const [entry] = resolveArtifactPackageEntries({ packages: [{ manifest }] }, { posture: 'at-rest' });
    expect('findings' in entry).toBe(false);
  });
});


/**
 * A book group's `include` pattern holding a `?` is refused at publish and
 * loaded at rest: the `at-rest` posture loads the entry with a finding, the
 * `strict` posture refuses it.
 */
describe('a book `include` pattern holding `?`: loaded at rest with a finding, refused strict', () => {
  const book = (include: string) => ({
    name: 'ops_manual', label: 'Ops', audience: { permissionSet: 'ops' }, groups: [{ key: 'g', label: 'G', include }],
  });
  const artifact = (include: string) => ({
    packages: [
      { manifest: { id: 'com.example.core', name: 'Core', version: '1.0.0', type: 'app' } },
      { manifest: { id: 'com.example.docs', name: 'Docs', version: '1.0.0', type: 'app', books: [book(include)] } },
    ],
  });

  it('at rest every package loads, the finding rides on packages[1] only', () => {
    const input = artifact('guides?');
    const entries = resolveArtifactPackageEntries(input, { posture: 'at-rest' });
    expect(entries.map((e) => (e.manifest as { id: string }).id)).toEqual(['com.example.core', 'com.example.docs']);
    expect(entries[0].findings).toBeUndefined();
    expect(entries[1].findings?.map((f) => [f.ruleId, f.path.join('.')])).toEqual([
      [BOOK_INCLUDE_QUESTION_MARK_RULE_ID, 'manifest.books.0.groups.0.include'],
    ]);
  });

  it('strict refuses the artifact with INVALID_ARTIFACT_PACKAGE_ENTRY / 422 at packages[1]', () => {
    const refused = refusalOf(artifact('guides?'));
    expect(refused?.code).toBe('INVALID_ARTIFACT_PACKAGE_ENTRY');
    expect(refused?.status).toBe(422);
    expect(refused?.message).toContain('`packages[1]`');
  });

  it('CONTROL: the same artifact with `guide*` loads strict, with no finding', () => {
    expect(refusalOf(artifact('guide*'))).toBeUndefined();
    const entries = resolveArtifactPackageEntries(artifact('guide*'), { posture: 'at-rest' });
    expect(entries.every((e) => !('findings' in e))).toBe(true);
  });
});

/**
 * A dashboard that repeats a widget id, in an artifact already installed or
 * built, is loaded at rest with one finding (ruling record 7859140568, option
 * A); the `strict` posture refuses it, and a structural error beside it is
 * refused at rest too. The rule's id is its D3 entry's, which the spec keeps
 * off the public export list, so it is spelled here and pinned as a member of
 * the exported set.
 */
describe('a dashboard repeating a widget id: loaded at rest with a finding, refused strict', () => {
  const RULE_ID = 'ui-dashboard-widget-duplicate-id-refused';
  const widget = (id: string, x: number) => ({
    id, type: 'metric', dataset: 'ops_metrics', values: ['task_count'], layout: { x, y: 0, w: 3, h: 2 },
  });
  const dashboard = (secondId: string, extra: Record<string, unknown> = {}) => ({
    name: 'ops_board', label: 'Ops', widgets: [widget('kpi', 0), widget(secondId, 3)], ...extra,
  });
  const artifact = (board: unknown) => ({
    packages: [
      { manifest: { id: 'com.example.core', name: 'Core', version: '1.0.0', type: 'app' } },
      { manifest: { id: 'com.example.ops', name: 'Ops', version: '1.0.0', type: 'app', dashboards: [board] } },
      { manifest: { id: 'com.example.reports', name: 'Reports', version: '1.0.0', type: 'app', dependencies: { 'com.example.ops': '^1' } } },
    ],
  });

  it('the rule is a member of the exported set', () => {
    expect(AT_REST_TOLERATED_RULES).toContain(RULE_ID);
  });

  it('at rest every package loads, exactly one finding rides on packages[1], naming the dashboard position and the id', () => {
    const input = artifact(dashboard('kpi'));
    const entries = resolveArtifactPackageEntries(input, { posture: 'at-rest' });
    expect(entries.map((e) => (e.manifest as { id: string }).id)).toEqual(['com.example.core', 'com.example.ops', 'com.example.reports']);
    // The ORIGINAL body, by reference: both widgets are still there.
    expect(entries[1].manifest).toBe(input.packages[1].manifest);
    expect('findings' in entries[0]).toBe(false);
    expect('findings' in entries[2]).toBe(false);
    expect(entries[1].findings?.map((f) => [f.ruleId, f.path.join('.')])).toEqual([
      [RULE_ID, 'manifest.dashboards.0.widgets.1.id'],
    ]);
    expect(entries[1].findings![0].message).toContain("'kpi'");
    expect(resolveArtifactPackageOrder(input, { posture: 'at-rest' })).toHaveLength(3);
  });

  it('strict refuses the artifact with INVALID_ARTIFACT_PACKAGE_ENTRY / 422 at packages[1]', () => {
    const refused = refusalOf(artifact(dashboard('kpi')));
    expect(refused?.code).toBe('INVALID_ARTIFACT_PACKAGE_ENTRY');
    expect(refused?.status).toBe(422);
    expect(refused?.message).toContain('`packages[1]`');
    expect(refused?.message).toContain("widget id 'kpi'");
  });

  it.each([
    ['an unknown key on the dashboard', { bogus: 1 }],
    ['a wrong type on the dashboard (`label` a number)', { label: 42 }],
  ])('a structural error beside the pair is still refused at rest: %s', (_label, extra) => {
    let refused: ArtifactPackageError | undefined;
    try {
      resolveArtifactPackageEntries(artifact(dashboard('kpi', extra)), { posture: 'at-rest' });
    } catch (err) {
      refused = err as ArtifactPackageError;
    }
    expect(refused?.code).toBe('INVALID_ARTIFACT_PACKAGE_ENTRY');
    expect(refused?.status).toBe(422);
    expect(refused?.message).toContain('`packages[1]`');
  });

  it('CONTROL: the same artifact with distinct widget ids loads strict, and at rest with no finding', () => {
    expect(refusalOf(artifact(dashboard('trend')))).toBeUndefined();
    const entries = resolveArtifactPackageEntries(artifact(dashboard('trend')), { posture: 'at-rest' });
    expect(entries.every((e) => !('findings' in e))).toBe(true);
  });
});

/**
 * A private object with the retired `ownership: 'business_unit'` in an artifact
 * already installed or built. The conversion leaves it for a person to decide,
 * so the entry gate meets the value: at rest every package loads, and a publish
 * refuses it.
 */
describe("a private object with the retired ownership 'business_unit': loaded at rest with a finding, refused strict", () => {
  const RULE_ID = 'object-ownership-business-unit-retired';
  const artifact = (over: Record<string, unknown> = {}) => ({
    packages: [
      { manifest: { id: 'com.example.core', name: 'Core', version: '1.0.0', type: 'app' } },
      {
        manifest: {
          id: 'com.example.stock', name: 'Stock', namespace: 'stk', version: '1.0.0', type: 'app',
          objects: [{ name: 'stk_ledger', label: 'Ledger', sharingModel: 'private', ownership: 'business_unit', fields: { name: { type: 'text', label: 'Name' } }, ...over }],
        },
      },
    ],
  });
  const atRest = (input: unknown) => resolveArtifactPackageEntries(input, { posture: 'at-rest' });

  it('at rest both packages load, the object as stored, with one finding at its ownership', () => {
    expect(AT_REST_TOLERATED_RULES).toContain(RULE_ID);
    const input = artifact();
    const entries = atRest(input);
    expect(entries.map((e) => (e.manifest as { id: string }).id)).toEqual(['com.example.core', 'com.example.stock']);
    expect(entries[1].manifest).toBe(input.packages[1].manifest);
    expect('findings' in entries[0]).toBe(false);
    expect(entries[1].findings?.map((f) => [f.ruleId, f.path.join('.')])).toEqual([[RULE_ID, 'manifest.objects.0.ownership']]);
  });

  it('strict refuses it, and at rest any other value or a structural error beside it is refused too', () => {
    expect(refusalOf(artifact())?.code).toBe('INVALID_ARTIFACT_PACKAGE_ENTRY');
    expect(refusalOf(artifact())?.message).toContain("`object.ownership: 'business_unit'` was removed");
    expect(() => atRest(artifact({ ownership: 'team' }))).toThrow(/record-ownership model/);
    expect(() => atRest(artifact({ bogus: 1 }))).toThrow(/bogus/);
  });

  it("CONTROL: the same artifact with ownership 'user' loads strict, with no finding", () => {
    expect(refusalOf(artifact({ ownership: 'user' }))).toBeUndefined();
    expect(atRest(artifact({ ownership: 'user' })).every((e) => !('findings' in e))).toBe(true);
  });
});

/**
 * One boot reads the same in-memory `packages[]` a dozen times. The parse is
 * the gate and its cost is the whole body, so an at-rest read gives each entry
 * its verdict once; a strict read judges on every call.
 */
describe('#45931 — an at-rest read parses each entry once, a strict read every time', () => {
  const entry = (id: string, extra: Record<string, unknown> = {}) => ({ manifest: { ...manifest, id, ...extra } });
  const countParses = () => vi.mocked(parseWithPosture).mockClear();
  const atRest = (artifact: unknown) => resolveArtifactPackageEntries(artifact, { posture: 'at-rest' });
  const strict = (artifact: unknown) => resolveArtifactPackageEntries(artifact, { posture: 'strict' });

  it('two at-rest reads parse each entry once and answer the same', () => {
    const artifact = {
      packages: [
        entry('com.example.late', { dependencies: { 'com.example.early': '*' } }),
        { ...entry('com.example.early'), source: 'marketplace' },
      ],
    };
    const parses = countParses();
    const first = atRest(artifact);
    expect(parses).toHaveBeenCalledTimes(2);

    const second = atRest(artifact);
    expect(parses).toHaveBeenCalledTimes(2);
    expect(second).toEqual(first);
    expect(second.map((e) => (e.manifest as { id: string }).id)).toEqual(['com.example.early', 'com.example.late']);
    expect(second[0].manifest).toBe(artifact.packages[1].manifest);
  });

  it('the same entry read through another artifact object is not parsed again', () => {
    const shared = entry('com.example.shared');
    atRest({ packages: [shared] });
    const parses = countParses();
    expect(atRest({ packages: [shared] })).toHaveLength(1);
    expect(parses).not.toHaveBeenCalled();
  });

  it('a strict read parses every time, and is never answered by an at-rest verdict', () => {
    const artifact = { packages: [entry('com.example.strict')] };
    atRest(artifact);
    const parses = countParses();
    strict(artifact);
    strict(artifact);
    expect(parses).toHaveBeenCalledTimes(2);
  });

  it('a refused entry is refused again, and loads once it is repaired in place', () => {
    const body: Record<string, unknown> = { ...manifest, objects: ['src/**/*.object.ts'] };
    const artifact = { packages: [{ manifest: body }] };
    expect(() => atRest(artifact)).toThrow(/INVALID|not a package entry/);
    expect(() => atRest(artifact)).toThrow(/INVALID|not a package entry/);
    delete body.objects;
    expect(atRest(artifact)).toHaveLength(1);
  });

  it('an entry given another body or another source since is judged again', () => {
    const changing: { manifest: unknown; source?: unknown } = entry('com.example.changing');
    const artifact = { packages: [changing] };
    atRest(artifact);
    changing.source = 'nowhere';
    expect(() => atRest(artifact)).toThrow(/not a package entry/);
    delete changing.source;
    changing.manifest = 'not a body';
    expect(() => atRest(artifact)).toThrow(/not a package entry/);
  });
});

/**
 * An approver with the retired `organization` in an artifact already installed
 * or built. No conversion removes the key, so the entry gate meets it: at rest
 * every package loads, and a publish refuses it.
 */
describe('an approver with the retired `organization`: loaded at rest with a finding, refused strict', () => {
  const RULE_ID = 'approval-approver-organization-retired';
  const artifact = (approver: Record<string, unknown>) => ({
    packages: [
      { manifest: { id: 'com.example.core', name: 'Core', version: '1.0.0', type: 'app' } },
      {
        manifest: {
          id: 'com.example.claims', name: 'Claims', version: '1.0.0', type: 'app',
          flows: [{
            name: 'claim_approval', label: 'Claim approval', type: 'autolaunched',
            nodes: [
              { id: 'start', type: 'start', label: 'Start' },
              { id: 'review', type: 'approval', label: 'Review', config: { approvers: [{ type: 'position', value: 'cfo', ...approver }] } },
              { id: 'done', type: 'end', label: 'Done' },
            ],
            edges: [
              { id: 'e1', source: 'start', target: 'review' },
              { id: 'e2', source: 'review', target: 'done', label: 'approve' },
              { id: 'e3', source: 'review', target: 'done', label: 'reject' },
            ],
          }],
        },
      },
    ],
  });
  const atRest = (input: unknown) => resolveArtifactPackageEntries(input, { posture: 'at-rest' });

  it('at rest both packages load, the flow as stored, with one finding at the approver', () => {
    expect(AT_REST_TOLERATED_RULES).toContain(RULE_ID);
    const input = artifact({ organization: '$root' });
    const entries = atRest(input);
    expect(entries[1].manifest).toBe(input.packages[1].manifest);
    expect('findings' in entries[0]).toBe(false);
    expect(entries[1].findings?.map((f) => [f.ruleId, f.path.join('.')])).toEqual([
      [RULE_ID, 'manifest.flows.0.nodes.1.config.approvers.0.organization'],
    ]);
  });

  it('strict refuses it, and at rest an unknown key beside it is refused too', () => {
    const refused = refusalOf(artifact({ organization: '$root' }));
    expect(refused?.code).toBe('INVALID_ARTIFACT_PACKAGE_ENTRY');
    expect(refused?.message).toContain('Delete `organization` from this approver');
    expect(() => atRest(artifact({ organization: '$root', bogus: 1 }))).toThrow(/bogus/);
  });

  it('CONTROL: the same artifact without the key loads strict, with no finding', () => {
    expect(refusalOf(artifact({}))).toBeUndefined();
    expect(atRest(artifact({})).every((e) => !('findings' in e))).toBe(true);
  });
});
