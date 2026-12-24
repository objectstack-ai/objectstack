// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { MetadataConversion } from '../../types.js';
import { mapPageComponents } from '../../walk.js';
import { isDict, stripKeys } from '../shared.js';

/** A non-empty map from `on…` names to expression strings, as the retired key was written. */
const isHandlerMap = (value: unknown): boolean =>
  isDict(value)
  && Object.keys(value).length > 0
  && Object.entries(value).every(([name, handler]) => /^on[A-Z]/.test(name) && typeof handler === 'string');

/** Whether {@link mapPageComponents} reached this path through another component's `properties`. */
const isNested = (path: string): boolean => path.includes('.properties.');

/**
 * A page component's `events` leaves the spec (protocol 19, #44412; ADR-0049
 * enforce-or-remove).
 *
 * The key was an open map from an event name to an action expression
 * (`{ onClick: "navigate_to('page_detail', { id: $event.id })" }`). No block
 * the platform ships reads it, and no evaluator defines the functions its
 * expressions named, so a handler on one saved, published and did nothing on a
 * click. On those blocks the delete changes nothing a reader sees.
 *
 * ⚠️ A widget a project or a package registers CAN read it: the page renderer
 * hands a registered component every node key it does not strip, and `events` is
 * not stripped. For such a widget the delete takes a working input away. Its
 * value belongs in `properties`, which reaches a widget registered under a type
 * of its own the same way and which this entry never touches; the D3 entry
 * `page-component-events-retired` asks the upgrader to move it first, and
 * carries the decision of what a click should do instead.
 *
 * One edit, the key is deleted, with a reach that follows what refuses it
 * ({@link mapPageComponents} visits both):
 *
 * - `regions[].components[]` and `slots.<slot>`: whatever it holds. The parse
 *   refuses every value of the key there (`retiredKey`, `ui/page.zod.ts`), so a
 *   value left behind would keep the page from saving.
 * - a component nested under another's `properties` (`children`, `footer`,
 *   `items[].children`): only a map of `on…` handlers ({@link isHandlerMap}),
 *   the shape the key was written in. No door judges a nested component against
 *   the component shape, so a value of another shape there stays, whoever wrote
 *   it: a widget's own input, such as a timeline's list of events, or the retired
 *   key written another way, such as `{ click: "open()" }` or `{}` on a block
 *   the platform ships, which is dead data. Nothing here tells the two apart, so
 *   the upgrader looks for it by hand.
 *
 * Retired from the load path: an author is refused at parse. Stored rows
 * (`applyConversionsToStoredItem`), built artifacts and `os migrate meta`
 * replay it, so a page saved with the key keeps opening. Idempotent by
 * construction (`stripKeys`).
 */
const pageComponentEventsRemoved: MetadataConversion = {
  id: 'page-component-events-removed',
  toMajor: 19,
  retiredFromLoadPath: true,
  retiredAfter: '19.0.0',
  surface: 'page.components[].events',
  summary:
    "page component key 'events' removed (ADR-0049 enforce-or-remove: no block the platform ships reads the "
    + 'event-handler map; the key is deleted, a click is written on the block that takes it, such as a chart\'s '
    + '`drillDown` or the `action` of an `element:button`, and the `events` input of a widget registered under a '
    + 'type of its own is written in `properties`)',
  apply(stack, emit) {
    return mapPageComponents(stack, (component, path) =>
      isNested(path) && !isHandlerMap(component.events) ? component : stripKeys(component, ['events'], emit, path));
  },
  fixture: {
    before: {
      pages: [
        {
          name: 'sales_home',
          regions: [
            {
              name: 'main',
              components: [
                {
                  type: 'object-chart',
                  id: 'c1',
                  properties: { objectName: 'deal', drillDown: {} },
                  events: { onClick: "navigate_to('deal_detail', { id: $event.id })" },
                },
                // An empty map is deleted all the same.
                { type: 'element:divider', id: 'd1', events: {} },
                // The nested position: a component inside a card's container.
                {
                  type: 'page:card',
                  id: 'k1',
                  properties: {
                    children: [
                      {
                        type: 'element:text',
                        id: 't1',
                        properties: { content: 'Open' },
                        events: { onClick: "set_variable('open', true)" },
                      },
                      // A nested value of another shape, here a list, stays, whoever wrote it.
                      { type: 'acme:timeline', id: 'w1', events: [{ date: '2026-01-05', title: 'Kickoff' }] },
                    ],
                  },
                },
                // A component without the key rides through untouched.
                { type: 'element:text', id: 't2', properties: { content: 'Plain' } },
              ],
            },
          ],
        },
        // The named-slot shape of a slotted record page.
        {
          name: 'deal_detail',
          kind: 'slotted',
          regions: [],
          slots: {
            details: {
              type: 'record:details',
              id: 'r1',
              events: { onRowSelect: "navigate_to('deal_detail')" },
            },
          },
        },
      ],
      // A hook's `events` is another key of another type.
      hooks: [{ name: 'stamp_deal', object: 'deal', events: ['beforeInsert'] }],
    },
    after: {
      pages: [
        {
          name: 'sales_home',
          regions: [
            {
              name: 'main',
              components: [
                { type: 'object-chart', id: 'c1', properties: { objectName: 'deal', drillDown: {} } },
                { type: 'element:divider', id: 'd1' },
                {
                  type: 'page:card',
                  id: 'k1',
                  properties: {
                    children: [
                      { type: 'element:text', id: 't1', properties: { content: 'Open' } },
                      { type: 'acme:timeline', id: 'w1', events: [{ date: '2026-01-05', title: 'Kickoff' }] },
                    ],
                  },
                },
                { type: 'element:text', id: 't2', properties: { content: 'Plain' } },
              ],
            },
          ],
        },
        {
          name: 'deal_detail',
          kind: 'slotted',
          regions: [],
          slots: { details: { type: 'record:details', id: 'r1' } },
        },
      ],
      hooks: [{ name: 'stamp_deal', object: 'deal', events: ['beforeInsert'] }],
    },
    // Four: the chart, the divider, the nested text and the slotted component.
    expectedNotices: 4,
  },
};

export { pageComponentEventsRemoved };
