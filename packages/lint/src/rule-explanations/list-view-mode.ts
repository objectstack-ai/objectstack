// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Object list view mode (`validate-list-view-mode.ts`) ─────────────────────

export const LIST_VIEW_FILTERS_IN_VIEWS_MODE_EXPLANATION: RuleExplanation = {
  rule: 'list-view-filters-in-views-mode',
  covers: 'why page filter controls do nothing on an object view',
  paragraphs: [
    'An object\'s list views render in "views" mode: the ViewTabBar owns navigation, one segmented ' +
      'tab per named `listViews` entry. Two page filters-mode controls collide with it and are ignored ' +
      'there (ADR-0047): `quickFilters`, and `userFilters` with `element: "tabs"` or a `tabs` list.',
    'To fix it, pick what the control was for. Named presets on the object are `listViews` entries, ' +
      'each one a tab of the bar; value chips over a field are `userFilters` with `element: ' +
      '"dropdown"`, which an object view does allow; and quick filters or a filters-mode tab strip ' +
      'belong on a page list (InterfaceListPage, "filters" mode), where no ViewTabBar is drawn.',
  ],
};
