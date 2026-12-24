// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { MetadataConversion } from '../../types.js';
import { mapPageComponents } from '../../walk.js';
import { stripKeys } from '../shared.js';

/**
 * A page component's `events` leaves the spec (protocol 19, #44412; ADR-0049
 * enforce-or-remove).
 *
 * The key was an open map from an event name to an action expression
 * (`{ onClick: "navigate_to('page_detail', { id: $event.id })" }`). No renderer
 * read it, and no evaluator defined the functions its expressions named, so a
 * page that carried a handler saved, published and did nothing on a click.
 * Authoring now refuses the key by name (`retiredKey`, `ui/page.zod.ts`) with
 * what to write instead.
 *
 * One edit: the key is deleted from each component, whatever it holds. The
 * delete is lossless, because the key changed nothing a reader sees. What the
 * author meant the click to do is a decision the D3 entry
 * `page-component-events-retired` carries.
 *
 * The reach is every position a component can be authored in
 * ({@link mapPageComponents}): `regions[].components[]`, `slots.<slot>`, and
 * the containers a component nests under its `properties`. An `events` inside
 * `properties` was never declared by any block and is not this entry's key.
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
    "page component key 'events' removed (ADR-0049 enforce-or-remove: nothing ever read the event-handler map, "
    + 'so a handler written there did nothing on the page; the key is deleted, and a click is written on the '
    + 'block that takes it, such as a chart\'s `drillDown` or the `action` of an `element:button`)',
  apply(stack, emit) {
    return mapPageComponents(stack, (component, path) => stripKeys(component, ['events'], emit, path));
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
                    children: [{ type: 'element:text', id: 't1', properties: { content: 'Open' } }],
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
