// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A page component's `events` RETIRED (#44412) — ADR-0049 enforce-or-remove:
 * an open map of event names to action expressions that no renderer ever read.
 *
 * - §1 THE TOMBSTONE: refused at every typed position a component stands in,
 *   at both channels (`tsc` and the parse), with what to write instead.
 * - §2 WHAT THE PRESCRIPTION NAMES: each replacement parses on its own block,
 *   so the sentence never sends an author to a refusal.
 * - §3 THE PROPS LAYER: `properties.events` is no longer told to move up to the
 *   node, where it would be refused again.
 * - §4 DATA AT REST: a stored page with the key loads without it, and the
 *   ADR-0087 registration the upgrade path reads.
 *
 * The tree-scoped absence half is `page-component-events-retirement.test.ts`
 * (the `repo` project).
 */

import { describe, expect, it } from 'vitest';

import { applyConversions, collectConversionNotices } from '../conversions/apply';
import { ALL_CONVERSIONS } from '../conversions/registry';
import { applyConversionsToStoredItem } from '../conversions/stored';
import { MIGRATIONS_BY_MAJOR, RETIRED_KEYS_BY_MAJOR } from '../migrations/registry';
import { defineStack, ObjectStackDefinitionSchema } from '../stack.zod';
import { ComponentPropsMap } from './component.zod';
import { type PageComponent, PageComponentSchema, PageSchema } from './page.zod';

const CONVERSION_ID = 'page-component-events-removed';
const HANDLER = { onClick: "navigate_to('deal_detail', { id: $event.id })" };

const PRESCRIPTION =
  /^`page\.components\[\]\.events` was removed in @objectstack\/spec 19\.1\.0 \(ADR-0049 enforce-or-remove\) — .*Delete the key and .*`drillDown`.*`record:quick_actions`.*`element:text`.*`element:button`.*Run `os migrate meta --from 19\.0`/s;

const pageWith = (component: Record<string, unknown>) => ({
  name: 'sales_home',
  label: 'Sales',
  type: 'app',
  regions: [{ name: 'main', components: [component] }],
});

describe('§1 `events` is a tombstone on the page component', () => {
  it('refuses every value with the prescription, at the key', () => {
    for (const events of [HANDLER, {}, null, 'onClick']) {
      const r = PageComponentSchema.safeParse({ type: 'object-chart', events });
      expect(r.success, JSON.stringify(events)).toBe(false);
      expect(r.error!.issues.map((i) => ({ code: i.code, path: i.path }))).toEqual([
        { code: 'invalid_type', path: ['events'] },
      ]);
      expect(r.error!.issues[0]!.message).toMatch(PRESCRIPTION);
    }
  });

  it('CONTROL — the same component without the key parses, and the key is not materialized', () => {
    const r = PageComponentSchema.safeParse({ type: 'object-chart' });
    expect(r.success, JSON.stringify(r.error?.issues ?? [])).toBe(true);
    expect(r.data).not.toHaveProperty('events');
  });

  it('refuses it in a region and in a slot of a page', () => {
    const region = PageSchema.safeParse(pageWith({ type: 'object-chart', events: HANDLER }));
    expect(region.error!.issues.map((i) => i.path)).toEqual([['regions', 0, 'components', 0, 'events']]);
    const slot = PageSchema.safeParse({
      name: 'deal_detail', label: 'Deal', type: 'record', kind: 'slotted', object: 'deal', regions: [],
      slots: { details: { type: 'record:details', events: HANDLER } },
    });
    expect(slot.success).toBe(false);
    expect(JSON.stringify(slot.error!.issues)).toContain('`page.components[].events` was removed');
  });

  it('is refused by tsc as well (the input type is never)', () => {
    // @ts-expect-error — `events` is a retiredKey tombstone: its input type is `never`.
    const component: PageComponent = { type: 'object-chart', events: { onClick: 'x' } };
    expect(PageComponentSchema.safeParse(component).success).toBe(false);
  });

  it('is refused at defineStack with the STACK_SCHEMA_INVALID envelope', () => {
    let thrown: unknown;
    try {
      defineStack({
        manifest: { id: 'com.example.events', name: 'events', version: '1.0.0', type: 'app' },
        pages: [pageWith({ type: 'object-chart', events: HANDLER })],
      } as never);
    } catch (e) {
      thrown = e;
    }
    const refusal = thrown as { code?: string; status?: number; issues?: Array<{ path: PropertyKey[] }> };
    expect(refusal?.code).toBe('STACK_SCHEMA_INVALID');
    expect(refusal?.status).toBe(422);
    expect(refusal.issues?.map((i) => i.path)).toEqual([['pages', 0, 'regions', 0, 'components', 0, 'events']]);
  });

  it('a misspelling is not renamed onto the retired key', () => {
    const r = PageComponentSchema.safeParse({ type: 'object-chart', event: HANDLER });
    expect(r.error!.issues[0]!.code).toBe('unrecognized_keys');
    expect(r.error!.issues[0]!.message).not.toMatch(/`events`/);
  });
});

describe('§2 every replacement the prescription names parses on its block', () => {
  it('takes `drillDown`, `actionNames`, a link in `element:text` and an `element:button` url action', () => {
    const components = [
      { type: 'object-chart', properties: { objectName: 'deal', chartType: 'bar', drillDown: {} } },
      { type: 'record:quick_actions', properties: { actionNames: ['close_deal'] } },
      { type: 'element:text', properties: { content: '[Orders](/apps/sales/page/orders)' } },
      {
        type: 'element:button',
        properties: { label: 'Orders', action: { type: 'url', target: '/apps/sales/page/orders' } },
      },
    ];
    const rows = ComponentPropsMap as Record<string, { safeParse(v: unknown): { success: boolean; error?: unknown } }>;
    for (const component of components) {
      expect(PageComponentSchema.safeParse(component).success, component.type).toBe(true);
      const row = rows[component.type];
      expect(row?.safeParse(component.properties).success ?? component.type === 'object-chart', component.type).toBe(true);
    }
  });
});

describe('§3 `events` inside `properties` is answered with the retirement', () => {
  it('never tells the author to move it to the node, on a row of either guidance set', () => {
    for (const type of ['element:text', 'record:alert'] as const) {
      const base = type === 'element:text' ? { content: 'x' } : { title: 'x' };
      const r = (ComponentPropsMap[type] as typeof PageComponentSchema).safeParse({ ...base, events: HANDLER });
      expect(r.success, type).toBe(false);
      const message = r.error!.issues.map((i) => i.message).join('\n');
      expect(message, type).toMatch(/No block runs `events`/);
      expect(message, type).not.toMatch(/belongs on the component NODE/);
    }
  });

  it('CONTROL — a node key that is still live is sent to the node', () => {
    const r = ComponentPropsMap['element:text'].safeParse({ content: 'x', className: 'mt-2' });
    expect(r.error!.issues[0]!.message).toMatch(/belongs on the component NODE/);
  });
});

describe('§4 data at rest and the ADR-0087 registration', () => {
  const stored = () => pageWith({
    type: 'page:card',
    id: 'k1',
    events: HANDLER,
    properties: { children: [{ type: 'object-chart', id: 'c1', events: HANDLER, properties: { objectName: 'deal' } }] },
  });

  it('a stored page row with the key loads without it, and every other key survives', () => {
    const notices: Array<{ conversionId?: string; path?: string }> = [];
    const loaded = applyConversionsToStoredItem('page', stored(), { onNotice: (n) => notices.push(n) });
    expect(notices.map((n) => [n.conversionId, n.path])).toEqual(expect.arrayContaining([
      [CONVERSION_ID, 'pages[0].regions[0].components[0].events'],
      [CONVERSION_ID, 'pages[0].regions[0].components[0].properties.children[0].events'],
    ]));
    expect(notices).toHaveLength(2);
    expect(loaded).toEqual(pageWith({
      type: 'page:card',
      id: 'k1',
      properties: { children: [{ type: 'object-chart', id: 'c1', properties: { objectName: 'deal' } }] },
    }));
    expect(PageSchema.safeParse(loaded).success).toBe(true);
    // CONTROL: the row as stored is refused, so the seam is what made it load.
    expect(PageSchema.safeParse(stored()).success).toBe(false);
  });

  it('a built artifact is refused as written and accepted once converted', () => {
    const artifact = () => ({ pages: [stored()] });
    expect(ObjectStackDefinitionSchema.safeParse(artifact()).success).toBe(false);
    const after = ObjectStackDefinitionSchema.safeParse(applyConversions(artifact(), { includeRetired: true }));
    expect(after.success, JSON.stringify(after.error?.issues ?? [])).toBe(true);
  });

  it('is retired from the load path: a live author is refused, never silently rewritten', () => {
    const input = { pages: [stored()] };
    const { stack, notices } = collectConversionNotices(input);
    expect(notices.filter((n) => n.conversionId === CONVERSION_ID)).toEqual([]);
    expect(stack).toEqual(input);
  });

  it('is registered under major 19: the exact key, the chain step, and its D3 entry', () => {
    const conversion = ALL_CONVERSIONS.find((c) => c.id === CONVERSION_ID);
    expect(conversion).toMatchObject({ toMajor: 19, retiredFromLoadPath: true, retiredAfter: '19.0.0' });
    expect(RETIRED_KEYS_BY_MAJOR[19]).toContain('ui/PageComponent:events');
    const step = MIGRATIONS_BY_MAJOR[19]!;
    expect(step.conversionIds).toContain(CONVERSION_ID);
    expect(step.semantic.find((s) => s.id === 'page-component-events-retired')?.conversionIds).toEqual([CONVERSION_ID]);
  });
});
