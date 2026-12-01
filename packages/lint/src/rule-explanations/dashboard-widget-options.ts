// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Dashboard widget options (`validate-dashboard-widget-options.ts`) ───────
// The id is `@objectstack/sdui-parser`'s diagnostic code: the rule forwards that
// package's check unchanged, and the SDUI save gate emits the same code.

export const UNCONSUMED_WIDGET_OPTION_EXPLANATION: RuleExplanation = {
  rule: 'unconsumed-widget-option',
  covers: 'which widget options a renderer reads',
  paragraphs: [
    'A widget\'s `options` bag is declared open (the spec\'s `DashboardWidgetOptionsSchema` passes ' +
      'extra keys through), so any key parses, validates and publishes, including one no renderer ' +
      'reads. Every spec-legal widget renders through the dataset-bound path, whose read set is the ' +
      'warning\'s list, so a key outside it styles nothing and the widget renders as if it were absent. ' +
      'Open extras stay open; they stop being silent. The rule is a warning, at this door as at the ' +
      'SDUI save gate, which runs the same check under the same code.',
    'Presentation has declared homes instead: a number\'s face is the dataset measure\'s `format` and ' +
      '`currency`, a tile\'s accent is the widget\'s `colorVariant`, and a chart\'s look is the ' +
      'widget\'s `chartConfig`. `format` and `thresholds` in `options` are the keys most often ' +
      'believed to work; both draw this warning.',
    'Not reported: a widget with no `dataset` (a legacy inline form), one in the legacy `component` ' +
      'format, an expression-valued `options`, and a widget carrying ' +
      '`suppressWarnings: [\'unconsumed-widget-option\']`, which is how a key with a genuine consumer ' +
      'outside the renderer says so in metadata.',
  ],
};
