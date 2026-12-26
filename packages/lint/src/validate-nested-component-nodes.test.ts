// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #45095: a page component inside another one is judged for the same node keys
 * as one directly in a region, as a warning at every authoring door.
 */

import { describe, expect, it } from 'vitest';
import { ComponentPropsMap, PageComponentSchema, pageComponentSlotPositions } from '@objectstack/spec/ui';
import { runAuthoringRules } from './authoring-rules.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { COMPONENT_NODE_INVALID, validateNestedComponentNodes } from './validate-nested-component-nodes.js';

type Node = Record<string, unknown>;

const text = (extra: Node = {}): Node => ({ type: 'element:text', id: 't1', properties: { content: 'Hi' }, ...extra });
const pageOf = (...components: Node[]): Node => ({
  name: 'sales_home',
  label: 'Sales',
  type: 'app',
  regions: [{ name: 'main', components }],
});
const card = (...children: unknown[]): Node => ({ type: 'page:card', id: 'k1', properties: { title: 'Card', children } });
const judge = (...components: Node[]) => validateNestedComponentNodes({ pages: [pageOf(...components)] });
const CHILD = 'pages[0].regions[0].components[0].properties.children[0]';

/** What the parse refuses on the same node standing directly in a region. */
const refusedInRegion = (node: Node): boolean => !PageComponentSchema.safeParse(node).success;

describe('a nested component is judged for its own keys', () => {
  it('a misspelled key: at its path, with the rename', () => {
    const [f, ...rest] = judge(card(text({ clasName: 'mt-2' })));
    expect(rest).toEqual([]);
    expect(f).toMatchObject({
      severity: 'warning',
      rule: COMPONENT_NODE_INVALID,
      path: `${CHILD}.clasName`,
      hint: 'Rename `clasName` → `className`.',
    });
    expect(f!.where).toContain('page "sales_home"');
    expect(f!.where).toContain('element:text');
    expect(f!.message).toContain('Did you mean `clasName` → `className`?');
    // The parse's closing sentences are about a refusal, which this is not.
    expect(f!.message).not.toMatch(/Keys retired before|parse error/);
  });

  it.each([
    ['responsive', { hiddenOn: ['xs'] }, 'responsiveStyles'],
    ['events', { onClick: 'open()' }, 'drillDown'],
    ['visibility', 'record.a == 1', 'visibleWhen'],
  ])('the retired `%s`: with its own prescription', (key, value, instead) => {
    const found = judge(card(text({ [key]: value })));
    expect(found.map((f) => f.path)).toEqual([`${CHILD}.${key}`]);
    expect(found[0]!.message).toContain(`\`page.components[].${key}\` was removed`);
    expect(found[0]!.message).toContain(instead);
  });

  it('one finding per key when a node carries several', () => {
    expect(judge(card(text({ clasName: 'a', responsive: {}, disabled: true }))).map((f) => f.path).sort()).toEqual([
      `${CHILD}.clasName`,
      `${CHILD}.disabled`,
      `${CHILD}.responsive`,
    ]);
  });

  it.each([
    [{ style: { padding: 8 } }, 'style.padding'],
    [{ responsiveStyles: { xs: { padding: '1px' } } }, 'responsiveStyles'],
    [{ dataSource: { objct: 'task' } }, 'dataSource'],
    [{ visibleWhen: '' }, 'visibleWhen'],
  ])('a value its key does not take: %j', (extra, at) => {
    const found = judge(card(text(extra)));
    expect(found.map((f) => [f.severity, f.path])).toEqual([['warning', `${CHILD}.${at}`]]);
    expect(found[0]!.message.startsWith(`${at}: `)).toBe(true);
  });

  it('a key the shape answers with a prescription is not told to go away', () => {
    const [f] = judge(card(text({ visible: false })));
    expect(f!.message).toContain('the canonical key is `visibleWhen`');
    expect(f!.hint).toBe('Write what the verdict above names in place of `visible`.');
  });

  it('the hint sends a prop to `properties`, and the input of a widget of the project too', () => {
    expect(judge(card(text({ content: 'Hi' })))[0]!.hint).toMatch(/^Move `content` into `properties`/);
    const own = judge(card({ type: 'acme:timeline', entries: [] }))[0]!;
    expect(own.hint).toMatch(/if your own component reads it, write it inside `properties`/);
    expect(judge(card({ type: 'acme:timeline', properties: { entries: [] } }))).toEqual([]);
  });

  it('never sends a RETIRED prop to `properties`, where its own tombstone refuses it', () => {
    const rows = Object.entries(ComponentPropsMap) as Array<[string, { shape?: Record<string, { safeParse(v: unknown): { error?: { issues: Array<{ expected?: unknown }> } } }> }]>;
    const retired = rows.flatMap(([type, row]) => Object.entries(row.shape ?? {})
      .filter(([, prop]) => prop.safeParse('').error?.issues[0]?.expected === 'never')
      .map(([key]) => [type, key] as const));
    expect(retired).toContainEqual(['element:number', 'object']);
    for (const [type, key] of retired) {
      const found = judge(card({ type, [key]: 'x' })).find((f) => f.path === `${CHILD}.${key}`);
      // A live node key (`aria`) is judged as itself.
      if (found === undefined || !found.message.startsWith('Unrecognized')) continue;
      expect(found.hint, `${type}.${key}`).toMatch(/^Do not move `[^`]+` into `properties`, where it is refused: \S/);
      expect(found.hint, `${type}.${key}`).not.toContain('os migrate meta');
      expect(found.userTextParams.problem, `${type}.${key}`).toBe('key');
    }
    const [number] = judge(card({ type: 'element:number', object: 'crm_account' }));
    expect(number!.hint).toContain('Use `dataSource.object` on the component node');
    expect(number!.userTextParams.suggestion).toBe('dataSource.object');
    // A successor that is itself a prop: the hint and the sentence say where it goes.
    for (const [key, instead] of [['resizableColumns', 'resizable'], ['defaultSort', 'sort']]) {
      const [grid] = judge(card({ type: 'object-grid', [key!]: 'x' }));
      expect(grid!.hint).toContain(` Write \`${instead}\` inside \`properties\`, not beside it.`);
      expect(grid!.userTextParams.suggestion).toBe(`properties.${instead}`);
    }
  });

  it('offers no key that a prescription names for something else', () => {
    const [f] = judge(card(text({ disabled: true })));
    expect(f!.message).toContain('to hide the whole section or component, use `visibleWhen`');
    expect(f!.userTextParams.suggestion).toBe('');
  });
});

describe('every nested position, and only those', () => {
  const bad = () => text({ clasName: 'x' });

  it('reaches every slot position the spec declares', () => {
    const live = pageComponentSlotPositions().filter((p) => !p.retired);
    expect(live.length).toBeGreaterThan(1);
    for (const { key, panelKey } of live) {
      const properties = panelKey === undefined ? { [key]: [bad()] } : { [key]: [{ label: 'One', [panelKey]: [bad()] }] };
      const at = panelKey === undefined ? `${key}[0]` : `${key}[0].${panelKey}[0]`;
      expect(judge({ type: 'acme:box', properties }).map((f) => f.path), at).toEqual([
        `pages[0].regions[0].components[0].properties.${at}.clasName`,
      ]);
    }
  });

  it('at any depth, and inside a slot of a record page', () => {
    expect(judge(card(card(bad()))).map((f) => f.path)).toEqual([`${CHILD}.properties.children[0].clasName`]);
    const slotted = { name: 'deal', type: 'record', object: 'deal', kind: 'slotted', slots: { details: card(bad()) } };
    expect(validateNestedComponentNodes({ pages: [slotted] }).map((f) => f.path)).toEqual([
      'pages[0].slots.details.properties.children[0].clasName',
    ]);
  });

  it('says nothing about a component directly in a region: the parse refuses that one', () => {
    expect(judge(bad())).toEqual([]);
    expect(refusedInRegion(bad())).toBe(true);
  });

  it('leaves `type` and `properties` to the rules that judge them at every depth', () => {
    const stack = {
      pages: [pageOf(card(
        { type: 'element:filter' },
        { type: 'element:text', properties: [] },
        text({ properties: { content: 'Hi', contnt: 'x' } }),
      ))],
    };
    expect(validateNestedComponentNodes(stack)).toEqual([]);
    const others = runAuthoringRules('lint', { normalized: stack, parsed: stack }).map((f) => f.path);
    for (const i of [0, 1, 2]) {
      expect(others.some((p) => p.startsWith(`${CHILD.slice(0, -'[0]'.length)}[${i}]`)), String(i)).toBe(true);
    }
  });

  it('CONTROL: every live node key passes', () => {
    const full = text({
      label: 'Note',
      className: 'mt-2',
      style: { color: 'red' },
      responsiveStyles: { xsmall: { display: 'none' } },
      visibleWhen: "current_user.email != ''",
      dataSource: { object: 'task' },
      aria: { ariaLabel: 'Note' },
    });
    expect(refusedInRegion(full)).toBe(false);
    expect(judge(card(full, 'plain text'))).toEqual([]);
  });
});

describe('a warning at every door', () => {
  const page = () => pageOf(card(text({ clasName: 'x', responsive: {} })));

  it.each(['validate', 'build', 'lint'] as const)('os %s', (command) => {
    const stack = { pages: [page()] };
    const found = runAuthoringRules(command, { normalized: stack, parsed: stack }).filter((f) => f.rule === COMPONENT_NODE_INVALID);
    expect(found.map((f) => f.severity)).toEqual(['warning', 'warning']);
  });

  it('a page save: reported, and not refused', () => {
    const { errors, advisories } = runRuntimeAuthoringRules({ type: 'page', item: page() });
    expect(errors).toEqual([]);
    expect(advisories.filter((f) => f.rule === COMPONENT_NODE_INVALID)).toHaveLength(2);
  });
});
