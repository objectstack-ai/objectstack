// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #38150 (ADR-0084 amendment of 2026-11-26, "Loose items stay where they are,
// and one door moves them") — a runtime-door retirement with no authorable
// key: the all-at-once adoption of every loose item is gone, and the move door
// takes an explicit selection in its place. Registered because a caller that
// ran the old door is answered 404 now, and must be told where the move went.
export const entry: SemanticMigration = {
  id: 'packages-adopt-orphans-door-retired',
  surface:
    'POST /api/v1/packages/:id/adopt-orphans on the runtime dispatcher, the client\'s '
    + '`packages.adoptOrphans(id)`, the protocol\'s `reassignOrphanedMetadata`, and the '
    + '`ReassignOrphanedMetadataResponseSchema` response def of `@objectstack/spec/api`',
  replacement:
    'POST /api/v1/packages/:id/move-in with `{ items: [{ type, name, member? }], dryRun? }` '
    + '(`client.packages.moveIn(id, { items })`, `moveIntoPackage`, `MoveIntoPackageResponseSchema`): '
    + 'name the loose items to move. To move every loose item, list them (the loose rows are the '
    + 'package-less ones) and pass them all; each is judged by the save door, and the move is whole or nothing',
  reason:
    'ADR-0084\'s amendment of 2026-11-26: a loose item stays where it is unless an author moves it. '
    + 'The old door rebound every package-less row of the environment with a bare storage update and '
    + 'asked none of the save door\'s questions, so it could adopt into a package nothing installed, '
    + 'adopt an object its target\'s namespace prefix refuses, and leave the runtime serving the old '
    + 'address until a restart (#37468).',
  acceptanceCriteria:
    'On a booted stack, POST /api/v1/packages/<an installed writable package>/adopt-orphans answers '
    + '404 and every loose row stays loose; POST /api/v1/packages/<same>/move-in naming a loose flow '
    + 'moves it into the package, read at the package\'s address with no restart.',
};
