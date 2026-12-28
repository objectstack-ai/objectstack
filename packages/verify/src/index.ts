// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// @objectstack/verify — public API.
//
// Boot any ObjectStack app in-process and verify it through the real HTTP
// stack. Seven proof families, all app-agnostic (derived from your metadata),
// and one run of a flow the caller names:
//   - data fidelity   : runCrudVerification     — author → write → read → assert
//   - authorization   : runRlsProofs            — "you can't write what you can't read"
//   - value shape     : runReferenceShapeProofs — "a reference refuses a value that is not a record id"
//   - delete behaviour: runDeleteBehaviorProofs — "a declared deleteBehavior is what a delete does"
//   - unique scope    : runUniqueScopeProofs    — "a declared unique collides where its scope says"
//   - parent write    : runParentWriteReachProofs — "a detail write needs edit on its master (read, under writeRequiresMasterRead, or for the owner's edit under ownerMayEdit), and its own verb"
//   - dashboard window: runDashboardWindowProofs — "a dashboard's date picker counts the rows its window selects"
//   - flow run        : runFlowProof            — "this flow, run once, did what each node says"

export { bootStack, bootStackOnce } from './harness.js';
export type { VerifyStack, BootOptions } from './harness.js';

// The in-process handle on the booted stack (hotcrm#1579 step 5a): every
// `VerifyStack` carries it; these are its types and its one predicate.
export { isVerifyRefusal } from './handle.js';
export type {
  VerifyHandle,
  VerifyRefusal,
  AsUser,
  AsSystem,
  FlowRun,
  FlowRunRef,
  EngineRow,
  ObservedWrite,
  ObservedWriteOutcome,
  WriteObservation,
} from './handle.js';

export { deriveCrudCases, fillRelationalRefs } from './derive.js';
export type { CrudCase, DerivedAssert, AssertKind, RelationalRef } from './derive.js';

export { runCrudVerification, formatReport } from './verify.js';
export type { VerifyReport, ObjectVerifyResult } from './verify.js';
// #32141 — the boot's seed, judged: a dropped seed row counts in the verdict.
export {
  judgeSeedOutcome,
  readSeedOutcome,
  formatSeedReport,
  DEFAULT_SEED_SETTLE_TIMEOUT_MS,
} from './seed-outcome.js';
export type { SeedReport, SeedSourceReport, SeedStatus } from './seed-outcome.js';

export {
  runRlsProofs,
  formatRlsReport,
  provisionRlsProbePersona,
  provisionRlsPositionPersona,
  declaredPositionNames,
  rlsProbePermissionSet,
  rlsProbeSecurity,
  rlsPositionProbeEmail,
  RLS_PROBE_EMAIL,
} from './rls.js';
export type {
  RlsReport,
  RlsResult,
  RlsStatus,
  RlsSummary,
  RlsProbeDescriptor,
  RlsProbePersona,
  RlsPositionPersona,
  RlsPositionPersonaInput,
  RlsPositionRun,
  RlsPositionCoverage,
  RlsProofOptions,
} from './rls.js';

// ADR-0104 D1 — the reference-value shape family: every client-writable
// reference field refuses a value its declared stored shape refuses, asked of
// the engine through the REST door and the system door.
export {
  deriveReferenceShapeCases,
  referenceShapeProbeValue,
  runReferenceShapeProofs,
  formatReferenceShapeReport,
  REFERENCE_SHAPE_PROBE_ID,
} from './reference-shape.js';
export type {
  ReferenceShapeCase,
  ReferenceShapeDoor,
  ReferenceShapeOperation,
  ReferenceShapeProbeKind,
  ReferenceShapeProbeResult,
  ReferenceShapeFieldStatus,
  ReferenceShapeFieldResult,
  ReferenceShapeReport,
  ReferenceShapeProofOptions,
} from './reference-shape.js';

// The delete-behaviour family: every `deleteBehavior` a reference field
// declares is what a by-id delete of the referenced record does, asked of the
// engine through the REST door and the system door.
export {
  deriveDeleteBehaviorCases,
  runDeleteBehaviorProofs,
  formatDeleteBehaviorReport,
} from './delete-behavior.js';
export type {
  DeclaredDeleteBehavior,
  DeleteBehaviorCase,
  DeleteBehaviorDoor,
  DeleteBehaviorAnswer,
  DeleteBehaviorProbeResult,
  DeleteBehaviorFieldStatus,
  DeleteBehaviorFieldResult,
  DeleteBehaviorReport,
  DeleteBehaviorProofOptions,
} from './delete-behavior.js';

// ADR-0120 D1 — the unique-scope family: every field a stack declares `unique`
// collides as its declared scope says (within one organization; across two
// only for `'global'` or an object with no organization column), asked of the
// engine through the REST door and the system door.
export {
  deriveUniqueScopeCases,
  runUniqueScopeProofs,
  formatUniqueScopeReport,
} from './unique-scope.js';
export type {
  DeclaredUniqueScope,
  UniqueScopeCase,
  UniqueScopeDoor,
  UniqueScopeLeg,
  UniqueScopeOperation,
  UniqueScopeAnswer,
  UniqueScopeProbeResult,
  UniqueScopeFieldStatus,
  UniqueScopeFieldResult,
  UniqueScopeReport,
  UniqueScopeProofOptions,
} from './unique-scope.js';

// ADR-0055 §3 — the parent-derived write reach family: for every object a
// stack declares `controlled_by_parent`, a principal's edit, delete or create
// of a detail is admitted exactly when it holds that verb on the detail's
// object AND can edit the master — or read it, where the detail declares
// `writeRequiresMasterRead`, and for the owner's edit of a record where it
// declares `ownerMayEdit` — (measured, never re-derived), asked of the
// engine's own write as the persona, signed in: verifier and declared-position
// personas, plus one that cannot read the root master where a detail declares
// either key.
export {
  deriveParentWriteReachCases,
  runParentWriteReachProofs,
  formatParentWriteReachReport,
  parentWriteReachSecurity,
} from './parent-write-reach.js';
export type {
  ParentWriteReachHop,
  ParentWriteReachCase,
  ParentWriteReachVerb,
  ParentWriteReachOwner,
  ParentWriteReachAnswer,
  ParentWriteReachProbeResult,
  ParentWriteReachReach,
  ParentWriteReachObjectStatus,
  ParentWriteReachObjectResult,
  ParentWriteReachPersona,
  ParentWriteReachReport,
} from './parent-write-reach.js';

// The dashboard date-window family: every widget a dashboard's `dateRange`
// binds counts, under each preset of the picker, the rows that window selects
// — the window read from the spec (`filterBindings`, the preset macro
// windows), asked of the dataset door as the signed-in principal, and compared
// with fixture rows written on known days.
export {
  deriveDashboardWindowCases,
  runDashboardWindowProofs,
  formatDashboardWindowReport,
} from './dashboard-window.js';
export type {
  DashboardWindowExclusion,
  DashboardWindowMeasureCase,
  DashboardWindowCase,
  DashboardWindowDashboard,
  DashboardWindowPreset,
  DashboardWindowAnswer,
  DashboardWindowPresetProbe,
  DashboardWindowMeasureResult,
  DashboardWindowWidgetStatus,
  DashboardWindowWidgetResult,
  DashboardWindowReport,
} from './dashboard-window.js';

// The local flow run: one flow, run once against the booted ephemeral stack
// the way production starts it, reported node by node with the first failure
// and what it wrote; every write outside the ephemeral stack is refused.
export { runFlowProof, formatFlowRunReport } from './flow-run.js';
export type {
  FlowRunRequest,
  FlowRunVerdict,
  FlowRunStart,
  FlowRunStep,
  FlowRunWrite,
  FlowRunFailureKind,
  FlowRunFailure,
  FlowRunTrigger,
  FlowRunReport,
} from './flow-run.js';

// One run of one hook, action or job through the door the server has for it,
// on a boot of its own (`os run`).
export { runItem } from './item-run.js';
export type { ItemRunRequest, ItemRunReport } from './item-run.js';

// ADR-0060 — reusable conformance-ledger helper (static complement to the
// runtime harness): classify every declarable property, fail closed on drift.
export { checkLedger } from './conformance.js';
export type {
  ConformanceRow,
  ConformanceState,
  CheckLedgerOptions,
  ProofAttributionOptions,
} from './conformance.js';

// Driver read-coercion conformance: a stored value must read back as its
// declared type on every driver (the case_escalation `1 != true` invariant).
// Driver-agnostic — any driver, including out-of-tree ones, runs the same check.
export { checkReadCoercion } from './read-coercion.js';
export type { CoercibleDriver, ReadCoercionOptions } from './read-coercion.js';

// Date-bucket parity conformance: a granularity a driver ADVERTISES must bucket
// identically whether the engine pushes it down as SQL or falls back to
// `applyInMemoryAggregation`. The seam #3773 crossed silently.
export { checkDateBucketParity } from './date-bucket-parity.js';
export type { BucketableDriver, DateBucketParityOptions } from './date-bucket-parity.js';
