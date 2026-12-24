// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #44412 (ADR-0049 enforce-or-remove) — the D3 entry of the
// `page-component-events-removed` family. The key is registered in
// RETIRED_KEYS_BY_MAJOR as `ui/PageComponent:events`.
export const entry: SemanticMigration = {
  id: 'page-component-events-retired',
  surface: 'page.components[].events — the event-handler map, removed from the page component',
  replacement:
    'the block that takes the click. On a chart (`object-chart`), `drillDown` opens the records behind a '
    + 'point. On a record page, an action declared on the object and named in `actionNames` of a '
    + '`record:quick_actions` block. To go to another page, a link in an `element:text` '
    + '(`[Orders](/apps/sales/page/orders)`) or an `element:button` whose `action` is '
    + '`{ type: \'url\', target: \'/apps/sales/page/orders\' }`',
  reason:
    'ADR-0049: no renderer ever read the map and no evaluator defined the functions its expressions named, '
    + 'so a handler parsed, saved and did nothing on the page. The D2 conversion '
    + '`page-component-events-removed` deletes the key wherever a component can be authored, which changes '
    + 'nothing a reader sees. What it cannot decide is whether the click the author described is still '
    + 'wanted, and which block should take it: an expression such as an open-this-page call has no one '
    + 'rewrite, because the answer differs for a chart, a record page and a plain button',
  acceptanceCriteria:
    'No page component carries `events`; the parse refuses it with its prescription, and TypeScript rejects '
    + 'it on a page component. Each page renders as it did before the upgrade. Each handler that is still '
    + 'wanted is written on a block that takes a click, and clicking that block on the page does it.',
  conversionIds: ['page-component-events-removed'],
  relevantWhen: { kind: 'stack-declares', keys: ['pages'] },
};
