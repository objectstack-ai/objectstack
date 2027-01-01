// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #46879 — an app navigation entry's `visible` that parses, and that the engine
 * refuses on every evaluation, is an error at the app save door and in
 * `os validate`. Before, both said nothing and the console hid the entry from
 * every viewer. The protocol-level half is the #46879 case of
 * `packages/metadata-protocol/src/protocol.runtime-authoring-gate.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { celEngine } from '@objectstack/formula';
import { runAuthoringRules } from './authoring-rules.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { validateVisibilityPredicates } from './validate-visibility-predicates.js';
import { engineRefusal } from './visibility-engine-refusal.js';

const TYPE = 'visibility-predicate-type-fault';
const UNKNOWN = 'visibility-predicate-unknown-function';
const HAS = 'visibility-predicate-has-argument';

const entry = (visible: unknown) => ({ id: 'nav_x', type: 'object', label: 'X', objectName: 'qa_note', visible });
const SITES: ReadonlyArray<[string, (visible: unknown) => Record<string, unknown>, string]> = [
  ['top-level', (v) => ({ navigation: [entry(v)] }), 'apps[0].navigation[0].visible'],
  ['in a group', (v) => ({ navigation: [{ id: 'g', type: 'group', label: 'G', children: [entry(v)] }] }), 'apps[0].navigation[0].children[0].visible'],
  ['in an area', (v) => ({ areas: [{ id: 'a', label: 'A', navigation: [entry(v)] }] }), 'apps[0].areas[0].navigation[0].visible'],
];
const app = (body: Record<string, unknown>) => ({ name: 'qa_app', label: 'QA App', ...body });
const atDoor = (item: unknown) =>
  runRuntimeAuthoringRules({ type: 'app', item, context: { objects: [] } }).errors.filter((f) => f.rule.startsWith('visibility-'));
const atBuild = (item: unknown) => {
  const stack = { apps: [item] };
  return runAuthoringRules('validate', { normalized: stack, parsed: stack }).filter((f) => f.rule.startsWith('visibility-'));
};

const REFUSED: ReadonlyArray<[string, string]> = [
  ['record.?a > 1', TYPE],
  ['data.?total > 1', TYPE],
  ['1 + "x" > 2', TYPE],
  ['data.?total > 1 || true', TYPE],
  ["current_user.id in ['a', 1]", TYPE],
  ["type == 'grid'", TYPE],
  ["size('a', 2) > 1", TYPE],
  ['nope(1) > 2', UNKNOWN],
  ["current_user.canApprove('a', 'b')", UNKNOWN],
  ['has(status)', HAS],
];

/** Evaluates for some viewer or some data, so neither door may refuse it. */
const ACCEPTED = [
  "'org_owner' in current_user.positions",
  "current_user.can('crm_opportunity', 'read')",
  'features.cloudManaged != true',
  'data.total > 1',
  'has(data.total) && data.total > 1',
  'data.?total.orValue(0) > 1',
  // Faults on every real viewer, but only because of what a viewer holds.
  'current_user.positions > 1',
  // An unbound root is another question.
  'nowhere.x == 1',
  // `compile` refuses it, `evaluate` answers it.
  'today() == string',
] as const;

describe('#46879 — a nav `visible` the engine can never evaluate is refused', () => {
  it.each(SITES.flatMap(([site, body, path]) => REFUSED.map(([visible, rule]) => [visible, site, rule, body, path] as const)))(
    '%s, %s, is one %s at the save and in os validate',
    (visible, _site, rule, body, path) => {
      const item = app(body(visible));
      const door = atDoor(item);
      expect(door.map((f) => [f.rule, f.severity, f.path, f.where]))
        .toEqual([[rule, 'error', path, 'app "qa_app" · nav "nav_x"']]);
      expect(door[0]!.message).toContain('hidden from every viewer');
      expect(atBuild(item)).toEqual(door);
      for (const line of [door[0]!.message, door[0]!.hint!]) expect(line.length, line).toBeLessThanOrEqual(200);
    },
  );

  it('the `{ dialect: \'cel\' }` envelope is refused too; another dialect is not judged', () => {
    const nav = (dialect: string) => app({ navigation: [entry({ dialect, source: '1 + "x" > 2' })] });
    expect(atDoor(nav('cel')).map((f) => f.rule)).toEqual([TYPE]);
    expect(atDoor(nav('template'))).toEqual([]);
  });

  it.each(ACCEPTED)('%s is accepted at both doors', (visible) => {
    const item = app({ navigation: [entry(visible)] });
    expect(atDoor(item)).toEqual([]);
    expect(atBuild(item)).toEqual([]);
  });

  it('a page component and a form field with the same condition get no type finding', () => {
    const visibleWhen = '1 + "x" > 2';
    expect(validateVisibilityPredicates({
      pages: [{ name: 'p', regions: [{ name: 'main', components: [{ type: 'element:text', visibleWhen }] }] }],
      forms: [{ name: 'f', object: 'o', type: 'simple', sections: [{ fields: [{ field: 'x', visibleWhen }] }] }],
    })).toEqual([]);
  });
});

describe('#46879 — what is refused faults whatever is bound', () => {
  const OPERANDS = ['1', '1.5', '"x"', 'true', 'null', '["a"]', 'data.total', 'data.?total', 'current_user.positions', 'today()', 'string'];
  const OPERATORS = ['>', '==', '!=', '+', '%', 'in', '&&'];
  const VALUES: readonly unknown[] = [1, 1.5, 'x', '2026-01-01', true, null, undefined, ['a'], { a: 1 }];

  it('no refused source evaluates for any value tried', () => {
    const sources = OPERANDS.flatMap((a) => OPERATORS.flatMap((op) => OPERANDS.map((b) => `${a} ${op} ${b}`)));
    const refused = sources.filter((source) => engineRefusal(source) !== null);
    expect(refused.length).toBeGreaterThan(300);
    const evaluates = refused.filter((source) => VALUES.some((total) =>
      celEngine.evaluate({ dialect: 'cel', source }, { user: { id: 'u', positions: ['a'] } as never, extra: { data: { total } } }).ok));
    expect(evaluates).toEqual([]);
  });
});
