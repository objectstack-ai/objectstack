// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #47847 — a condition inside a page component's `properties` that the engine
 * can never evaluate is an error at the page save and in `os validate`. One tab
 * of a `page:tabs` gets the component's own findings; every other slot gets
 * `page-predicate-never-evaluates`. Before, both doors said nothing. The
 * protocol-level half is the #47847 cases of
 * `packages/metadata-protocol/src/protocol.runtime-authoring-gate.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { runAuthoringRules } from './authoring-rules.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { PAGE_PREDICATE_NEVER_EVALUATES } from './validate-page-predicate-bounds.js';

const SYNTAX = 'visibility-predicate-syntax';
const UNKNOWN = 'visibility-predicate-unknown-function';
const HAS = 'visibility-predicate-has-argument';
const TYPE = 'visibility-predicate-type-fault';

const AT = 'pages[0].regions[0].components[0]';
const pageWith = (component: Record<string, unknown>) => ({
  name: 'qa_page', label: 'P', type: 'app', regions: [{ name: 'main', components: [component] }],
});
const atDoor = (item: unknown) =>
  runRuntimeAuthoringRules({ type: 'page', item, context: { objects: [] } }).errors;
const atBuild = (item: unknown) => {
  const stack = { pages: [item] };
  return runAuthoringRules('validate', { normalized: stack, parsed: stack }).filter((f) => f.severity === 'error');
};

/** The card's four, then the other ways a source can never evaluate. */
const REFUSED: ReadonlyArray<[string, string]> = [
  ['record.a >', SYNTAX],
  ['nope(1) > 2', UNKNOWN],
  ['record.?a > 1', TYPE],
  ['1 + "x" > 2', TYPE],
  ['record.a === 1', SYNTAX],
  ["type == 'grid'", TYPE],
  ['has(status)', HAS],
];

const ACCEPTED = [
  "record.status == 'open'",
  "has(record.total) && record.total > 1",
  "'org_admin' in current_user.positions",
  "page.view == 'board'",
  // The engine still answers it.
  'today() == string',
] as const;

const tabs = (visibleWhen: unknown) => pageWith({
  type: 'page:tabs',
  properties: { items: [{ label: 'A', children: [] }, { label: 'B', visibleWhen, children: [] }] },
});

describe('#47847 — one tab of a `page:tabs`', () => {
  it.each(REFUSED)('`%s` is one %s at the save and in os validate', (source, rule) => {
    for (const spelling of [source, { dialect: 'cel', source }]) {
      const door = atDoor(tabs(spelling));
      expect(door.map((f) => [f.rule, f.severity, f.where, f.path])).toEqual([
        [rule, 'error', 'page "qa_page" · page:tabs', `${AT}.properties.items[1].visibleWhen`],
      ]);
      expect(door[0]!.message).toContain('the tab is hidden from every viewer');
      expect(atBuild(tabs(spelling))).toEqual(door);
    }
  });

  it.each(REFUSED)('`%s` reads as on the component, but for what is hidden', (source, rule) => {
    const onComponent = atDoor(pageWith({ type: 'page:header', properties: { title: 'P' }, visibleWhen: source }))
      .find((f) => f.rule === rule)!;
    const [onTab] = atDoor(tabs(source));
    expect(onTab!.message).toBe(onComponent.message.replace('the component is hidden', 'the tab is hidden'));
    expect(onTab!.hint).toBe(onComponent.hint);
  });

  it.each([
    ...ACCEPTED,
    // A tab binds the record's fields bare, and the record as `data`.
    "status == 'open'",
    "data.status == 'open'",
    // Answers on a won record, variable or not.
    "record.stage == 'won' || page.undeclared != ''",
    // The console's older spelling.
    '${record.a === 1}',
  ])('`%s` is accepted, with no advisory', (source) => {
    const stack = { pages: [tabs(source)] };
    expect(atDoor(tabs(source))).toEqual([]);
    expect(runAuthoringRules('validate', { normalized: stack, parsed: stack })).toEqual([]);
  });

  it('a tab inside another tab is judged at its own path', () => {
    const nested = pageWith({
      type: 'page:tabs',
      properties: { items: [{ label: 'A', children: tabs('record.a >').regions[0]!.components }] },
    });
    expect(atDoor(nested).map((f) => f.path))
      .toEqual([`${AT}.properties.items[0].children[0].properties.items[1].visibleWhen`]);
  });
});

const act = { name: 'go', label: 'Go' };
const onObject = (type: string) => {
  if (type === 'list-view') return { data: { provider: 'object', object: 'o' } };
  return { objectName: 'o', ...(type === 'object-kanban' ? { groupBy: 'status' } : {}) };
};
const lined = { objectName: 'o', details: [{ childObject: 'c', relationshipField: 'p' }] };
const button = (param: Record<string, unknown>) => ({
  label: 'B', action: { ...act, type: 'script', target: 'go', params: [{ name: 'p', label: 'P', type: 'select', ...param }] },
});
const SLOTS: ReadonlyArray<[string, (v: unknown) => Record<string, unknown>, string]> = [
  ['a banner\'s `visible`', (v) => ({ type: 'record:alert', properties: { title: 'x', visible: v } }), '.visible'],
  ['a button\'s `visible`', (v) => ({ type: 'action:button', properties: { ...act, visible: v } }), '.visible'],
  ['a button\'s `disabled`', (v) => ({ type: 'action:button', properties: { ...act, disabled: v } }), '.disabled'],
  ['a menu member\'s `visible`', (v) => ({ type: 'action:menu', properties: { actions: [{ ...act, visible: v }] } }), '.actions[0].visible'],
  ['a form section\'s `visibleWhen`', (v) => ({ type: 'object-form', properties: { objectName: 'o', sections: [{ label: 'S', visibleWhen: v, fields: ['name'] }] } }), '.sections[0].visibleWhen'],
  ['an inline field\'s `requiredWhen`', (v) => ({ type: 'object-form', properties: { objectName: 'o', customFields: [{ name: 'n', type: 'text', requiredWhen: v }] } }), '.customFields[0].requiredWhen'],
  ['an inline option\'s `visibleWhen`', (v) => ({ type: 'object-form', properties: { objectName: 'o', customFields: [{ name: 'n', type: 'select', options: [{ label: 'a', value: 'a', visibleWhen: v }] }] } }), '.customFields[0].options[0].visibleWhen'],
  ['a grid column of an inline field', (v) => ({ type: 'object-form', properties: { objectName: 'o', customFields: [{ name: 'n', type: 'grid', columns: [{ name: 'c', label: 'C', visibleWhen: v }] }] } }), '.customFields[0].columns[0].visibleWhen'],
  ['a header section of a form with lines', (v) => ({ type: 'object-master-detail-form', properties: { ...lined, sections: [{ label: 'S', visibleWhen: v, fields: ['name'] }] } }), '.sections[0].visibleWhen'],
  ['a header field of a form with lines', (v) => ({ type: 'object-master-detail-form', properties: { ...lined, sections: [{ label: 'S', fields: [{ name: 'name', type: 'text', readonlyWhen: v }] }] } }), '.sections[0].fields[0].readonlyWhen'],
  ['a button parameter\'s `visible`', (v) => ({ type: 'element:button', properties: button({ visible: v }) }), '.action.params[0].visible'],
  ['a button parameter\'s option', (v) => ({ type: 'element:button', properties: button({ options: [{ label: 'a', value: 'a', visibleWhen: v }] }) }), '.action.params[0].options[0].visibleWhen'],
  ...['object-grid', 'list-view', 'object-kanban'].map((type): typeof SLOTS[number] =>
    [`a formatting rule of \`${type}\``, (v) => ({ type, properties: { ...onObject(type), conditionalFormatting: [{ condition: v, style: { color: 'red' } }] } }), '.conditionalFormatting[0].condition']),
  ...['object-grid', 'list-view'].map((type): typeof SLOTS[number] =>
    [`a bulk action of \`${type}\``, (v) => ({ type, properties: { ...onObject(type), bulkActionDefs: [{ name: 'close', label: 'Close', operation: 'update', patch: { status: 'x' }, visible: v }] } }), '.bulkActionDefs[0].visible']),
];

describe('#47847 — the other conditions inside a component\'s `properties`', () => {
  it.each(SLOTS.flatMap(([slot, body, rel]) => REFUSED.map(([source]) => [source, slot, body, rel] as const)))(
    '`%s` on %s is one finding at the save and in os validate',
    (source, _slot, body, rel) => {
      const item = pageWith(body(source));
      const door = atDoor(item);
      expect(door.map((f) => [f.rule, f.path])).toEqual([[PAGE_PREDICATE_NEVER_EVALUATES, `${AT}.properties${rel}`]]);
      for (const line of [door[0]!.message, door[0]!.hint!]) expect(line.length, line).toBeLessThanOrEqual(200);
      expect(atBuild(item)).toEqual(door);
    },
  );

  it.each(SLOTS.flatMap(([slot, body]) => [...ACCEPTED, '${record.a === 1}'].map((source) => [source, slot, body] as const)))(
    '`%s` on %s is accepted',
    (source, _slot, body) => {
      expect(atDoor(pageWith(body(source)))).toEqual([]);
    },
  );

  it('a line grid column keeps the one finding it had', () => {
    const grid = pageWith({
      type: 'object-master-detail-form',
      properties: { objectName: 'o', details: [{ childObject: 'c', relationshipField: 'p', columns: [{ name: 'a', label: 'A', visibleWhen: 'parent.a >' }] }] },
    });
    expect(atDoor(grid).filter((f) => f.path.endsWith('.visibleWhen')).map((f) => f.rule))
      .toEqual(['page-grid-column-condition-invalid']);
  });
});
