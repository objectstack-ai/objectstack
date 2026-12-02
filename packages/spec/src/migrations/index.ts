// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Metadata migration chain + change manifest (ADR-0087 D3/D4) — public surface,
 * published as its own entry, `@objectstack/spec/migrations`, and deliberately NOT
 * re-exported from the package root (see the note in `../index.ts`).
 *
 * The permanent, replayable chain that carries metadata from the support floor
 * (`MIGRATION_SUPPORT_FLOOR`, below which `--from` refuses) to current in one
 * command (`objectstack migrate meta --from N`), and the machine-readable
 * `spec-changes.json` manifest every other release artifact is a projection
 * of. See {@link ./types} and {@link ./spec-changes} for rationale.
 */

export type {
  MigrationApplication,
  MigrationChainResult,
  MigrationHopResult,
  MigrationStep,
  MigrationTodo,
  SemanticMigration,
  SemanticRelevance,
  SemanticRelevanceKey,
  StackDeclaresRelevance,
} from './types.js';
export {
  MIGRATIONS_BY_MAJOR,
  MIGRATION_MAJORS,
  MIGRATION_SUPPORT_FLOOR,
  RETIRED_DEFS_BY_MAJOR,
  RETIRED_KEYS_BY_MAJOR,
} from './registry.js';
export {
  applyMetaMigrations,
  composeMigrationChain,
  MigrationFloorError,
} from './chain.js';
export {
  ownFieldRowsBesideModifyAll,
  type OwnFieldRowBesideModifyAll,
  type OwnFieldRowProtocol18Outcome,
  type OwnFieldRowProtocol19Outcome,
} from './own-field-rows-beside-modify-all.js';
export {
  composeReleaseChanges,
  composeSpecChanges,
  SpecChangesSchema,
  SpecConvertedSchema,
  SpecMigratedSchema,
  SpecSurfaceAddSchema,
  SpecReleaseChangesSchema,
  SpecReleaseSurfaceSchema,
  SpecSurfaceRemoveSchema,
  type PreviousReleaseRegistries,
  type ReleaseSurfaceDiff,
  type SpecChanges,
  type SpecConverted,
  type SpecMigrated,
  type SpecReleaseChanges,
  type SpecReleaseSurface,
  type SpecSurfaceAdd,
  type SpecSurfaceRemove,
  type SurfaceDiff,
} from './spec-changes.js';
