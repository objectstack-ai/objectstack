// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Dashboard header actions (`validate-dashboard-action-refs.ts`) ──────────

/** Which dashboard surface the two ids judge, and which targets they leave alone (both write it out). */
const DASHBOARD_HEADER_ACTION_SCOPE =
  'Judged: a dashboard\'s `header.actions[]`, the one dashboard surface that draws an action ' +
  'button, over the whole stack (a single published item cannot see the actions and pages it ' +
  'would resolve against, so the runtime publish gate does not run it). The per-widget ' +
  '`actionUrl`, `actionType` and `actionIcon` were retired in `@objectstack/spec` 17 — no ' +
  'renderer ever drew a per-widget button — so the parse refuses them by name. Not judged: an ' +
  'interpolated target (`${…}`), resolved by the renderer at click time, and a `flow` or `api` ' +
  'target, which resolves against the automation engine or is an opaque endpoint.';

export const DASHBOARD_ACTION_TARGET_UNDEFINED_EXPLANATION: RuleExplanation = {
  rule: 'dashboard-action-target-undefined',
  covers: 'what a script or modal header-action target must name',
  paragraphs: [
    'A header action names its target in `actionUrl`, a free string the schema cannot check, so ' +
      'a target defined nowhere parses and ships. The button renders, and on click it does ' +
      'nothing (`script`) or the runtime refuses the dispatch (`modal`): a dangling reference, the ' +
      'shape ADR-0049 rules out for a declared reference. An error, so `os validate` and ' +
      '`os build` fail.',
    'A `script` target must name a defined action: a `stack.actions` entry or an entry of any ' +
      'object\'s `actions`, by `name`. A `modal` target must name a declared page (`stack.pages`), ' +
      'and only a page: the runtime resolves a string modal target against page metadata and ' +
      'refuses everything else, so a defined action name, a bare object name and the retired ' +
      '`VERB_OBJECT` convention (`create_opportunity` for object `opportunity`) are all reported. ' +
      'To open an object\'s form, use `actionType: \'form\'` with an `OBJECT.VIEW` form-view target.',
    DASHBOARD_HEADER_ACTION_SCOPE,
  ],
};

export const DASHBOARD_ACTION_ROUTE_UNRESOLVED_EXPLANATION: RuleExplanation = {
  rule: 'dashboard-action-route-unresolved',
  covers: 'how a url header-action route is resolved',
  paragraphs: [
    'A `url` target — and a header action with no `actionType`, which the renderer treats as ' +
      '`url` — is a relative in-app path. Every `COLLECTION/NAME` pair in it is checked, for the ' +
      'collections `apps`, `objects`, `reports`, `dashboards`, `pages` and `views` (singular or ' +
      'plural), and each name this stack does not register is reported on its own, so a bad app ' +
      'name at the head of a path does not hide a bad dashboard name at its tail. A view is ' +
      'routable by a view container\'s name or by an object\'s name (its default view).',
    'A warning, not an error: route resolution depends on the app context, and a path may be ' +
      'served by another installed package or by a host or console route. Skipped: an external URL ' +
      '(`http(s)://` or `//`), a path that does not start with `/`, and an opaque route with no ' +
      'recognised collection segment anywhere in it.',
    DASHBOARD_HEADER_ACTION_SCOPE,
  ],
};
