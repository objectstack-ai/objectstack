// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── A deleting action open to AI with no confirmation (`validate-action-delete-confirmation.ts`) ──

export const ACTION_DELETE_UNCONFIRMED_EXPLANATION: RuleExplanation = {
  rule: 'action-delete-unconfirmed',
  covers: 'what makes a person confirm an agent\'s delete',
  paragraphs: [
    '`run_action`, the MCP tool an agent runs an action with, holds the call for a person only when the ' +
      'action declares `ai.requiresConfirmation: true`. `confirmText` is the console\'s own dialog and gates ' +
      'no AI call. `mode: \'delete\'` and `variant: \'danger\'` make `list_actions` report the action as ' +
      '`requiresConfirmation: true`, which advises the agent\'s client to ask first; `run_action` runs the ' +
      'call whether the client asked or not.',
    'The rule reports an action that is open to AI and deletes. Open to AI: `ai.exposed: true` on an ' +
      'action the server can run (a script with a body or a target, a flow, an api action on this origin, ' +
      '`operation: \'update\'`). Deletes: its script body calls `delete` or `deleteMany` on ' +
      '`ctx.api.object(…)`, it is an `api` action with `method: \'DELETE\'`, or it declares `mode: \'delete\'`.',
    'A tool record opens the action it binds (`binding.type: \'action\'`) as well, with no `ai.exposed` on the ' +
      'action. The tool-record door then holds the call for a person when the record declares ' +
      '`requiresConfirmation: true` or the action `ai.requiresConfirmation: true`, so the rule reports a record ' +
      'that binds a deleting action of its own package where neither does, and names the record. An action that ' +
      'is also `ai.exposed` is reported once, at the action. A record in an app\'s customization package on an ' +
      'action the base app does not expose is not reported: every call of it is confirmed.',
    'It does not cover a cancel, a void or a close by status change: whether that can be taken back is ' +
      'something only the app\'s author knows, so set `ai.requiresConfirmation: true` on those yourself. It ' +
      'does not read a flow the action starts, an endpoint that deletes on a `POST`, or a named handler ' +
      'whose code is not in the metadata; declaring `mode: \'delete\'` on such an action brings it under the rule.',
    'With the key set, an agent acting for a person gets the call handed to that person, who confirms it ' +
      'in the app, or in a client that can ask. A host that registers no pending-confirmation service ' +
      'refuses the call instead, and the person runs the action in the app. An AI service account, which ' +
      'acts for no person, is refused.',
    'A warning, never an error: it blocks no save, publish or build. When the action is safe without a ' +
      'person, write `ai.requiresConfirmation: false`; the finding then drops to an info note, which ' +
      '`os validate --strict` does not fail on. It runs on `os validate`, `os build` and `os lint`, and when ' +
      'an action, or an object that carries it, is published or its draft is judged. Those writes carry no tool ' +
      'records, and a tool record\'s own save does not run it, so a binding is judged by the three commands only.',
  ],
};
