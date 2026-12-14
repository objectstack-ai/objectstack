// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// An accept-set narrowing of the UPDATE write (by id and bulk): a
// `state_machine` rule that declares `initialStates` judges the first state
// written onto an empty stored state as an entry, as it judges a create. No D2
// conversion and no metadata to rewrite. No `relevantWhen`: the surface is a
// deployment's record writes, which no question over the stack can prove
// absent.
export const entry: SemanticMigration = {
  id: 'state-machine-entry-onto-an-empty-state',
  surface:
    'objects[].validations[] and objectExtensions[].validations[]: a state_machine rule that declares '
    + 'initialStates, as the server enforces it on an update by id or a bulk update',
  replacement:
    'Nothing to rewrite in metadata. On update, the first state written onto an empty stored state (absent, null or '
    + 'the empty string) is an entry and must be in initialStates when the rule declares them, refused otherwise '
    + 'with invalid_initial_state (its constraint.allowed lists the initial states); the declared transitions still '
    + 'apply. Write one of the initial states first, or list the state among initialStates when it is a legitimate '
    + 'entry.',
  reason:
    'initialStates declares how a record enters the machine. Until now that was judged on create alone; the server '
    + 'now judges every entry the same way, so a record whose state is empty enters the machine only through a '
    + 'declared initial state. A rule without initialStates is unchanged. Not convertible: whether a state is a '
    + 'legitimate entry is a fact only the author holds. ADR-0087.',
  acceptanceCriteria:
    'Run each update a client or automation makes that sets the state field of a record whose state is empty, and '
    + 'confirm none is refused with invalid_initial_state.',
};
