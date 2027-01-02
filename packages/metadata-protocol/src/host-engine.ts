// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { IDataEngine, IObjectQLEngine } from '@objectstack/core';
import type { RecordLock } from '@objectstack/spec/api';
import type { StoredExpressionFillCapture } from './protocol-stored-expression-fill.js';
import type { PublishedColumnChanges } from './protocol-registry-hydration.js';
import type { ObjectStorage } from './protocol-storage-left-notice.js';

/**
 * The engine surface the metadata protocol needs from its host (ADR-0076).
 *
 * The protocol uses the data engine purely as storage + a schema registry; it
 * is injected a concrete engine at runtime (today `@objectstack/objectql`'s
 * `ObjectQL`). Typing against this interface — instead of the concrete class —
 * is what lets `@objectstack/metadata-protocol` avoid a dependency on
 * `@objectstack/objectql` (which would otherwise form a cycle, since the
 * ObjectQL plugin constructs the protocol).
 */
export interface MetadataHostEngine extends IDataEngine {
  /** Schema registry (listItems/getItem/registerItem/getObject/registerObject/installPackage/...). */
  registry: any;
  /** DDL: create/sync the physical table for an object schema. */
  syncObjectSchema(...args: any[]): Promise<any>;
  /**
   * [#32590] The publish's column half (`@objectstack/objectql`'s
   * `applyPublishedColumnChanges`): after {@link syncObjectSchema}, bring an
   * existing table's columns to the published declaration where that cannot
   * lose data, and answer what was applied and what was not. Declared
   * explicitly for the reason `transaction` is; optional because a host may be
   * a test double or a metadata-only store, and degrading means the sync stays
   * the additive one it always was.
   */
  applyPublishedColumnChanges?(objectName: string): Promise<PublishedColumnChanges | undefined>;
  /**
   * [#48252] Where an object's records are, asked while the object is registered; what it answers is
   * {@link dropObjectSchema}'s second argument. Declared explicitly for the reason `transaction` is;
   * optional because a host may be a test double or a metadata-only store: the drop then goes by the name alone.
   */
  objectStorageOf?(objectName: string, stored?: unknown): ObjectStorage;
  /** DDL: drop the physical table for an object schema. Rejects when it could not be dropped. */
  dropObjectSchema(...args: any[]): Promise<any>;
  /**
   * ObjectQL's ambient transaction (ADR-0034), typed off the `objectql` slot
   * contract (ADR-0119 D1) so this narrow host surface cannot drift from the
   * real signature. Declared explicitly because an explicit member beats the
   * index signature below — structurally `[key: string]: any` would type it
   * `any` and hide exactly the mistakes this contract exists to catch.
   *
   * Optional HERE, unlike on `IObjectQLEngine` where it is required: a host may
   * be a test double or a metadata-only store. Callers keep their runtime
   * probes and must say what degrading means at their seam — a caller that
   * cannot lose atomicity silently fails closed (see `batchData`, ADR-0119 D4).
   */
  transaction?: IObjectQLEngine['transaction'];
  /**
   * The engine's `internal: true` evaluate refusal (`QueryEvaluationGate` on the
   * `objectql` slot contract), which the data door asks before the engine reads
   * anything (`assertNoInternalFieldEvaluated` on the protocol). Typed off the
   * slot contract for the reason `transaction` is; optional HERE for the same
   * reason too. Degrading means judging no field at the door: the flag is the
   * engine's to honour, and an engine without the gate does not withhold the
   * column from its rows either. The door's relation-target exposure question
   * does not degrade: it is asked at every hop either way.
   */
  assertNoInternalFieldEvaluated?: IObjectQLEngine['assertNoInternalFieldEvaluated'];
  /**
   * Why the engine does not compute a roll-up, or `undefined`
   * (`@objectstack/objectql`'s `summary-read-guard.ts`), with `declared` in
   * place of what is registered. Declared explicitly for the reason
   * `transaction` is; optional because a host may be a test double or a
   * metadata-only store, which computes none: see `summaryReadSaveRefusal`.
   */
  summaryReadRefusal?(parent: string, field: string, operations: unknown, declared?: ReadonlyMap<string, unknown>):
    { readonly key: 'relationshipField' | 'field' | 'filter'; readonly object: string; readonly field?: string; readonly withheld?: boolean; readonly message: string } | undefined;
  /**
   * [#32527] The engine's capture of an object's stored computed fields
   * before a door makes a change to it live, and the fill that change owes
   * (`@objectstack/objectql`'s `captureStoredExpressions`). Declared
   * explicitly for the reason `transaction` is; optional because a host may
   * be a test double or a metadata-only store, and degrading means no fill:
   * see `protocol-stored-expression-fill.ts`.
   */
  captureStoredExpressions?(object: string): StoredExpressionFillCapture;
  /**
   * [#33795] The engine's roll-up batch scope, typed off the `objectql` slot
   * contract for the reason `transaction` is, and optional there as here by
   * ruling 6922040858. The bulk update doors (`runUpdateManyLoop`, and the
   * update arm of `runBatchDataLoop`) run their per-row loop inside it, so a
   * batch recomputes its parents' summaries once. Degrading means today's
   * per-row recompute: the same values, more statements.
   */
  deferSummaryRecompute?: IObjectQLEngine['deferSummaryRecompute'];
  /**
   * [ADR-0171] The runners of the hook and action bodies that were written in
   * the environment, typed off the `objectql` slot contract for the reason
   * `transaction` is. `GET /meta/types` says from them whether such a body
   * runs. Optional because a host may be a test double or a metadata-only
   * store, and degrading means the listing does not say.
   */
  getDefaultBodyRunner?: IObjectQLEngine['getDefaultBodyRunner'];
  getDefaultActionRunner?: IObjectQLEngine['getDefaultActionRunner'];
  // Protocol accesses additional engine members structurally; keep it permissive
  // for this relocation (behavior unchanged — the concrete engine is injected).
  /**
   * [ADR-0162 D9] The one lock read the data layer owns (`@objectstack/objectql`
   * `ObjectQL#getRecordLock`), as the caller in `options.context`. Declared
   * explicitly for the reason `transaction` is; optional because a host may be a
   * test double or a metadata-only store, and degrading means the data door
   * answers `501`, never "unlocked".
   */
  getRecordLock?(object: string, recordId: string, options?: { context?: any }): Promise<RecordLock | null>;
  /** [ADR-0162 D9] The page form of {@link getRecordLock}: entry `i` answers `recordIds[i]`. */
  getRecordLocks?(object: string, recordIds: readonly string[], options?: { context?: any }): Promise<Array<RecordLock | null>>;
  [key: string]: any;
}
