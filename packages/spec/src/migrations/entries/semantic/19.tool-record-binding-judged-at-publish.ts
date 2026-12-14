// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// [ADR-0109 amendment, the paragraph under "Who enforces what, by milestone";
// ruled A′ on objectstack#40552] The second door of the M2 rule
// `tool-record-binding-target-checked` (shipped in 19.0.0 for `os validate`,
// `os lint` and `os build`): the publish verdict now runs the same rule on a
// tool record saved in an environment (Studio, REST `/meta`, the MCP draft
// door, and every record of an app's `.custom` pair, which exists only
// there). A narrowing of one door, not of any key: `ToolSchema` is unchanged,
// so no tombstone and no D2 conversion. A record that published before keeps
// being read; only its next publish is judged.
//
// Who it reaches: an environment that publishes a tool record. No saved record
// runs before the tool-record door is registered in a deployment, and hotcrm
// and this repo's examples author no tool record.
export const entry: SemanticMigration = {
  id: 'tool-record-binding-judged-at-publish',
  surface:
    'ai.tool.binding judged at publish for a record saved in an environment (Studio, REST /meta, the MCP draft '
    + 'door, an app\'s .custom pair), by the rule os validate runs, against the actions and flows the '
    + 'environment\'s packages declare: an error (ai-tool-binding-target-unknown, '
    + 'ai-tool-binding-target-out-of-reach, ai-tool-binding-not-headless, ai-tool-binding-input-unsourced) '
    + 'refuses the publish with 422 INVALID_METADATA, a warning (ai-tool-binding-mcp-unnarrowed) rides the 2xx. '
    + 'A server that cannot list its packages\' actions and flows judges nothing and says so '
    + '(tool-record-binding-unjudged)',
  replacement:
    'Bind an action or flow the record\'s own package declares, or, for a record in an app\'s pair, one its base '
    + 'app declares, or one the same publish batch declares beside it: { type: \'action\', objectName: '
    + '\'OBJECT\', name: \'ACTION\' } for an object-bound action, { type: \'action\', name: \'ACTION\' } for a '
    + 'top-level one, { type: \'flow\', name: \'FLOW\' }. Give each required input of the action a source in '
    + 'binding.input or a parameter of the same name that no { param } entry maps. Each refusal names the fix; os explain RULE prints the rule.',
  reason:
    'A record saved in an environment was published valid with a binding the tool-record door refuses on every '
    + 'call, and the MCP contract (save, read the verdict, repair) told the agent a hallucinated target was done. '
    + 'The ADR promises the same checks at both doors; the publish is the only author-time judge of a pair '
    + 'record, which os validate never sees.',
  acceptanceCriteria:
    'Publishing, in package APP.custom, a tool record bound to { type: \'flow\', name: \'crm_case_escalate\' } '
    + 'while the base app declares crm_case_escalation answers 422 INVALID_METADATA with one issue, rule '
    + 'ai-tool-binding-target-unknown, whose message names crm_case_escalation; bound to crm_case_escalation it '
    + 'publishes, with the advisory tool-record-opens-base-target; os validate gives the same two verdicts.',
  relevantWhen: { kind: 'stack-declares', keys: ['tools'] },
};
