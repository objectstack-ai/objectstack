// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// #38150 (ADR-0084 amendment of 2026-11-26, "Loose items stay where they are,
// and one door moves them"): `POST /packages/:id/adopt-orphans` and the
// client's `packages.adoptOrphans` are retired, so the response def they
// answered with leaves with them. The move door, `POST /packages/:id/move-in`
// (`MoveIntoPackageResponse`, `packages.moveIn`), moves an explicit selection
// in its place. A response shape, never authored metadata: nothing stored
// carries it, so no stored body needs a conversion.
export const entry = 'api/ReassignOrphanedMetadataResponse';
