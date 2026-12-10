// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── AI tool records: the binding judged against its target (`validate-ai-tool-records.ts`) ──

/** The sentence every entry of this family closes on: where the checks run, and where they do not yet. */
const DOORS =
  'Judged by `os validate`, `os lint` and `os build` over a project\'s files, once per package of an artifact. ' +
  'A record saved in an environment (Studio, REST or the MCP draft door) is judged when it is published, against ' +
  'the actions and flows the environment\'s packages declare, with the same verdict: an error refuses the publish. ' +
  'A server that cannot list its packages\' actions and flows judges nothing and says so on the verdict ' +
  '(tool-record-binding-unjudged); a record saved with no package is refused by the tool-record door at every call.';

export const AI_TOOL_BINDING_TARGET_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'ai-tool-binding-target-unknown',
  covers: 'why a tool record\'s binding must name a declared target',
  paragraphs: [
    'A tool record runs the action or flow its `binding` names, and the target must be one the record\'s own ' +
      'package declares. `{ type: \'action\', objectName, name }` names the action of that object and name; ' +
      '`{ type: \'action\', name }` with no `objectName` names a top-level action and nothing else, so an action ' +
      'declared on an object is never the target of a binding that leaves `objectName` out, even when it is the ' +
      'only action of that name. `{ type: \'flow\', name }` names a flow. A binding whose target is not declared ' +
      'is refused at error: the tool would be offered to the assistant and fail on every call.',
    'The fix line says which spelling names the action you meant: the `objectName` to add when only an ' +
      'object-bound action bears the name, or to remove when the action is top-level. A record in an app\'s pair ' +
      '(`<app>.custom`) may also bind what its base app declares; when the artifact does not carry the base app, ' +
      'a base app target cannot be read and the verdict is a warning.',
    DOORS,
  ],
};

export const AI_TOOL_BINDING_TARGET_OUT_OF_REACH_EXPLANATION: RuleExplanation = {
  rule: 'ai-tool-binding-target-out-of-reach',
  covers: 'why a tool record binds only its own package\'s targets',
  paragraphs: [
    'A tool record is its author\'s declaration that the target may be run for an AI caller, so it binds only ' +
      'what its own package declares. One relation widens that: a record in an app\'s pair (`<app>.custom`) may ' +
      'bind an action or flow of the base app, including one the base app did not expose to AI. A package that ' +
      'declares a dependency on another binds nothing of it, and no record reaches a platform package\'s action ' +
      'or flow, a record the platform package holds itself included.',
    'A binding that names a target another package of the artifact declares is refused at error, naming that ' +
      'package. Move the record into the package that declares the target, or bind a target of the record\'s own ' +
      'package.',
    DOORS,
  ],
};

export const AI_TOOL_BINDING_NOT_HEADLESS_EXPLANATION: RuleExplanation = {
  rule: 'ai-tool-binding-not-headless',
  covers: 'why a tool record binds only an action the server runs',
  paragraphs: [
    'A tool record\'s call goes through the action door with its headless checks in force, so the bound action ' +
      'needs a path the server runs: a declarative `operation: \'update\'`, a `script` action with a `target` ' +
      'handler or a `body`, a `flow` action with a `target`, or an `api` action whose `target` is a path on this ' +
      'origin. A `url`, `modal` or `form` action is opened by the renderer and an `api` action on another origin ' +
      'is called by the browser itself; the server has nothing to run for either, so the door refuses every call ' +
      'and the binding is refused at error.',
    'Bind an action the server runs, or bind the flow behind a UI action. A UI-only action stays a person\'s ' +
      'action by design; the assistant can still tell the person to use it.',
    DOORS,
  ],
};

export const AI_TOOL_BINDING_INPUT_UNSOURCED_EXPLANATION: RuleExplanation = {
  rule: 'ai-tool-binding-input-unsourced',
  covers: 'how each required input of a bound action gets its value',
  paragraphs: [
    'Every input the bound action requires needs a source in the record. A source is an entry of ' +
      '`binding.input` (a scalar constant, `{ param: \'NAME\' }` naming one of the record\'s own parameters, or ' +
      '`{ context: \'current_user\' }` for the caller the turn runs as), or a parameter of the same name under ' +
      'the record\'s `parameters.properties`, which the door passes through unchanged. A required param is one ' +
      'the action declares `required: true`, or a field-backed param that leaves `required` unset on a field ' +
      'declared required. A param\'s `defaultValue` prefills the action\'s dialog only and is not a source.',
    'An input with no source reaches the action as no value, and the action\'s param contract refuses every ' +
      'such call, so the binding is refused at error, naming the inputs. Map each in `binding.input`, or declare ' +
      'the parameter on the record.',
    DOORS,
  ],
};

export const AI_TOOL_BINDING_MCP_UNNARROWED_EXPLANATION: RuleExplanation = {
  rule: 'ai-tool-binding-mcp-unnarrowed',
  covers: 'why a record does not narrow an exposed action over MCP',
  paragraphs: [
    'A record that fixes an input of its action (a constant, or the current user) narrows what the in-product ' +
      'assistant can do with it. When the action also declares `ai.exposed`, the MCP action tools still list and ' +
      'run the action itself, by its own declaration, and the record\'s fixed values do not apply there: over MCP ' +
      'the action runs un-narrowed. An author who narrowed an action with a record reads it as narrowed for AI, ' +
      'so this is reported as a warning.',
    'Remove `ai.exposed` from the action to make the record its only AI route, or accept that MCP clients run ' +
      'it un-narrowed. For a record in an app\'s pair bound to a base app action, `ai.exposed` is the base app ' +
      'owner\'s to remove, and the warning says only that MCP is not narrowed.',
    DOORS,
  ],
};
