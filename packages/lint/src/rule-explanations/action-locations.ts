// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Action placement (`validate-action-locations.ts`) ───────────────────────

export const ACTION_NO_PLACEMENT_EXPLANATION: RuleExplanation = {
  rule: 'action-no-placement',
  covers: 'where an action can be placed',
  paragraphs: [
    'An action renders at a location only if it DECLARES that location: every console renderer reads ' +
      'the one predicate. An action that omits `locations`, and that no view places by name, parses, ' +
      'publishes and is listed in Setup, and no user can ever click it — the ADR-0078 shape of a ' +
      'declaration that renders nothing.',
    // Held equal to `ACTION_LOCATIONS` (`@objectstack/spec/ui`) by the rule's test.
    'The locations an action can declare: `list`, `record`, `record_page`, `record_row`, ' +
      '`record_related`, `record_section`, `selection`. `selection` is the selection bar a grid shows ' +
      'once rows are selected (an action that only makes sense over a selection has no single-record ' +
      'location). A list view can also place an action by NAME: an aggregate `bulkActionDefs` entry or ' +
      'a name in `rowActions` counts as placement.',
    '`locations: []` is the documented headless shape and is never reported: the action stays callable ' +
      'over REST, MCP and AI and keeps its capability gate, params contract and audit trail while ' +
      'claiming no UI surface. ADR-0110 D3 refuses an undeclared handler, so a headless declaration is ' +
      'the legal way to expose such an action; only a MISSING key is unstated placement.',
    'A warning, not an error: a view in another installed package can place the action by name. The ' +
      'rule asks only whether anyone placed the action; whether a declared location is one a renderer ' +
      'serves, and whether a name resolves (`action-name-undefined`), are other rules\' questions.',
  ],
};
