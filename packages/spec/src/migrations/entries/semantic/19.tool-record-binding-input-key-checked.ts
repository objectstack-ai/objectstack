// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// [ADR-0109 amendment, the M2 lint row; objectstack#40563] The tool-record
// binding rule (`tool-record-binding-target-checked`, and at publish
// `tool-record-binding-judged-at-publish`) now also refuses a `binding.input`
// key the target never takes: no declared param or dispatcher built-in of the
// bound action, which the action door's strict param contract (ADR-0104 D2)
// refuses at run time, or no `isInput` variable of the bound flow, whose value
// the engine drops. A narrowing of the rule, not of any key: `ToolSchema` is
// unchanged, so no tombstone and no D2 conversion. A record already published
// keeps being read; only its next publish is judged.
//
// Who it reaches: a project or environment that authors a tool record. This
// repo's examples and hotcrm author none.
export const entry: SemanticMigration = {
  id: 'tool-record-binding-input-key-checked',
  surface:
    'ai.tool.binding.input keys judged against the bound target, by os validate, os lint, os build and at '
    + 'publish: a key that names no param the bound action declares (nor a dispatcher built-in: recordId, '
    + 'objectName, _selectedIds), or no variable the bound flow declares isInput, is refused at error '
    + '(ai-tool-binding-input-unknown); a publish answers 422 INVALID_METADATA. An action that declares no params '
    + 'and has a handler keeps its pass-through, where only a built-in near-miss (selectedIds) is refused',
  replacement:
    'Rename the key to a param of the action or an isInput variable of the flow (the refusal names the closest '
    + 'one), declare the param on the action or the variable with isInput: true on the flow, or remove the key. '
    + 'os explain ai-tool-binding-input-unknown prints the rule.',
  reason:
    'A record whose binding.input named a key the action does not declare validated clean and then failed every '
    + 'call at the action door\'s param contract; on a flow the value was silently dropped, so the run never read '
    + 'it. Both are AI-authored records that validate and then fail the end user.',
  acceptanceCriteria:
    'os validate on a tool record bound to an action declaring params [subject] with binding.input { subjet: '
    + '\'x\' } reports one error, rule ai-tool-binding-input-unknown, path tools[0].binding.input.subjet, whose '
    + 'message names subject; with binding.input { subject: \'x\' } it is clean. A record bound to a flow whose '
    + 'only variable case_id is isInput, with binding.input { tally: 1 }, reports the same rule.',
  relevantWhen: { kind: 'stack-declares', keys: ['tools'] },
};
