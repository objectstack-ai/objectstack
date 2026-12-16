// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// An accept-set narrowing in two places. The UPDATE write (by id and bulk): a
// `state_machine` rule that declares no `initialStates` refuses emptying a set
// state, even where its transitions list the empty value. And the publish
// check: `state-machine-no-initial-states` now also refuses such a machine
// that lists the empty value as a target, whatever its `events`. No D2
// conversion: which states a record may be set to again once emptied is a
// fact only the author holds. No `relevantWhen`: the runtime half is a
// deployment's record writes, which no question over the stack can prove
// absent.
export const entry: SemanticMigration = {
  id: 'state-machine-clear-needs-initial-states',
  surface:
    'objects[].validations[] and objectExtensions[].validations[]: an active state_machine rule that declares no '
    + 'initialStates (or an empty list), as the server enforces it on an update by id or a bulk update; and such a '
    + 'rule whose transitions list the empty value \'\' as a target, as os validate and the metadata publish door '
    + 'judge it, whatever its events',
  replacement:
    'Declare initialStates on a machine whose state may be cleared: list the states a record may be created in '
    + 'and set to again once its state is empty. A machine without initialStates refuses an update that empties a '
    + 'set state (null, the empty string, or a present undefined) with invalid_transition (constraint to: \'\'), '
    + 'even where the transitions list \'\'; a state already empty may still be set. Or remove \'\' from the '
    + 'transitions when the state is not meant to be cleared.',
  reason:
    'A machine judges the state set onto an empty one against initialStates; with none declared it had nothing to '
    + 'judge that write by. The server now keeps a set state set unless the machine declares how a record enters '
    + 'it again, and the publish check reports a machine that lists \'\' without initialStates, since that '
    + 'transition can no longer land. A machine that declares initialStates is unchanged. Seed replay and the '
    + 'system historical import stay exempt. Not convertible: the entry states are the author\'s call. ADR-0087.',
  acceptanceCriteria:
    'os validate reports no state-machine-no-initial-states finding. Run each update a client or automation makes '
    + 'that clears the state field of a record, and confirm none is refused with invalid_transition to \'\'.',
};
