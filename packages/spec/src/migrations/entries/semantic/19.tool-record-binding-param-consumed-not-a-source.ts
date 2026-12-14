// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// [ADR-0109 amendment, "What `input` does not name"; objectstack#40658] The
// tool-record binding rule's unsourced-input check
// (`tool-record-binding-target-checked`, and at publish
// `tool-record-binding-judged-at-publish`) no longer counts a declared
// parameter that a `{ param }` entry of `binding.input` already consumes as
// the source of the action input of its own name. The tool-record door
// (`mapToolRecordInput`, `@objectstack/runtime`) has always passed such a
// parameter only under that entry's key, never a second time under its own
// name, so the input reached the action as no value and its param contract
// refused every call. A narrowing of the rule, not of any key: `ToolSchema` is
// unchanged, so no tombstone and no D2 conversion. A record already published
// keeps being read; only its next publish is judged. This entry qualifies the
// "parameter of the same name" source both entries named above describe.
//
// Who it reaches: a project or environment that authors a tool record. This
// repo's examples and hotcrm author none.
export const entry: SemanticMigration = {
  id: 'tool-record-binding-param-consumed-not-a-source',
  surface:
    'ai.tool.binding judged by os validate, os lint, os build and at publish: a required input of the bound action '
    + 'whose only candidate source is a parameter of the same name under parameters.properties that a { param } '
    + 'entry of binding.input already maps under another key is refused at error (ai-tool-binding-input-unsourced); '
    + 'a publish answers 422 INVALID_METADATA. The door passes a mapped parameter only under that entry\'s key',
  replacement:
    'Give the input its own binding.input entry (for binding.input { reason: { param: \'note\' } } on an action '
    + 'requiring note, add note: { param: \'note\' }), or declare a separate parameter of the input\'s name that no '
    + '{ param } entry maps. os explain ai-tool-binding-input-unsourced prints the rule.',
  reason:
    'Such a record validated clean and then failed every call: the tool-record door never passes a parameter a '
    + '{ param } entry consumes under its own name, so the required input reached the action as no value and the '
    + 'action\'s param contract refused it.',
  acceptanceCriteria:
    'os validate on a tool record declaring parameters { subject } with binding.input { note: { param: \'subject\' } }, '
    + 'bound to an action whose params are subject (required) and note, reports one error, rule '
    + 'ai-tool-binding-input-unsourced, path tools[0].binding.input, whose message names subject; with '
    + 'binding.input { note: { param: \'subject\' }, subject: { param: \'subject\' } } it is clean.',
  relevantWhen: { kind: 'stack-declares', keys: ['tools'] },
};
