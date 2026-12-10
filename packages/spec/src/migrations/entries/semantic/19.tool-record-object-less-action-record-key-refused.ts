// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// [ADR-0109 amendment, the M2 lint row] The tool-record binding rule
// (`tool-record-binding-input-key-checked`) admitted the dispatcher built-ins
// `recordId` and `_selectedIds` on every action. The action door refuses both
// on an action bound to no object, before its param contract
// (`objectLessActionRecordKeyFailure`, `@objectstack/runtime`), so the rule now
// refuses them there too. A narrowing of the rule, not of any key: `ToolSchema`
// is unchanged, so no tombstone and no D2 conversion. A record already
// published keeps being read; only its next publish is judged.
//
// Who it reaches: a project or environment that authors a tool record bound
// to a top-level action. This repo's examples and hotcrm author none.
export const entry: SemanticMigration = {
  id: 'tool-record-object-less-action-record-key-refused',
  surface:
    'ai.tool.binding.input keys recordId and _selectedIds on a binding of an action bound to no object (a '
    + 'top-level action, or one whose owner key is global or *), judged by os validate, os lint, os build and at '
    + 'publish: refused at error (ai-tool-binding-input-unknown), a publish answering 422 INVALID_METADATA, unless '
    + 'the record fixes the key to null or an empty string. objectName stays admitted',
  replacement:
    'Remove the key, or bind an action declared on the records\' object (binding.objectName) to act on records. '
    + 'os explain ai-tool-binding-input-unknown prints the rule.',
  reason:
    'The rule admitted both record keys on every action as dispatcher built-ins, so a record binding a top-level '
    + 'action with recordId or _selectedIds validated clean and published, and the action door then refused every '
    + 'call that carried the key with 400: an action bound to no object accepts no record.',
  acceptanceCriteria:
    'os validate on a tool record bound to a top-level action with binding.input { recordId: { param: \'id\' } } '
    + 'reports one error, rule ai-tool-binding-input-unknown, path tools[0].binding.input.recordId, and the same '
    + 'for _selectedIds; the same keys on a binding of an object-bound action (binding.objectName set) are clean.',
  relevantWhen: { kind: 'stack-declares', keys: ['tools'] },
};
