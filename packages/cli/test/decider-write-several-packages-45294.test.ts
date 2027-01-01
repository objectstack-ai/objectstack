// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45294] `flow-decider-write-ungranted` in an app of several packages: a step
 * is reported once, and whose rights it has is judged by the app's first
 * default set, through the two runs `os build` and `os validate` make (the
 * whole stack, then each package) and through `os lint`.
 *
 * Judged by the flow's own package alone as well, the step was reported for a
 * right the app gives: that package holds a default set of its own, and neither
 * the app's first one nor the approver's position.
 */

import { describe, expect, it } from 'vitest';
import { ObjectStackDefinitionSchema, composeStacks, defineStack, normalizeStackInput } from '@objectstack/spec';
import { runAuthoringRules } from '@objectstack/lint';
import { authoringRuleUnionStack } from '../src/utils/stack-collections.js';
import { runPerPackageAuthoringRules } from '../src/utils/artifact-packages.js';
import { lintConfig } from '../src/commands/lint.js';

const RULE = 'flow-decider-write-ungranted';
type Stack = Record<string, unknown>;

const grant = (name: string, objects: Record<string, unknown>, isDefault = false) =>
  ({ name, label: name, objects, ...(isDefault ? { isDefault } : {}) });
const READ = { allowRead: true };
const MEMBER = { allowRead: true, allowCreate: true };

/** The package that ships the people and the app's first default set. Its sets name the other package's object. */
const coreStack = (member: Record<string, unknown>) => defineStack({
  manifest: { id: 'com.example.core45294', namespace: 'co', name: 'core45294', version: '1.0.0', type: 'app' },
  permissions: [grant('co_member', { co_request: member }, true), grant('co_finance_set', { co_request: READ })],
  positions: [{ name: 'co_finance', label: 'Finance', permissionSets: ['co_finance_set'] }],
} as never, { strict: false }) as Stack;

/** The package that ships the record and the flow, with a default set of its own. */
const flowStack = () => defineStack({
  manifest: {
    id: 'com.example.flows45294', namespace: 'co', name: 'flows45294', version: '1.0.0', type: 'module',
    dependencies: { 'com.example.core45294': '^1.0.0' },
  },
  objects: [{
    name: 'co_request', label: 'Request', sharingModel: 'private',
    fields: { name: { type: 'text', label: 'Name' }, status: { type: 'text', label: 'Status' } },
  }],
  permissions: [grant('co_flow_member', { co_request: MEMBER }, true)],
  flows: [{
    name: 'co_request_approval', label: 'Request approval', type: 'autolaunched',
    nodes: [
      { id: 'start', type: 'start', label: 'Start', config: { objectName: 'co_request', triggerType: 'record-after-create' } },
      { id: 'ask', type: 'approval', label: 'Finance approval', config: { approvers: [{ type: 'position', value: 'co_finance' }] } },
      { id: 'done', type: 'update_record', label: 'Set approved', config: { objectName: 'co_request', filter: { id: '{record.id}' }, fields: { status: 'approved' } } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'ask' }, { id: 'e2', source: 'ask', target: 'done', label: 'approve' },
      { id: 'e3', source: 'ask', target: 'end', label: 'reject' }, { id: 'e4', source: 'done', target: 'end' },
    ],
  }],
} as never, { strict: false }) as Stack;

const compose = (...stacks: Stack[]): Stack => composeStacks(stacks as never, { manifest: 'preserve' }) as unknown as Stack;

/** What the whole-stack run and the per-package runs say of the rule. */
function verdicts(config: Stack): { whole: string[]; perPackage: string[] } {
  const parsed = ObjectStackDefinitionSchema.parse(normalizeStackInput(config)) as Stack;
  const union = authoringRuleUnionStack(parsed);
  const unionFindings = runAuthoringRules('build', { normalized: union, parsed: union });
  const perPackage = runPerPackageAuthoringRules({ command: 'build', parsed, unionFindings });
  const said = (findings: ReadonlyArray<{ rule: string; message: string }>) => findings.filter((f) => f.rule === RULE).map((f) => f.message);
  return { whole: said(unionFindings), perPackage: said(perPackage.findings) };
}
const lint = (config: Stack) => lintConfig(normalizeStackInput(config)).filter((issue) => issue.rule === RULE);

describe('flow-decider-write-ungranted in an app of several packages (#45294)', () => {
  it('names the approver once, by the app\'s first default set and the position\'s sets', () => {
    const config = compose(coreStack(MEMBER), flowStack());
    const { whole, perPackage } = verdicts(config);
    expect(whole).toHaveLength(1);
    expect(whole[0]).toContain('position "co_finance"');
    expect(perPackage).toEqual([]);
    expect(lint(config)).toHaveLength(1);
  });

  it('is silent when the app\'s first default set lets everybody edit', () => {
    const config = compose(coreStack({ ...MEMBER, allowEdit: true }), flowStack());
    expect(verdicts(config)).toEqual({ whole: [], perPackage: [] });
    expect(lint(config)).toEqual([]);
  });
});

describe('flow-decider-write-ungranted where two packages hold a set of one name (#45788)', () => {
  const EDIT = { ...MEMBER, allowEdit: true };
  const FINANCE = 'com.example.finance45788';
  const body = (id: string, over: Record<string, unknown>, dependencies: string[] = []) => defineStack({
    manifest: {
      id, namespace: 'co', name: id.split('.').pop()!, version: '1.0.0', type: 'module',
      dependencies: Object.fromEntries(dependencies.map((dependency) => [dependency, '^1.0.0'])),
    },
    ...over,
  } as never, { strict: false }) as Stack;
  /** The package of the position, its own finance set when it holds one, and everybody's set. */
  const app = (own: Record<string, unknown> | null, dependencies: string[] = []) => body('com.example.core45294', {
    permissions: [grant('co_member', { co_request: MEMBER }, true), ...(own ? [grant('co_finance_set', { co_request: own })] : [])],
    positions: [{ name: 'co_finance', label: 'Finance', permissionSets: ['co_finance_set'] }],
  }, dependencies);
  const holder = (id: string, finance: Record<string, unknown>) => body(id, { permissions: [grant('co_finance_set', { co_request: finance })] });
  const WARNED = [expect.stringContaining('position "co_finance"')];

  it.each([
    ['the position\'s own set may edit', EDIT, READ, []],
    ['only the other package\'s set may edit', READ, EDIT, WARNED],
  ])('%s, whichever package comes first', (_which, own, other, expected) => {
    for (const stacks of [[app(own), holder('com.example.other45788', other)], [holder('com.example.other45788', other), app(own)]]) {
      const config = compose(...stacks, flowStack());
      expect(verdicts(config)).toEqual({ whole: expected, perPackage: [] });
      expect(lint(config).map((issue) => issue.message)).toEqual(expected);
    }
  });

  it.each([
    ['may edit', EDIT, READ, []],
    ['may not edit', READ, EDIT, WARNED],
  ])('reads the set of the one package the position\'s package depends on, which %s', (_which, needed, other, expected) => {
    const config = compose(holder(FINANCE, needed), app(null, [FINANCE]), holder('com.example.other45788', other), flowStack());
    expect(verdicts(config).whole).toEqual(expected);
  });

  it('is silent where a run refuses the name: two holders, neither one the position\'s package depends on', () => {
    const config = compose(holder(FINANCE, READ), app(null), holder('com.example.other45788', READ), flowStack());
    expect(verdicts(config).whole).toEqual([]);
    // CONTROL: with one holder the same position is judged.
    expect(verdicts(compose(holder(FINANCE, READ), app(null), flowStack())).whole).toEqual(WARNED);
  });
});
