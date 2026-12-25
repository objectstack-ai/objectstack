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
    + '`{ type: \'url\', target: \'/apps/sales/page/orders\' }`. On a widget your project or a package registers '
    + 'under a type of its own, if it reads `events` as its own input, `properties`: the widget receives the value from there',
  reason:
    'ADR-0049: no block the platform ships reads the map and no evaluator defines the functions its '
    + 'expressions named, so a handler on one parsed, saved and did nothing on the page. A widget your project '
    + 'or a package registers is different: the page renderer hands it every key of its component, so it may '
    + 'read `events`. The D2 conversion `page-component-events-removed` cannot tell the two apart. It deletes '
    + 'the key from every component of a region or a slot, and from a component nested in a container when it '
    + 'is a map of `on…` handlers; it does the same to a stored page when the page is read. Check your '
    + 'registered widget types before `--write`, and before the upgrade for pages saved in an environment: '
    + 'where one registered under a type of its own reads `events`, move the value into `properties` first. '
    + 'One registered over a type the platform ships that has a props schema has no place for the value: remove '
    + 'it there. What the conversion also cannot decide is whether the click the author described is still '
    + 'wanted, and which block should take it: an expression such as an open-this-page call has no one '
    + 'rewrite, because the answer differs for a chart, a record page and a plain button',
  acceptanceCriteria:
    'Before `--write`, every component `type` that your project or a package registers was checked, and each '
    + 'one under a type of its own that reads `events` has the value in `properties` and still works on the '
    + 'page. One registered over a type the platform ships that has a props schema has no place for the value: '
    + 'it is removed there. No component of a region or a slot carries `events`: the parse refuses it there '
    + 'with its prescription, and TypeScript rejects it. A component nested in a container is judged by neither, so search those by hand. Each page '
    + 'renders as it did before the upgrade. Each handler that is still '
    + 'wanted is written on a block that takes a click, and clicking that block on the page does it.',
  conversionIds: ['page-component-events-removed'],
  relevantWhen: { kind: 'stack-declares', keys: ['pages'] },
};
