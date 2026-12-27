// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #43647 — a flow that binds a variable under a name no `{{ }}` hole reads is
// refused at error as `flow-variable-name-unreadable` (@objectstack/lint). It
// narrows what the authoring doors accept; `FlowSchema` and the engine keep
// taking the name. Not converted: a new name, and every reader of the old one
// outside the flow, is the author's choice.
export const entry: SemanticMigration = {
  id: 'flow-variable-name-unreadable-refused',
  surface:
    'flows[]: a declared variable\'s name, an assignment node\'s target, a node\'s outputVariable / iteratorVariable / '
    + 'indexVariable / errorVariable, a screen node\'s idVariable or a screen field\'s name that a {{ }} hole cannot '
    + 'read, because it holds a space or a character other than A to Z, a to z, 0 to 9, _, $ or a dot between two parts '
    + '(金额, a b, a-b, a[0]), in a flow saved or published through the metadata doors or loaded by os validate / '
    + 'os build / os lint',
  replacement:
    'Rename the variable to letters, digits and _, for example total_amount, and in the same change update everything '
    + 'that reads or sets the old name: {{ }} holes, conditions and CEL values (vars["金额"]), script functions that read '
    + 'variables, the inputs a caller or a subflow / map step passes, and the outputs they read. Let runs that are '
    + 'paused in the flow finish first: they hold the old name. Try the rename as a draft first: once it is published, a '
    + 'version of the flow that holds the old name can no longer be restored.',
  reason:
    'A text slot refuses a hole that is not a path of such characters, so a variable named otherwise saved and '
    + 'published and no text could ever read it; the author met the refusal at the text, not at the name. The name is '
    + 'refused where it is written instead, at error as `flow-variable-name-unreadable` (422 INVALID_METADATA at the '
    + 'save and publish doors). An expression reads such a name as vars["…"], so a stored flow may depend on it: it '
    + 'still loads, runs and resumes, and a save or publish that replaces a live flow reports the names that flow '
    + 'already binds as warnings. A name the live flow does not bind is refused there, one it bound before a published '
    + 'rename included, so a rollback to a version that holds it is refused too. `os validate` / `os build` / `os lint` '
    + 'have no live flow to compare with, so they refuse every such name.',
  acceptanceCriteria:
    'os validate reports no `flow-variable-name-unreadable` finding, and a run of each renamed flow shows the value in '
    + 'every text, condition and output that read the old name.',
  relevantWhen: { kind: 'stack-declares', keys: ['flows'] },
};
