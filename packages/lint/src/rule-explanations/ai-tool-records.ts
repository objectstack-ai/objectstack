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
      '(`<app>.custom`) may also bind what its base app declares; when the base app is not there to read (the ' +
      'artifact does not carry it, or, at publish, the environment has not installed it), a base app target ' +
      'cannot be read and the verdict is a warning.',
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
      'the record\'s `parameters.properties`, which the door passes through unchanged. A parameter a ' +
      '`{ param }` entry already maps is passed only under that entry\'s key, never a second time under its own ' +
      'name, so it sources no input of its own name: give that input its own entry. A required param is one ' +
      'the action declares `required: true`, or a field-backed param that leaves `required` unset on a field ' +
      'declared required. A param\'s `defaultValue` prefills the action\'s dialog only and is not a source.',
    'An input with no source reaches the action as no value, and the action\'s param contract refuses every ' +
      'such call, so the binding is refused at error, naming the inputs. Map each in `binding.input`, or declare ' +
      'the parameter on the record under a name no `{ param }` entry maps.',
    DOORS,
  ],
};

export const AI_TOOL_BINDING_INPUT_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'ai-tool-binding-input-unknown',
  covers: 'why each input key must name an input its target takes',
  paragraphs: [
    'Each key of `binding.input` is the name the value reaches the target under, so it must be one the target ' +
      'takes. For an action that is a param the action declares (its `name`, or its `field` when it has no ' +
      '`name`) or a built-in the dispatcher supplies (`recordId`, `objectName`, `_selectedIds`): the action ' +
      'door\'s param contract refuses a call carrying any other key, so the tool fails on every call that ' +
      'carries it. An action that declares no `params` and has a handler reads its own bag, so only a spelling ' +
      'one underscore away from a built-in (`selectedIds`) is refused there, as the door refuses it; a ' +
      'declarative `operation: \'update\'` action takes exactly the params it declares. An action bound to no ' +
      'object (a top-level action) accepts no record, so `recordId` and `_selectedIds` are refused on it, built-ins ' +
      'or not, unless the record fixes them to `null` or an empty string: the action door refuses a call carrying ' +
      'either before it reads the params. Bind an action declared on the records\' object to act on records.',
    'For a flow the key must name a variable the flow declares with `isInput: true`: the engine binds a start ' +
      'value only to such a variable, so any other key is dropped and the run never reads it. A flow that ' +
      'declares no input takes no key. A key that names nothing the target takes is refused at error, with the ' +
      'closest declared name when one is near. Rename the key, declare the param or input on the target, or ' +
      'remove the key.',
    DOORS,
  ],
};

export const AI_TOOL_BINDING_MCP_UNNARROWED_EXPLANATION: RuleExplanation = {
  rule: 'ai-tool-binding-mcp-unnarrowed',
  covers: 'why a record does not narrow an exposed action over MCP',
  paragraphs: [
    'A record that fixes an input of its action (a constant, or the current user), or that declares ' +
      '`requiresConfirmation: true` on it, narrows what the in-product assistant can do with it. When the action ' +
      'also declares `ai.exposed`, the MCP action tools still list and run the action itself, by its own ' +
      'declaration, and neither the record\'s fixed values nor its confirmation apply there: over MCP the action ' +
      'runs un-narrowed. An author who narrowed an action with a record reads it as narrowed for AI, so this is ' +
      'reported as a warning, one for the fixed inputs and one for the policy key.',
    'The policy key is not reported when the action declares its own `ai.requiresConfirmation: true`: the MCP ' +
      'action tools ask that flag, so a call is confirmed there either way. `effect` is not judged here, because ' +
      'the parse refuses it on an action binding.',
    'Remove `ai.exposed` from the action to make the record its only AI route, set the action\'s own ' +
      '`ai.requiresConfirmation: true` to have MCP confirm it too, or accept that MCP clients run it un-narrowed. ' +
      'For a record in an app\'s pair bound to a base app action, the action is the base app owner\'s to change, ' +
      'and the warning says only that MCP is not narrowed.',
    DOORS,
  ],
};

export const AI_TOOL_EFFECT_READ_FLOW_WRITES_EXPLANATION: RuleExplanation = {
  rule: 'ai-tool-effect-read-flow-writes',
  covers: 'why a flow that writes records is not a `read` tool',
  paragraphs: [
    'A tool record bound to a flow declares `effect`, because a flow states no effect of its own: the ' +
      'tool-record door reads the record\'s key as the flow\'s. A call of a `write` tool waits for the asking ' +
      'person\'s confirmation; a `read` call of a flow of the record\'s own package runs without asking. A flow ' +
      'that holds an `update_record` or `create_record` node (the node types the lint walks as record writes, ' +
      'inside `try_catch`, `loop` and `parallel` regions too) can change records, so `effect: \'read\'` on it is ' +
      'reported as a warning.',
    'It is a warning and not an error because the writing node may sit on a branch a tool call never takes, ' +
      'which only the author knows. Where the call is confirmed anyway (the record also declares ' +
      '`requiresConfirmation: true`, or a record in an app\'s pair binds its base app\'s flow, whose calls are ' +
      'always confirmed) the warning says so: the key is then only misleading. Other nodes that change data ' +
      '(a `delete_record` node, a subflow, an outbound request) are not read by this check.',
    'Declare `effect: \'write\'` so every call is confirmed, or bind a flow that only reads.',
    DOORS,
  ],
};
