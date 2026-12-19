// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// An accept-set narrowing of the dashboard schema with no conversion: two
// widgets of one dashboard under the same `id` are refused by the dashboard
// parse. Which widget keeps the id, and which references meant the renamed
// one, only the author knows. Same class as
// ui-dashboard-global-filter-duplicate-name-refused. Refused at save, publish,
// `os validate` and `os build`, not at load: a body already installed or built
// loads past it with a finding (`AT_REST_TOLERATED_RULES`, whose id is this
// entry's; ruling record 7859140568).
export const entry: SemanticMigration = {
  id: 'ui-dashboard-widget-duplicate-id-refused',
  surface: 'dashboard.widgets — two or more widgets of one dashboard under the same `id`, e.g. widgets: '
    + '[{ id: \'kpi\', … }, { id: \'kpi\', … }]',
  replacement: 'One widget per id on each dashboard. Give all but one of the colliding widgets an id of their own '
    + '(and update every global filter `targetWidgets` entry and every translation key that means a renamed one), '
    + 'or delete the copy. Two dashboards may still use the same widget id.',
  reason:
    'A widget\'s `id` was described as the unique widget identifier, but the schema checked only its snake_case '
    + 'shape, so two widgets under one id parsed and the dashboard save and publish door answered 200. Every reader '
    + 'that names a widget by its id then met two widgets behind one name: a global filter\'s `targetWidgets`, the '
    + 'translation keys of a widget\'s title and description, the packaged-part lookup that pairs a customised '
    + 'widget with the one it overrides, the dashboard grid and the designer\'s selection. `DashboardSchema` now '
    + 'refuses the pair at every door that parses a dashboard strictly: `defineStack`, `os validate`, `os build` and the '
    + 'dashboard save and publish door (`422 INVALID_METADATA`), with one issue at the second declaration\'s `id` '
    + 'naming the id and every index. Not convertible: which widget keeps the id is a fact only the author holds, '
    + 'and renaming on their behalf would silently re-target every reference that meant the renamed one.',
  acceptanceCriteria:
    'Each dashboard parses without a `custom` issue at `widgets[i].id` of the form "This dashboard declares the '
    + 'widget id X twice in widgets: widgets[i] and widgets[j]", and saves. After renaming, check that every '
    + '`targetWidgets` entry and every `dashboards.NAME.widgets.ID` translation key names the widget it meant. '
    + 'A stored `sys_metadata` dashboard that still repeats a widget id still loads, with `_diagnostics` reading '
    + '`valid: false` and carrying this refusal, and both widgets keep rendering; its next save (draft or publish) '
    + 'is refused until an id is renamed, and nothing rewrites it. For a dashboard carried by an artifact, saves, '
    + 'publishes, `os validate` and `os build` refuse the pair; a body already installed or '
    + 'built loads past it with one finding per hit, located at the repeated widget (`dashboards.N.widgets.M.id`) '
    + 'and naming the id, and both widgets keep rendering; its next save or rebuild is refused until an id is '
    + 'renamed. '
    + 'Measured before the change: no authored dashboard in this repository\'s examples, platform objects, docs or '
    + 'skills, and none in HotCRM, repeats a widget id.',
  relevantWhen: { kind: 'stack-declares', keys: ['dashboards'] },
};
