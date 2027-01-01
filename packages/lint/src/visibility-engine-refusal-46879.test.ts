// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #46879 — a display condition that parses, and that the engine refuses on every
 * evaluation, is an error at the save door and in `os validate`: an app
 * navigation entry's `visible`, and a page component's, a form section's and a
 * form field's `visibleWhen`. Before, both doors said nothing. The
 * protocol-level half is the #46879 cases of
 * `packages/metadata-protocol/src/protocol.runtime-authoring-gate.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { celEngine } from '@objectstack/formula';
import { runAuthoringRules } from './authoring-rules.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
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
});

describe('#46879 — so is a `visibleWhen` on a page component, a form section or a form field', () => {
  const page = (visibleWhen: unknown) => ({
    name: 'qa_page', label: 'P', type: 'app',
    regions: [{ name: 'main', components: [{ type: 'page:header', properties: { title: 'P' }, visibleWhen }] }],
  });
  const form = (section: Record<string, unknown>, data: unknown = { provider: 'object', object: 'qa_note' }) =>
    ({ name: 'qa_note.edit', label: 'F', object: 'qa_note', type: 'simple', data, sections: [{ label: 'S', ...section }] });
  type Site = [string, 'page' | 'form', (visibleWhen: unknown) => Record<string, unknown>, string, string];
  const HIDDEN = 'the component is hidden from every viewer';
  const SHOWN = 'the element always renders';
  const BODIES: readonly Site[] = [
    ['a page component', 'page', page, 'pages[0].regions[0].components[0]', HIDDEN],
    ['a form section', 'form', (visibleWhen) => form({ visibleWhen, fields: ['name'] }), 'forms[0].sections[0]', SHOWN],
    ['a form field', 'form', (visibleWhen) => form({ fields: [{ field: 'name', visibleWhen }] }), 'forms[0].sections[0].fields[0]', SHOWN],
  ];
  const visibility = <T extends { rule: string }>(fs: readonly T[]) => fs.filter((f) => f.rule.startsWith('visibility-'));
  const door = (type: 'page' | 'form', item: unknown) =>
    visibility(runRuntimeAuthoringRules({ type, item, context: { objects: [] } }).errors);
  const build = (type: 'page' | 'form', item: unknown) => {
    const stack = { [`${type}s`]: [item] };
    return visibility(runAuthoringRules('validate', { normalized: stack, parsed: stack }));
  };

  const FAULTS = ['1 + "x" > 2', 'record.?rating > 1', 'record.?rating > 1 || true', "type == 'grid'", 'upper(1, 2) == "A"', 'today() == "2026-01-01"'];
  it.each(BODIES.flatMap(([site, type, body, path, says]) => FAULTS.map((source) => [source, site, type, body, path, says] as const)))(
    '%s on %s is one type fault at the save and in os validate',
    (source, _site, type, body, path, says) => {
      const found = door(type, body(source));
      expect(found.map((f) => [f.rule, f.severity, f.path])).toEqual([[TYPE, 'error', path]]);
      expect(found[0]!.message).toContain(says);
      expect(build(type, body(source))).toEqual(found);
      for (const line of [found[0]!.message, found[0]!.hint!]) expect(line.length, line).toBeLessThanOrEqual(200);
    },
  );

  const FINE = [
    "record.status == 'open'", 'record.amount > 1000.5', 'record.count + 1 > 2.5', 'record.due < today()',
    'type(record.x) == string', 'record.status in ["a", "b"]', 'record.?rating.orValue(0) > 1', 'record.a + "x" == "ax"',
    "'org_admin' in current_user.positions",
    // `compile` refuses it, `evaluate` answers it with a constant.
    'today() == string',
  ];
  it.each(BODIES.flatMap(([site, type, body]) => FINE.map((source) => [source, site, type, body] as const)))(
    '%s on %s is accepted at both doors',
    (source, _site, type, body) => {
      expect(door(type, body(source))).toEqual([]);
      expect(build(type, body(source))).toEqual([]);
    },
  );

  // What the console draws on a fault, measured in a browser: the page component
  // is hidden, the form section and field are shown. Every verdict says so.
  const VERDICTS = ['1 === 1', '1 + "x" > 2', 'nope(1) > 2', 'has(status)', "status == 'a'", "foo.x == 'a'", "data.x == 'a'"];
  it.each(BODIES.flatMap(([site, type, body, , says]) => VERDICTS.map((source) => [source, site, type, body, says] as const)))(
    'every finding for %s on %s says what the console does there',
    (source, _site, type, body, says) => {
      const { errors, advisories } = runRuntimeAuthoringRules({ type, item: body(source), context: { objects: [] } });
      const messages = visibility([...errors, ...advisories]).map((f) => f.message);
      expect(messages.length).toBeGreaterThan(0);
      for (const message of messages) {
        expect(message).toContain(says);
        expect(message).not.toContain(says === HIDDEN ? SHOWN : HIDDEN);
      }
    },
  );

  // The console reads a metadata-editing form with a small reader of its own
  // (`metadata-admin/predicate.ts`), not with the engine, and that reader answers a
  // list of mixed types. So this rule does not judge that form.
  it.each(["data.type in ['text', 1]", 'data.n in [1, 1.5]', 'data.?max > 1', '1 + "x" > 2'])(
    '%s on a metadata-editing form is accepted at both doors, as before',
    (source) => {
      const onSchema = (visibleWhen: unknown) =>
        form({ visibleWhen, fields: [{ field: 'name', visibleWhen }] }, { provider: 'schema', schemaId: 'field' });
      expect(door('form', onSchema(source))).toEqual([]);
      expect(build('form', onSchema(source))).toEqual([]);
    },
  );

  it('a list of mixed types is refused on a form bound to an object, where the engine reads it', () => {
    expect(door('form', form({ fields: [{ field: 'name', visibleWhen: "record.type in ['text', 1]" }] })).map((f) => f.rule)).toEqual([TYPE]);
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
