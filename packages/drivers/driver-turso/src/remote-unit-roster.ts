// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SqlDriver } from '@objectstack/driver-sql';

/**
 * [#44244] What each public member of the driver answers when it is handed a
 * short transaction, on the remote face:
 *
 *  - `in`: it runs in the transaction, and sends nothing outside it.
 *  - `ends`: it commits or rolls back the transaction.
 *  - `refused`: it is refused in a short transaction, and works without one.
 *  - `never`: the remote face refuses it, with a transaction or without.
 *  - `no-handle`: it takes no handle. It runs on the root connection, so one
 *    that writes waits for the lock like any other writer.
 *  - `sends-nothing`: it reaches no database.
 */
export type RemoteUnitAnswer = 'in' | 'ends' | 'refused' | 'never' | 'no-handle' | 'sends-nothing';

/**
 * The second table beside `REMOTE_FACE_ANSWERS`. A member that `SqlDriver`
 * gains fails the type check until it has an answer here as well.
 * `remote-unit-driver.test.ts` holds each row to the code.
 */
export const REMOTE_UNIT_ANSWERS = {
  find: 'in',
  findOne: 'in',
  count: 'in',
  aggregate: 'in',
  distinct: 'in',
  create: 'in',
  update: 'in',
  incrementById: 'in',
  upsert: 'in',
  delete: 'in',
  // One request per row outside a transaction; inside one, all rows or none.
  bulkCreate: 'in',
  bulkUpdate: 'in',
  bulkDelete: 'in',
  updateMany: 'in',
  deleteMany: 'in',
  issueAutonumbers: 'in',
  databaseMakesKey: 'in',
  makeKeys: 'in',
  listPhysicalColumns: 'in',
  // Statements on rows. Schema work and transaction control are refused (`runsInUnit`).
  execute: 'in',

  commit: 'ends',
  rollback: 'ends',
  commitTransaction: 'ends',
  rollbackTransaction: 'ends',

  // DDL: what the driver remembers about the schema would outlive a rollback.
  syncSchema: 'refused',
  syncSchemasBatch: 'refused',
  dropTable: 'refused',
  reclaimSpace: 'refused',

  beginTransaction: 'never',
  getKnex: 'never',
  findWithWindowFunctions: 'never',
  analyzeQuery: 'never',
  explain: 'never',
  introspectSchema: 'never',
  rotateShards: 'never',
  planMediaColumnMove: 'never',
  reverseDeclaredRenames: 'never',
  retireIndexesNamedForOldKeys: 'never',
  setDeferredDdl: 'never',

  connect: 'no-handle',
  disconnect: 'no-handle',
  checkHealth: 'no-handle',
  initObjects: 'no-handle',
  detectManagedDrift: 'no-handle',
  upcomingUniqueConflicts: 'no-handle',
  applyMigrationEntries: 'no-handle',
  applyPublishedColumnChanges: 'no-handle',
  relaxDeclaredNotNull: 'no-handle',
  planDeclaredRenames: 'no-handle',
  carryDeclaredRenames: 'no-handle',
  flushDeferredSchemaDdl: 'no-handle',

  // Names, declarations, registries and pure functions.
  name: 'sends-nothing',
  version: 'sends-nothing',
  supports: 'sends-nothing',
  supportsRotation: 'sends-nothing',
  registerExternalObject: 'sends-nothing',
  registerObjectMetadata: 'sends-nothing',
  adoptRotationShards: 'sends-nothing',
  schemaDdlDeferred: 'sends-nothing',
  deferredSchemaObjectCount: 'sends-nothing',
  previewDeferredSchemaWork: 'sends-nothing',
  getSchemaSyncStats: 'sends-nothing',
  declaredRenameLimit: 'sends-nothing',
  setFileColumnsMovedResolver: 'sends-nothing',
  setTenantKeyCertifiedResolver: 'sends-nothing',
  sqliteOpenedEmptyInMemory: 'sends-nothing',
  dialectName: 'sends-nothing',
  textCollationForNewTables: 'sends-nothing',
  serverProduct: 'sends-nothing',
  serverWindowFunctions: 'sends-nothing',
  temporalFilterValue: 'sends-nothing',
  temporalFilterColumnSql: 'sends-nothing',
  dateBucketSql: 'sends-nothing',
  jsonColumnFieldClass: 'sends-nothing',
  // [#44795] Answers `undefined`: a face without row locks holds no row.
  rowHoldFor: 'sends-nothing',
  // [ADR-0172 D2] Answers `undefined`: a face that cannot skip a held row promises no lock.
  objectLockFor: 'sends-nothing',
} as const satisfies Record<keyof SqlDriver | 'syncSchemasBatch', RemoteUnitAnswer>;
