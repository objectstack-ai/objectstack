// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #48174 — a display condition that hands a library function an optional value
 * with no default is an error at the save door and in `os validate`, on a page
 * component's, a page tab's, a form section's and a form field's `visibleWhen`,
 * on an app navigation entry's `visible` and on the other conditions inside a
 * page component's `properties`. Before, both doors said nothing there, while an
 * action's `visible` refused it.
 */
import { describe, expect, it } from 'vitest';
import { celEngine } from '@objectstack/formula';
import { runAuthoringRules } from './authoring-rules.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { engineRefusal } from './visibility-engine-refusal.js';

const TYPE = 'visibility-predicate-type-fault';
const form = (section: Record<string, unknown>) => ({
  name: 'qa_note.edit', label: 'F', object: 'qa_note', type: 'simple',
  data: { provider: 'object', object: 'qa_note' }, sections: [{ label: 'S', ...section }],
});
type Site = readonly [string, 'page' | 'form' | 'app', (source: string) => Record<string, unknown>, string, string];
const SITES: readonly Site[] = [
  ['a page component', 'page', (visibleWhen) => ({
    name: 'qa_page', label: 'P', type: 'app',
    regions: [{ name: 'main', components: [{ type: 'page:header', properties: { title: 'P' }, visibleWhen }] }],
  }), 'pages[0].regions[0].components[0]', 'the component is hidden from every viewer'],
  ['one tab of a page', 'page', (visibleWhen) => ({
    name: 'qa_page', label: 'P', type: 'app',
    regions: [{ name: 'main', components: [{ type: 'page:tabs', properties: { items: [{ label: 'A', visibleWhen, children: [] }] } }] }],
  }), 'pages[0].regions[0].components[0].properties.items[0].visibleWhen', 'the tab is hidden from every viewer'],
  ['a form section', 'form', (visibleWhen) => form({ visibleWhen, fields: ['name'] }),
    'forms[0].sections[0]', 'the element always renders'],
  ['a form field', 'form', (visibleWhen) => form({ fields: [{ field: 'name', visibleWhen }] }),
    'forms[0].sections[0].fields[0]', 'the element always renders'],
  ['a navigation entry', 'app', (visible) => ({
    name: 'qa_app', label: 'A', navigation: [{ id: 'nav_x', type: 'object', label: 'X', objectName: 'qa_note', visible }],
  }), 'apps[0].navigation[0].visible', 'the entry is hidden from every viewer'],
];

const visibility = <T extends { rule: string }>(found: readonly T[]) => found.filter((f) => f.rule.startsWith('visibility-'));
const atDoor = (type: Site[1], item: unknown) =>
  visibility(runRuntimeAuthoringRules({ type, item, context: { objects: [] } }).errors);
const atBuild = (type: Site[1], item: unknown) => {
  const stack = { [`${type}s`]: [item] };
  return visibility(runAuthoringRules('validate', { normalized: stack, parsed: stack }));
};
const onEverySite = <T>(rows: readonly T[]) => SITES.flatMap((site) => rows.map((row) => [row, site[0], site] as const));

/** Each refused source, and what its remedy must name. */
const REFUSED = {
  'isBlank(record.?a)': '`record.?a.orValue(null)`',
  'coalesce(record.?a, 0) > 1': '`record.?a.orValue(null)`',
  'upper(record.?a) == "X"': '`has(record.a) && record.a != null && (…)`, or give it a default, `coalesce(record.?a.orValue(null), <default>)`',
  'has(record.a) || isBlank(record.?a)': '`record.?a.orValue(null)`',
  'isBlank(optional.of(1))': '.orValue(null)',
  'isBlank(optional.of("{x}"))': '.orValue(null)',
  'cel.bind(x, record.?a, isBlank(x))': '.orValue(null)',
} as const;

const ACCEPTED = [
  'isBlank(record.?a.orValue(null))',
  'isBlank(record.a)',
  'has(record.a) && record.a != null && upper(record.a) == "X"',
  'record.?a.hasValue()',
  // `compile` refuses it, `evaluate` answers it with a constant.
  'today() == string',
  'has(record.a) && today() != int',
  // Faults for some records or viewers only.
  'record.a > 1',
  'current_user.positions > 1',
];

describe('#48174 — an optional value handed to a function with no default', () => {
  it.each(onEverySite(Object.entries(REFUSED)))('%s on %s is one error at the save and in os validate', ([source, remedy], _name, site) => {
    const [, type, body, path, outcome] = site;
    const found = atDoor(type, body(source));
    expect(found.map((f) => [f.rule, f.severity, f.path])).toEqual([[TYPE, 'error', path]]);
    expect(atBuild(type, body(source))).toEqual(found);
    const { message, hint } = found[0]!;
    expect(message).toContain(outcome);
    // `has(record.a) || isBlank(record.?a)` does evaluate where `a` is there.
    expect(message).not.toContain('never evaluates');
    expect(hint).toContain(remedy);
    for (const line of [message, hint!]) expect(line.length, line).toBeLessThanOrEqual(200);
  });

  it.each(onEverySite(ACCEPTED))('%s on %s is accepted at both doors', (source, _name, [, type, body]) => {
    expect(atDoor(type, body(source))).toEqual([]);
    expect(atBuild(type, body(source))).toEqual([]);
  });

  // The other conditions inside a page component's `properties` have a rule of their own (#47847).
  const banner = (visible: string) => ({
    name: 'qa_page', label: 'P', type: 'app',
    regions: [{ name: 'main', components: [{ type: 'record:alert', properties: { title: 'x', visible } }] }],
  });
  it.each(Object.entries(REFUSED))('%s on a banner is refused, and not as a condition that never evaluates', (source, remedy) => {
    const found = runRuntimeAuthoringRules({ type: 'page', item: banner(source), context: { objects: [] } }).errors;
    expect(found.map((f) => [f.rule, f.path]))
      .toEqual([['page-predicate-never-evaluates', 'pages[0].regions[0].components[0].properties.visible']]);
    const { message, hint } = found[0]!;
    expect(message).toContain('hands a function an optional value');
    expect(message).not.toContain('never');
    expect(hint).toContain(remedy);
    for (const line of [message, hint!]) expect(line.length, line).toBeLessThanOrEqual(200);
  });

  it.each(ACCEPTED)('%s on a banner is accepted', (source) => {
    expect(runRuntimeAuthoringRules({ type: 'page', item: banner(source), context: { objects: [] } }).errors).toEqual([]);
  });

  it('a fault the engine has on every evaluation still says so', () => {
    const [, type, body] = SITES[0]!;
    expect(atDoor(type, body('size(record.?a) > 0'))[0]!.message).toContain('never evaluates');
  });

  // The remedy names a text an author searches for after the upgrade (the
  // acceptance criteria of `optional-value-as-function-argument-refused`).
  it.each(Object.keys(REFUSED))('the remedy for %s carries a text the migration entry names', (source) => {
    const refusal = engineRefusal(source);
    expect(refusal?.kind === 'type' ? refusal.call?.remedy : '').toMatch(/is an optional read|an optional value needs a default/);
  });
});

describe('#48174 — `call` marks what `evaluate` does not refuse in the words of `compile`', () => {
  const OPERANDS = ['today()', 'string', 'int', '[today()]', 'optional.of(today())', 'optional.of(string)', 'optional.none()', 'record.?a', '[record.?a]', 'null', '1', '"x"'];
  const SOURCES = OPERANDS.flatMap((a) => OPERANDS.flatMap((b) => [`${a} == ${b}`, `${a} != ${b}`, `true ? ${a} : ${b}`]))
    .flatMap((source) => [source, `isBlank(${source})`, `joinNonEmpty([${source}], " ") == "x"`]);

  it('every such refusal is a call handed an optional, and the time compared with a type name stays silent', () => {
    const silent: string[] = [];
    let calls = 0;
    for (const source of SOURCES) {
      const compiled = celEngine.compile(source);
      if (compiled.ok || compiled.error.kind !== 'type') continue;
      const refusal = engineRefusal(source);
      if (refusal === null) silent.push(source);
      else if (refusal.kind === 'type' && refusal.call) {
        calls += 1;
        expect(refusal.call.name, source).toMatch(/^(isBlank|joinNonEmpty)\((list<)?optional</);
      }
    }
    expect(calls).toBeGreaterThan(10);
    expect(silent.length).toBeGreaterThan(0);
    for (const source of silent) expect(source).toMatch(/(?:today\(\) [!=]= (?:string|int)|(?:string|int) [!=]= today\(\))/);
  });
});
