// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Source-tier page styling (`validate-page-source-styling.ts`) ────────────

export const PAGE_SOURCE_CLASSNAME_TAILWIND_EXPLANATION: RuleExplanation = {
  rule: 'page-source-className-tailwind',
  covers: 'why Tailwind classes in page source produce no CSS',
  paragraphs: [
    'A `kind: \'html\'` or `\'react\'` page\'s `source` is runtime metadata, and the ' +
      'Console\'s Tailwind build scans only the renderer\'s own source, never an authored page string. ' +
      'So a Tailwind `className` in page source produces no CSS (ADR-0065): it styles the page only by ' +
      'coincidence, when the class happens to be one the renderer already ships.',
    'On a react page, style with an inline `style={{…}}` object that uses the theme\'s tokens as ' +
      '`hsl(var(--token))` — `color: \'hsl(var(--foreground))\'`, `background: \'hsl(var(--card))\'` — ' +
      'so the page follows the theme. Render a drawer or a modal through ' +
      '`ObjectForm` with `formType="drawer"` or `formType="modal"` rather than a hand-rolled overlay.',
    'On an html page, lay out with the components\' structured props (`flex` with `direction` and ' +
      '`gap`, `grid` with `columns`) and add CSS through a JSON style object, ' +
      '`style={{"color":"hsl(var(--foreground))"}}`.',
    'A warning: the page still renders, without the styling the classes asked for. The verdict counts ' +
      'the `className` attributes in the source.',
  ],
};
