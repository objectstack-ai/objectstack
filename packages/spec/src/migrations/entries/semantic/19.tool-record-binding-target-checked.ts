// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// [ADR-0109 amendment, the M2 lint row of "Who enforces what, by milestone";
// A1, A8, A9] A narrowing of three doors, not of any key: `os validate`,
// `os lint` and `os build` judge a tool record's `binding` against its target
// (rule family `ai-tool-binding-*` in `@objectstack/lint`) and refuse, at
// error, a binding whose target the record's package does not declare, a
// target another package of the artifact declares (a record binds its own
// package's targets; a record in an app's pair also its base app's), an
// `action` target with no headless invocation path, and an input the bound
// action requires that the record gives no source. `ToolSchema` is unchanged,
// so no tombstone and no D2 conversion: which target a record should bind is
// its author's judgement. It rides protocol 19 with the binding it reads
// (`tool-record-binding-required`), which is not GA as this lands.
//
// Who it reaches: hotcrm and this repo's examples author no tool record, and
// cloud's AI Studio builds its definitions as platform code, not through a
// stack these commands judge.
export const entry: SemanticMigration = {
  id: 'tool-record-binding-target-checked',
  surface:
    'ai.tool.binding judged against its target by os validate, os lint and os build, at error: a binding naming an '
    + 'action or flow the record\'s package does not declare (rule ai-tool-binding-target-unknown; a binding with '
    + 'no objectName names a top-level action only, never an object-bound one of that name), a target another '
    + 'package of the artifact declares (ai-tool-binding-target-out-of-reach), an action the server cannot run '
    + 'headlessly, such as a url, modal or form action or an api action on another origin '
    + '(ai-tool-binding-not-headless), and an input the bound action requires with no source in the record '
    + '(ai-tool-binding-input-unsourced). A record that fixes an input of an action that also declares ai.exposed '
    + 'is warned (ai-tool-binding-mcp-unnarrowed)',
  replacement:
    'Bind an action or flow the record\'s own package declares, or, for a record in an app\'s pair, one its base '
    + 'app declares: { type: \'action\', objectName: \'OBJECT\', name: \'ACTION\' } for an object-bound action, '
    + '{ type: \'action\', name: \'ACTION\' } for a top-level one. Bind an action the server runs (a script action '
    + 'with a target or body, a flow action with a target, a same-origin api action, operation: \'update\'), or the '
    + 'flow behind a UI action. Give each required input of the action a source: a binding.input entry (a scalar '
    + 'constant, { param: \'NAME\' } or { context: \'current_user\' }) or a parameter of the same name under '
    + 'parameters.properties that no { param } entry maps. Each refusal names the fix; os explain RULE prints the rule in full.',
  reason:
    'The tool-record door refuses each of these bindings on every call: it runs only its own package\'s targets, '
    + 'it forwards an action through the action door with that door\'s headless checks in force, and an input with '
    + 'no source reaches the action as no value, which its param contract refuses. A record bound that way is '
    + 'offered to the assistant and fails whenever it is used, so the author is told at authoring. The target a '
    + 'record should bind is the author\'s choice, so the chain does not rewrite a binding.',
  acceptanceCriteria:
    'os validate on a stack whose one tool record binds { type: \'action\', name: \'open_case\' } while open_case '
    + 'is declared only on object support_case exits 1 with one error, rule ai-tool-binding-target-unknown at '
    + 'tools[0].binding.name, whose fix names objectName: \'support_case\'; with objectName: \'support_case\' added '
    + 'and every required param of the action mapped in binding.input, it validates.',
  relevantWhen: { kind: 'stack-declares', keys: ['tools'] },
};
