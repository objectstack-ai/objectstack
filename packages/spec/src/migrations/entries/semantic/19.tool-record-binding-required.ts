// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// [ADR-0109 amendment A4, A6, A8; "The `binding` shape"] A narrowing that rides
// protocol 19 with the key that answers it: `ToolSchema` gains `binding` (an
// `action` form with its `objectName`, and a `flow` form) and refuses an
// authored record without one, in the same change, so no release carries
// `binding` as an optional key. The same change refuses a record under a
// reserved tool name, a record-level `objectName` the action binding does not
// carry, and an `input` value that is an object or array constant; and, from
// the change that adds the policy fields ("Policy fields, and the day each is
// enforced"), a record whose binding is of type `flow` without `effect`, since
// a flow states no effect of its own. A semantic entry and not a D2
// conversion: which action or flow a record should run is the author's
// judgement, and a bindingless record never ran, so deleting it is as correct
// as binding it — no chain can pick between the two; likewise whether a flow
// can change anything is the author's to say, and no chain can read it off
// the flow. The platform's own records (`_provenance: 'platform'`, stamped
// only by the metadata service's platform registration) stand outside the
// rule by provenance; the stack parse refuses that stamp on an authored record.
//
// Who writes tool records, and so who this narrowing reaches: hotcrm and this
// repo's examples author none. Cloud's AI Studio does, as platform code: its
// `service-ai-studio` tool modules (`src/tools/` describe-object,
// list-objects, open-record, record-history, record-write (two), ask-which)
// build seven definitions through `defineTool` at module top level, with no
// binding and mostly under reserved names, so each throws on import once
// cloud takes this change; and its boot mirror registers them without the platform origin, so
// no code stamps them today. Their fix is cloud's (cloud#5610): build the
// platform's definitions as plain objects rather than through `defineTool`,
// register the mirror with `{ origin: 'platform' }`, and re-register or
// migrate the unstamped rows already stored. Cloud's pin bump to this change
// waits on that card.
export const entry: SemanticMigration = {
  id: 'tool-record-binding-required',
  surface:
    'ai.tool.binding: a tool record (an entry of stack.tools, a *.tool.ts file, a defineTool call, a tool item '
    + 'saved in an environment) without a binding is refused at parse, at binding. The same parse refuses a record named '
    + 'like a platform tool, an MCP door tool or the action_ family; a record-level objectName that the '
    + 'action binding does not carry; and a binding.input value that is an object or array constant, or a '
    + '{ param } naming a parameter the record does not declare. A record whose binding is of type flow and that '
    + 'carries no effect is refused at effect. A stack also refuses a tool record that carries '
    + '_provenance: \'platform\', at that key: only the metadata service\'s platform registration writes it',
  replacement:
    'Add binding naming the action or flow of the record\'s own package the tool runs: '
    + '{ type: \'action\', objectName: \'OBJECT\', name: \'ACTION\' } for an object-bound action, '
    + '{ type: \'action\', name: \'ACTION\' } for a top-level one, or { type: \'flow\', name: \'FLOW\' }; or '
    + 'delete the record. On a flow binding add effect: \'write\' when the flow can change anything (every call '
    + 'waits for the asking person\'s confirmation) or effect: \'read\' when it only reads. '
    + 'binding.input maps each input of the target to a scalar constant, '
    + '{ param: \'NAME\' } (one of the record\'s own parameters) or { context: \'current_user\' }. '
    + 'Move a record-level objectName onto binding.objectName (or keep both equal). Rename a record whose '
    + 'name is reserved. Remove _provenance from a tool record in a stack. defineTool builds an authored '
    + 'record and applies every rule: a definition that is not one is not built through it.',
  reason:
    'A tool record without a binding never ran: no executor loads a tool record that names no target. '
    + 'A record says which action or flow it stands for in its binding; a record without one is upgrade '
    + 'residue. Whether such a record should run something, and what, is its author\'s choice, so the '
    + 'chain does not add a binding or delete the record for you. Binding a record does not make it run '
    + 'yet: the tool-record door that resolves a binding has landed, but no host calls it until the cloud '
    + 'registration ships. A flow states no effect of '
    + 'its own, so a flow-bound record says whether a call can change anything; the chain cannot tell a '
    + 'reading flow from a writing one, so it does not pick effect for you.',
  acceptanceCriteria:
    'Every tool record parses: each carries binding, its name is none of the platform\'s or the MCP door\'s '
    + 'tool names and does not start with action_, a record-level objectName equals binding.objectName on an '
    + 'action binding, every { param } in binding.input names a key of parameters.properties, and every record '
    + 'whose binding is of type flow carries effect: \'read\' or \'write\'. '
    + 'os validate on a stack whose one tool record has no binding exits 1, naming tools[0].binding and both '
    + 'forms; with binding: { type: \'flow\', name: \'FLOW\' } added it exits 1 naming tools[0].effect; with '
    + 'effect: \'write\' added as well it validates.',
  relevantWhen: { kind: 'stack-declares', keys: ['tools'] },
};
