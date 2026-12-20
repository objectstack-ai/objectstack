// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── A button condition as an action's only guard (`validate-action-visible-only-guard.ts`) ──

export const ACTION_VISIBLE_ONLY_GUARD_EXPLANATION: RuleExplanation = {
  rule: 'action-visible-only-guard',
  covers: 'why a button condition does not stop an agent',
  paragraphs: [
    'An action\'s `visible` and `disabled` conditions decide what the console draws: the button is ' +
      'hidden or greyed. No door that runs the action reads them. An agent calling `run_action` over MCP, ' +
      'and a client calling the REST action route, run the action whatever the condition answers, so ' +
      '`visible: record.status == \'open\'` does not stop an agent from running the action on a paid invoice.',
    'What refuses a write on a record\'s state is the object\'s own rules: a validation (a `state_machine` ' +
      'over the field, a `script`, `cross_field` or `conditional` rule reading it, a `format` or ' +
      '`json_schema` rule on it) or a hook. The rule reports an action exposed to AI (`ai.exposed: true`) ' +
      'whose condition reads `record.FIELD` when no validation of its object (its object extensions ' +
      'included, a rule authored `active: false` excluded) names any of those fields.',
    'A hook\'s body cannot be read without running it, so any hook bound to the object, or to `*`, ' +
      'counts as a guard and the action is not reported. A condition that reads no record field (a user ' +
      'or feature check) is not about record state and is not reported either. Only AI-exposed actions ' +
      'are judged: exposing an action to agents is the opt-in this warning is about.',
    'A warning, not an error: the action\'s own body may refuse the call itself, which the rule cannot ' +
      'read, and hiding the button may be all the author meant. When the action must be refused in that ' +
      'state, add a validation rule over the field. It runs on `os validate`, `os build` and `os lint`; ' +
      'it does not run when metadata is saved, because the saved snapshot carries no hooks and a hook ' +
      'is a guard.',
  ],
};
