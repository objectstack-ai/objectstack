// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Interface page visualizations (`validate-page-visualization-bindings.ts`) ──

export const PAGE_VISUALIZATION_WITHOUT_BINDING_EXPLANATION: RuleExplanation = {
  rule: 'page/visualization-without-binding',
  covers: 'how a list page binds each visualization it allows',
  paragraphs: [
    'An interface `list` page whitelists visualizations in `appearance.allowedVisualizations`, and ' +
      'its config is a closed shape with no per-visualization binding key: it cannot say which field ' +
      'supplies a calendar\'s date (ADR-0047 leaves those bindings on the object\'s view). So the ' +
      'renderer takes the binding from the view `interfaceConfig.sourceView` names (its `calendar:` ' +
      'block, say), else DERIVES it from the source object\'s fields, and this rule asks the same ' +
      'question at authoring time. `sourceView` is the one schema-legal channel for a binding on this ' +
      'door.',
    // Held to `OBJECTUI_DERIVATION_PREDICATES` by the rule's test.
    'The derivation, first matching field in declaration order, hidden and system fields skipped: ' +
      'kanban `groupByField` from a field typed select / multiselect / radio / enum / boolean, then ' +
      'a name matching /status|stage|state|priority|category|kind/i; calendar and timeline ' +
      '`startDateField` from a field typed date / datetime / time, then a name matching ' +
      '/date|due|start|end|deadline|schedule/i (a view\'s `calendar:` block also binds the ' +
      'timeline); gallery `coverField` from a field typed image / file / attachment / avatar / ' +
      'photo; gantt from two distinct date / datetime / time fields, a start and an end; map ' +
      '`locationField` from a field typed location / geo / geolocation / geopoint / point, then a ' +
      'name matching /location|address|geo|coords?|place|venue/i.',
    'An error when the unbound visualization LEADS `allowedVisualizations`: it becomes the page\'s ' +
      'forced view type, so every visitor lands on the renderer\'s "configuration required" refusal ' +
      'screen. A warning otherwise: the type is filtered out of the visualization switcher SILENTLY, ' +
      'while the switcher still appears (it is shown on the whitelist\'s length), with no message at ' +
      'build time or at run time.',
    'To fix it, point `interfaceConfig.sourceView` at a list view of the source object that declares the ' +
      'visualization\'s block (`sourceView: \'VIEW_KEY\'`), give the object a field the derivation finds ' +
      '(the `fix:` line names the type half; the name fallback above also binds), or drop the visualization ' +
      'from `appearance.allowedVisualizations`.',
    'Not judged: a page that is not `type: \'list\'` or carries no `interfaceConfig`; an object this ' +
      'stack does not define, or one with no readable field map; `grid`, which needs no binding, and ' +
      '`chart`, `tree` and any other value the renderer derives nothing for; and a `sourceView` ' +
      'naming no view this stack declares, which the runtime may still hydrate from a stored body. ' +
      'The derivation is a hand-carried mirror of the renderer\'s, so a change on the renderer\'s ' +
      'side can make this rule wrong in either direction until the mirror follows it.',
  ],
};
