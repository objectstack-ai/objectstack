// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// [ADR-0109 amendment A4, A6, A8; "The `binding` shape"] A narrowing that rides
// protocol 19 with the key that answers it: `ToolSchema` gains `binding` (an
// `action` form with its `objectName`, and a `flow` form) and refuses an
// authored record without one, in the same change, so no release carries
// `binding` as an optional key. The same change refuses a record under a
// reserved tool name, a record-level `objectName` the action binding does not
// carry, and an `input` value that is an object or array constant. A
// semantic entry and not a D2 conversion: which action or flow a record
// should run is the author's judgement, and a bindingless record never ran,
// so deleting it is as correct as binding it — no chain can pick between the
// two. The platform's own boot-mirror records (`_provenance: 'platform'`)
// stand outside the rule by provenance.
export const entry: SemanticMigration = {
  id: 'tool-record-binding-required',
  surface:
    'ai.tool.binding: a tool record (an entry of stack.tools, a *.tool.ts file, a tool item saved in an '
    + 'environment) without a binding is refused at parse, at binding. The same parse refuses a record named '
    + 'like a platform tool, an MCP door tool or the action_ family; a record-level objectName that the '
    + 'action binding does not carry; and a binding.input value that is an object or array constant, or a '
    + '{ param } naming a parameter the record does not declare',
  replacement:
    'Add binding naming the action or flow of the record\'s own package the tool runs: '
    + '{ type: \'action\', objectName: \'OBJECT\', name: \'ACTION\' } for an object-bound action, '
    + '{ type: \'action\', name: \'ACTION\' } for a top-level one, or { type: \'flow\', name: \'FLOW\' }; or '
    + 'delete the record. binding.input maps each input of the target to a scalar constant, '
    + '{ param: \'NAME\' } (one of the record\'s own parameters) or { context: \'current_user\' }. '
    + 'Move a record-level objectName onto binding.objectName (or keep both equal). Rename a record whose '
    + 'name is reserved.',
  reason:
    'A tool record without a binding never ran: no executor loads a tool record that names no target. '
    + 'From protocol 19 a record is the recommended way to offer an action or flow to the in-product '
    + 'assistant, and it says which one in its binding, so a record without one is upgrade residue rather '
    + 'than a tool. Whether such a record should run something, and what, is its author\'s choice, so the '
    + 'chain does not add a binding or delete the record for you. Binding a record does not make it run '
    + 'yet: the tool-record door that resolves a binding ships after this change.',
  acceptanceCriteria:
    'Every tool record parses: each carries binding, its name is none of the platform\'s or the MCP door\'s '
    + 'tool names and does not start with action_, a record-level objectName equals binding.objectName on an '
    + 'action binding, and every { param } in binding.input names a key of parameters.properties. '
    + 'os validate on a stack whose one tool record has no binding exits 1, naming tools[0].binding and both '
    + 'forms; with binding: { type: \'flow\', name: \'FLOW\' } added it validates.',
  relevantWhen: { kind: 'stack-declares', keys: ['tools'] },
};
