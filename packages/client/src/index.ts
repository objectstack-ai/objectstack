// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { QueryAST, SortNode, AggregationNode, DroppedFieldsEvent } from '@objectstack/spec/data';
// [#40029] The SDK's static VALUE imports from the protocol come from the
// zod-free `./browser-safe` entry, each the same object its home subpath
// serves: a value import from `/api`, `/data` or `/kernel` puts that whole
// schema graph and zod on the first load of every browser app built on this
// SDK. The realtime event schemas are the one static `/api` value import left
// (`realtime-api.ts` says why).
import { WELL_KNOWN_CAPABILITY_KEYS, isFilterAST } from '@objectstack/spec/browser-safe';
import type {
  BatchUpdateRequest,
  BatchUpdateResponse,
  GetRecordFieldAccessResponse,
  RecordLock,
  RecordHistoryResponse,
  GetRecordLocksResponse,
  RecordPageRequest,
  RecordPageResponse,
  CommentThreadsQueryRequest,
  CommentThreadsQueryResponse,
  // [#32200] The batch dataset-query answer `analytics.queryDatasetBatch`
  // resolves to the `data` of.
  DatasetQueryBatchResponse,
  AppMetadataBundleResponse,
  UpdateManyRequest,
  DeleteManyRequest,
  BatchOptions,
  MetadataCacheRequest,
  MetadataCacheResponse,
  StandardErrorCode,
  ErrorCategory,
  GetDiscoveryResponse,
  GetMetaTypesResponse,
  GetMetaItemsResponse,
  GetMetaItemResponse,
  SaveMetaItemResponse,
  // [#13023] The reset door's response contract. Both `meta.deleteItem`
  // declarations BIND this type rather than transcribing its members: a
  // hand-written member list is the exact defect this card removes (a local
  // declaration that drifts from the wire), and the card's own body
  // demonstrated the failure by attributing the IMPLEMENTATION's declared
  // return to this schema.
  DeleteMetaItemResponse,
  PublishMetaItemResponse,
  PublishPackageDraftsRequest,
  PublishPackageDraftsResponse,
  LoginRequest,
  SessionResponse,
  MePermissionsResponse,
  GetPresignedUrlRequest,
  PresignedUrlResponse,
  CompleteUploadRequest,
  FilePreviewUrlResponse,
  FileUploadResponse,
  InitiateChunkedUploadRequest,
  InitiateChunkedUploadResponse,
  UploadChunkResponse,
  CompleteChunkedUploadRequest,
  CompleteChunkedUploadResponse,
  UploadProgress,
  UploadScope,
  ListNotificationsResponse,
  MarkNotificationsReadResponse,
  MarkAllNotificationsReadResponse,
  RegisterDeviceRequest,
  RegisterDeviceResponse,
  UnregisterDeviceResponse,
  // The AI wire types (#3718). `Ai{Nlq,Suggest,Insights}{Request,Response}`
  // used to be here; they typed three endpoints nothing has ever mounted and
  // went with the methods that called them. These type the routes that exist.
  AiMessage,
  AiChatRequest,
  AiChatResponse,
  AiStreamChunk,
  AiCompleteRequest,
  AiModelsResponse,
  AiConversation,
  CreateAiConversationRequest,
  ListAiConversationsRequest,
  ListAiConversationsResponse,
  UpdateAiConversationRequest,
  AiAgentSummary,
  AiAgentsResponse,
  AiAgentChatRequest,
  AiPendingAction,
  ListAiPendingActionsRequest,
  ListAiPendingActionsResponse,
  ApproveAiPendingActionResponse,
  RejectAiPendingActionResponse,
  // The AI answer follow-up routes (`ai-answer.zod.ts`): saved questions, an
  // answer turned into an artifact, an answer's rating.
  ListAiSavedQuestionsResponse,
  CreateAiSavedQuestionRequest,
  CreateAiSavedQuestionResponse,
  RunAiSavedQuestionResponse,
  CreateAiAnswerArtifactRequest,
  CreateAiAnswerArtifactResponse,
  GetAiAnswerFeedbackResponse,
  SetAiAnswerFeedbackRequest,
  SetAiAnswerFeedbackResponse,
  GetLocalesResponse,
  GetTranslationsResponse,
  GetFieldLabelsResponse,
  RegisterRequest,
  WellKnownCapabilities,
  ApiRoutes,
  ImportRequest,
  ImportResponse,
  CreateImportJobRequest,
  CreateImportJobResponse,
  ImportJobProgress,
  ImportJobResults,
  ImportJobSummary,
  ListImportJobsRequest,
  ListImportJobsResponse,
  UndoImportJobResponse,
  CrossObjectBatchOperation,
  CrossObjectBatchRequest,
  CrossObjectBatchResponse,
  // [#11924] The GLOBAL cross-object search body — NOT the per-object
  // `SearchResult` in `@objectstack/spec/contracts` (the #8140 near-miss trap).
  SearchAllResponse,
  // [#12104 → #13079] The two analytics route response types whose `data`
  // member already transcribes the producer's declared return. Since #13079
  // the methods resolve to that `data` member (post-`unwrapResponse`), so the
  // annotations INDEX these envelope types — `AnalyticsMetadataResponse['data']`,
  // `AnalyticsSqlResponse['data']` — rather than re-declaring the payload: a
  // change to the route's declared `data` reaches the SDK with it, and no
  // payload type has to be declared in `packages/spec` for the SDK's sake.
  AnalyticsMetadataResponse,
  AnalyticsSqlResponse,
  // [#12038] The meta history/diagnostics and package lifecycle response
  // contracts, bound under the recorded ruling (1C/2C/3A/4A/5A). Each is the
  // PAYLOAD the route answers — the value after `unwrapResponse` strips the
  // dispatcher's `{ success, data }` envelope, and the whole bare body where
  // the REST server answers without one — so one type is true on both
  // surfaces (survey §8.1).
  GetPublishedMetaItemResponse,
  ListDraftsResponse,
  GetMetaDiagnosticsResponse,
  FindReferencesToMetaResponse,
  AuditMetaItemResponse,
  RollbackMetaItemResponse,
  DiffMetaItemResponse,
  // [#13523] The change-log body of `GET /meta/:type/:name/history`, the one
  // door of the family above whose declaration (#12005, PR #13521) landed
  // AFTER the ruling's bindings were written — so both of its exits carried a
  // pre-declaration spelling until now. Bound here on the same terms as its
  // `AuditMetaItemResponse` twin: the PAYLOAD, envelope-free.
  HistoryMetaItemResponse,
  PackagePublishResult,
  DiscardPackageDraftsResponse,
  ListPackageCommitsResponse,
  GetPackageCustomizationsResponse,
  RevertPackageCommitRequest,
  RevertPackageCommitResponse,
  RollbackToPackageCommitResponse,
  PackageExportManifest,
  PackageExportBundle,
  MoveIntoPackageRequest,
  MoveIntoPackageResponse,
  DuplicatePackageResponse,
  EnsureCustomizationPackageResponse,
  EnsureOrganizationCustomizationPackageResponse,
  CloneFlowRequest,
  CloneFlowResponse,
  // [#35928] The record-update preview's request and its payload.
  RecordUpdateStartsRequest,
  RecordUpdateStartsResponse,
  ConnectorSourceTrialRequest,
  ConnectorSourceTrialResponse,
  PurgeSyncedRowsRequest,
  PurgeSyncedRowsResponse,
  RunPullJobRequest,
  RunPullJobResponse,
  ValidateDataIssue,
} from '@objectstack/spec/api';
// [#17536] The element the two `/packages` READ doors are declared to serve.
// `ListInstalledPackagesResponseSchema.packages` is
// `z.array(InstalledPackageAtEitherStageSchema)` and
// `GetInstalledPackageResponseSchema.data` is that same schema
// (`spec/src/api/package-api-assembled.zod.ts`) — a union over the two manifest
// stages, authoring (`InstalledPackageSchema`) and assembled
// (`AssembledInstalledPackageSchema`), each a closed RUNTIME declaration. The
// client is a CONSUMER of that contract, so the widest value those doors are
// declared to answer is what they are declared to return here. ⚠️ What the
// published TYPE admits is wider than what the runtime parse accepts — the
// measurement, and what a caller does about it, are on `packages.list` below
// (#19324). The WRITE methods on the same object keep `InstalledPackage`:
// PR #17517 moved the read doors alone.
//
// Imported from `@objectstack/spec/api-assembled`, not `/api`: the declarations
// that embed the assembled package body left the browser-facing `/api` entry
// (#18576 ruling, letter B). A TYPE import — erased from this package's
// bundle, so the client links none of that tree.
import type { InstalledPackageAtEitherStage } from '@objectstack/spec/api-assembled';
import type {
  ApprovalRequestRow,
  ApprovalActionRow,
  ApprovalStatus,
  ApprovalDecisionResult,
  // [#8140] The service-contract return types this SDK relays verbatim. Each
  // one is the DECLARED return of the service method the route calls, and the
  // route serves it under at most one `{ success, data }` envelope that
  // `unwrapResponse` strips — so the annotation on the method and the value
  // the caller receives are one statement, not two.
  ApprovalRecallResult,
  ApprovalResubmitResult,
  ApprovalSendBackResult,
  AnalyticsResult,
  AudienceBindingSuggestion,
  AudienceBindingSuggestionSync,
  AutomationResult,
  CompanyCoverageAnswer,
  DelegableScope,
  EffectiveAccess,
  FlowRuntimeState,
  ScheduledWorkState,
  ImportObjectResult,
  ObjectDraft,
  PositionObjectAccess,
  AccessOverview,
  RecordShare,
  RemoteTable,
  SchemaValidationReport,
  ScreenSpec,
  SendEmailResult,
  ShareLink,
  SharingRuleEvaluationResult,
  SharingRuleRow,
} from '@objectstack/spec/contracts';
import type {
  ActionDescriptor,
  ExecutionLog,
  ExecutionStatus,
  FlowParsed,
} from '@objectstack/spec/automation';
import type { ExternalCatalog } from '@objectstack/spec/data';
import type { InstalledPackage } from '@objectstack/spec/kernel';
// [#12038] The resolved book tree `meta.getBookTree` answers — declared beside
// its resolver in spec `system/book.zod.ts` (its schema is re-exported into
// `/api` for the route-ledger resolver; the type lives on the system entry).
import type { ResolvedBook } from '@objectstack/spec/system';
import type { ConnectorDescriptor } from '@objectstack/spec/integration';
import type { CompanyCoverageRequest, ExplainDecision, ExplainOperation, SharingRuleExpandAs } from '@objectstack/spec/security';
// [#18728] The identity wires are RELAYED from the spec, not re-declared here
// (maintainer ruling C, batch #158 item 4). `Invitation` / `Member` /
// `Organization` are `z.input` of the three published schemas; the schemas
// themselves are imported as VALUES by `identity-wire-relay.test.ts`, which
// parses the measured wire bodies through them and pins the refusal of a body
// missing a required field.
import type { Invitation, InvitationStatus, Member, Organization } from '@objectstack/spec/identity';
import { Logger, createLogger } from '@objectstack/core/logger';
import type { PackageScopedHolder } from '@objectstack/core';
import { RealtimeAPI } from './realtime-api';
import { createWorkApi, type WorkApi } from './work-api';
import {
  actionsQualifier,
  addressCandidatesOf,
  automationFlowQualifier,
  automationTriggerQualifier,
  metaItemQualifier,
  type QualifiedAddressOptions,
} from './package-address';

export type { QualifiedAddressOptions } from './package-address';

/**
 * Route types that the client can resolve.
 * Covers all keys from `ApiRoutes` (the discovery schema). The former
 * client-only virtual routes (`views`, `permissions`) were removed in #3612 —
 * no server surface ever mounted them.
 */
export type ApiRouteType = keyof ApiRoutes;

/**
 * The options of `meta.getItems` (`GET /meta/:type`). `packageId` scopes the
 * list to one package (`?package=`); `names` narrows it to those items in one
 * request (`?names=a,b,c`); `include` asks for what the list omits by default
 * (`?include=`): `'content'` keeps each `doc`'s body (ADR-0046), `'grants'`
 * adds each `position`'s grants, `'usage'` each `permission` set's positions
 * and people (objectstack#41280).
 */
export interface MetaItemsListOptions {
  packageId?: string;
  names?: readonly string[];
  include?: 'content' | 'grants' | 'usage';
}

/**
 * [#30205] `security.assignedWork.count`'s answer: per object and user field,
 * how many records hold the user, as the caller can read them. A row with
 * `transferable: false` is counted but never handed over, and `reason` says
 * why: `multi_valued` (a multi-valued user field) or `transfer_off` (the owner
 * field of an object whose Change Owner switch, `userActions.transfer`, is off).
 * The approval requests waiting on the user are one row, `sys_approval_request`
 * and `pending_approvers`.
 */
export interface UserAssignedWorkSummary {
  userId: string;
  objects: Array<{
    object: string;
    field: string;
    count: number;
    transferable: boolean;
    /** Why the row is not handed over; present exactly when `transferable` is false. */
    reason?: 'multi_valued' | 'transfer_off';
  }>;
  total: number;
  truncated: boolean;
  unreadable: string[];
}

/** [#30205] `security.assignedWork.transfer`'s answer: what moved, what failed, what remains. */
export interface UserWorkTransferReport {
  fromUserId: string;
  toUserId: string;
  objects: Array<{
    object: string;
    field: string;
    updated: number;
    failed: number;
    failures: Array<{ id: string; code: string; message: string }>;
  }>;
  updated: number;
  failed: number;
  remaining: number;
  /** `sys_approval_request` where the approvals could not be read; `remaining` then leaves them out. */
  unreadable?: string[];
}

/**
 * [#35402] Who takes the records in `data.changeOwner` / `data.changeOwnerMany`:
 * a person (`ownerId`), or an ownership queue (`queue`, ADR-0142) — exactly
 * one. `notify` tells a person target; a queue target refuses it.
 */
export type ChangeOwnerRequest =
  | { ownerId: string; queue?: undefined; notify?: boolean; cascade?: ChangeOwnerCascadeRelation[] }
  | { queue: string; ownerId?: undefined; notify?: undefined; cascade?: undefined };

/**
 * [#35315 phase 2] One relationship a Change Owner cascades along: the child
 * object, and its reference field to the parent, which declares
 * `transferBehavior: 'cascade'`. A request naming any other is refused `400`.
 */
export interface ChangeOwnerCascadeRelation {
  object: string;
  field: string;
}

/** [#35315 phase 2] A declared cascade `data.changeOwnerCascades` lists, with the labels the child serves. */
export interface ChangeOwnerCascadeCandidate extends ChangeOwnerCascadeRelation {
  label: string;
  fieldLabel: string;
}

/**
 * [#35315 phase 2] One cascaded relationship's outcome: the child rows owned by
 * the parent's previous owner that moved, every one refused listed with its
 * code and sentence, and those the row cap left with the previous owner.
 */
export interface ChangeOwnerCascadeOutcome {
  object: string;
  field: string;
  updated: number;
  failed: number;
  failures: Array<{ id: string; code: string; message: string }>;
  remaining: number;
  readFailure?: { code: string; message: string };
}

/** [#35402] `data.changeOwner`'s answer: the record's new owner, or the queue it now sits in. */
export interface ChangeOwnerResult {
  object: string;
  id: string;
  /** `null` when the record now sits in `queue`. */
  ownerId: string | null;
  queue?: string;
  notified: boolean;
  /** One outcome per relationship the request named in `cascade`; absent when it named none. */
  cascade?: ChangeOwnerCascadeOutcome[];
}

/**
 * [#35402] `data.changeOwnerMany`'s answer — the #30205 hand-over's per-object
 * outcome, with every row that did not move listed by id.
 */
export interface ChangeOwnerReport {
  object: string;
  field: string;
  ownerId: string | null;
  queue?: string;
  updated: number;
  failed: number;
  failures: Array<{ id: string; code: string; message: string }>;
  notified: boolean;
  /** One outcome per relationship the request named in `cascade`; absent when it named none. */
  cascade?: ChangeOwnerCascadeOutcome[];
}

/** [#44086] One company a record can be put in. */
export interface CompanyOption {
  id: string;
  name: string;
}

/** [#44086] Where `data.moveToCompany` moves the records, and what goes along. */
export interface MoveToCompanyRequest {
  companyId: string;
  /** The detail objects, of those the preview lists, whose records of the same company go along. */
  details?: string[];
  /** To go on with details an earlier call left behind: the company they are still in, or `null` for none. */
  from?: string | null;
}

/** [#44086] What happened to the records of one detail object. */
export interface MoveToCompanyDetailOutcome {
  object: string;
  /** The detail's reference field to its master. */
  field: string;
  updated: number;
  failed: number;
  failures: Array<{ id: string; code: string; message: string }>;
  /** Records of the former company this call did not start. */
  remaining: number;
  readFailure?: { code: string; message: string };
}

/** [#44086] `data.moveToCompany`'s answer, with every record that did not move listed by id. */
export interface MoveToCompanyReport {
  object: string;
  field: string;
  companyId: string;
  updated: number;
  /** Records that were in the company already. */
  unchanged: number;
  failed: number;
  failures: Array<{ id: string; code: string; message: string }>;
  /** Every record that moved, and the company it was in (`null` for none). */
  moved: Array<{ id: string; from: string | null }>;
  /** Absent when the request named no `details`. */
  details?: MoveToCompanyDetailOutcome[];
}

/** [#44086] What one detail object of the previewed records holds. */
export interface MoveToCompanyDetailPreview {
  object: string;
  label: string;
  field: string;
  /** Records in the same company as their master, per company the previewed records are in: these can go along. */
  byCompany: Array<{ companyId: string | null; count: number }>;
  /** Records without a company under a master that has one; they stay as they are. */
  none: number;
  /** Records of another company than their master's; they stay as they are. */
  other: number;
  /** The objects under this one, whose records go along by the same rule. */
  below: Array<{ object: string; label: string }>;
  /** Of the records of `byCompany`, how many stay, as `unreached` of the preview. Absent for none. */
  unreached?: { count: number; message: string };
  /** Of the records that go along and those under them, the ones the company cannot take, as `duplicates` of the preview. */
  duplicates?: Array<{ object: string; id: string }>;
  /** Records that go along and were not compared, because one call compares only so many. */
  notCompared?: number;
}

/** [#44086] `data.previewMoveToCompany`'s answer. */
export interface MoveToCompanyPreview {
  object: string;
  companies: CompanyOption[];
  /** The records by the company they are in now. */
  records: Array<{ companyId: string | null; count: number }>;
  /** Ids the caller's read did not answer. */
  unavailable: number;
  /**
   * [#46272] The records that stay because the caller does not reach the company
   * they are in, and the sentence for the person. Absent for none.
   */
  unreached?: { ids: string[]; message: string };
  details: MoveToCompanyDetailPreview[];
  /**
   * [#44085] Records the company named in the request cannot take: it holds
   * their value of a field that is unique inside a company. Present where the
   * request names a company and the caller holds the transfer grant.
   */
  duplicates?: string[];
}

/** [#44086] A business unit as a save would leave it. A member that is left out does not change. */
export interface UnitCompanyChange {
  unitId: string;
  kind?: string;
  /** The unit above, `null` for none. */
  parentId?: string | null;
}

/** [#44086] One difference such a save makes to the company of people and of records. */
export interface UnitCompanyGroup {
  /** `unit`: `from` is no company any more, and every record of it is meant. `people`: the records those people own in `from` are. */
  reason: 'unit' | 'people';
  from: CompanyOption | null;
  /** The company after, `null` for none. */
  to: CompanyOption | null;
  people: number;
  /** The departments those people are in, for `people` alone. */
  unitIds?: string[];
  /** The records that are meant, by object; `along` names what goes with them and is not counted. */
  objects: Array<{ object: string; label: string; count: number; along: Array<{ object: string; label: string }> }>;
}

/** [#44086] `data.previewUnitCompanyChange`'s answer. */
export interface UnitCompanyPreview {
  /** The companies after the save. */
  companies: CompanyOption[];
  groups: UnitCompanyGroup[];
}

/** [#44086] `data.defaultCompany`'s answer. */
export interface DefaultCompany {
  companyId: string | null;
  /** The ones the caller may name on this object. */
  companies: CompanyOption[];
  /** The name of `companyId` where it is not among `companies`: the record gets it, and the caller could not choose it. */
  companyName?: string;
  /**
   * None can be told, and the caller belongs to no company and may name each of
   * them: do not ask for one, the record is created without.
   */
  noOwnCompany?: true;
}

/**
 * [#30237] One page of `recycleBin.list`: an object's recycle-bin entries,
 * newest first. Each snapshot row carries only the fields the caller may see
 * on its object.
 */
export interface RecycleBinPage {
  object: string;
  entries: Array<{
    id: string;
    object: string;
    recordId: string;
    recordCount: number;
    deletedBy: string | null;
    deletedAt: string | null;
    retentionDays: number | null;
    purgeAfter: string | null;
    rows: Array<{ object: string; id: string; values: Record<string, unknown> }>;
  }>;
  hasMore: boolean;
}

/**
 * [#39474] One page of `recycleBin.overview`: the entries of every object
 * whose recycle bin the caller manages, newest first, with each object's
 * entry count (an object of that set with no entry is absent from `counts`).
 * Each snapshot row carries only the fields the caller may see on its own
 * object.
 */
export interface RecycleBinOverviewPage {
  counts: Array<{ object: string; count: number }>;
  entries: RecycleBinPage['entries'];
  hasMore: boolean;
}

/** [#30237] `recycleBin.restore`'s answer: the entry restored and every record written back. */
export interface RecycleBinRestoreReport {
  entryId: string;
  object: string;
  recordId: string;
  rows: Array<{ object: string; id: string }>;
  relinked: number;
  /**
   * [#47088] The optional references that lost a record that is gone: the field
   * came back empty, or, multi-valued, without that record. Absent when there is
   * none to tell. A field the caller may not query is left out.
   */
  emptied?: Array<{ object: string; id: string; field: string }>;
}

/**
 * One `POST /analytics/dataset/query` body, as `analytics.queryDataset` sends
 * it and as each entry of `analytics.queryDatasetBatch` carries it: `dataset`
 * (an inline definition, Studio preview) or `datasetName` (a saved one), plus
 * `selection.measures`; `previewDrafts` runs over draft-overlaid definitions
 * (ADR-0037 P3), for a caller the server admits to drafts.
 *
 * [#32200] Named so the batch method types its entries as the single door's
 * body rather than as records of `unknown` (the contract's
 * `DatasetQueryBatchRequest['queries']` deliberately does not parse an entry:
 * the server judges each one as the single door does).
 */
export interface DatasetQueryBody {
  dataset?: any;
  datasetName?: string;
  selection: { measures: string[]; [k: string]: any };
  previewDrafts?: boolean;
}

export interface ClientConfig {
  baseUrl: string;
  token?: string;
  /**
   * Custom fetch implementation (e.g. node-fetch or for Next.js caching)
   */
  fetch?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  /**
   * Logger instance for debugging
   */
  logger?: Logger;
  /**
   * Enable debug logging
   */
  debug?: boolean;
  /**
   * Active environment id (UUID of `sys_environment`). When present, the
   * client injects an `X-Environment-Id` header on every request so the
   * server's tenant router can resolve the physical data-plane database.
   *
   * @see docs/adr/0002-environment-database-isolation.md
   */
  environmentId?: string;
  /**
   * Active UI locale (BCP-47, e.g. `'zh-CN'`). When set, the client sends
   * it as an `Accept-Language` header on every request so the server
   * resolves metadata translations (object/field labels, view headers,
   * action text) for the *in-app* language rather than the browser default.
   *
   * Apps should keep this in sync with their language switcher via
   * {@link ObjectStackClient.setLocale} so switching language re-fetches
   * localized metadata without a page refresh (issue #1319).
   */
  locale?: string;
}

/**
 * Discovery Result
 * Re-export from @objectstack/spec/api for convenience
 */
export type DiscoveryResult = GetDiscoveryResponse;

/**
 * [#27627] `meta.getAppBundle`'s answer: the bundle and its validator, or
 * `notModified` when the `ifNoneMatch` sent still names what the server would
 * serve this caller.
 */
export type AppBundleCacheResponse =
  | { notModified: false; data: AppMetadataBundleResponse; etag?: { value: string; weak: boolean } }
  | { notModified: true; etag?: { value: string; weak: boolean } };

/**
 * @deprecated Use `data.query()` with standard QueryAST parameters instead.
 * This interface uses legacy parameter names (filter/sort/top/skip) that
 * require translation to QueryAST. Prefer QueryAST fields directly:
 *   - filter → where
 *   - select → fields
 *   - sort → orderBy
 *   - skip → offset
 *   - top → limit
 */
export interface QueryOptions {
  select?: string[]; // Simplified Selection
  /** @canonical Preferred filter parameter (singular). */
  filter?: Record<string, any> | unknown[]; // Map or AST
  /** @deprecated Use `filter` (singular). Kept for backward compatibility. */
  filters?: Record<string, any> | unknown[]; // Map or AST
  sort?: string | string[] | SortNode[]; // 'name' or ['-created_at'] or AST
  top?: number;
  skip?: number;
  // Advanced features
  aggregations?: AggregationNode[];
  groupBy?: string[];
}

/**
 * Canonical query options using Spec protocol field names.
 * This is the vocabulary `data.find()` still accepts — `find` itself
 * carries `@deprecated`; new code should call `data.query()` instead.
 *
 *  Canonical field mapping (QueryAST-aligned):
 *   - `where`   — filter conditions (replaces legacy `filter`/`filters`)
 *   - `fields`  — field selection  (replaces legacy `select`)
 *   - `orderBy` — sort definition  (replaces legacy `sort`)
 *   - `limit`   — max records      (replaces legacy `top`)
 *   - `offset`  — skip records     (replaces legacy `skip`)
 *   - `expand`  — relation loading (replaces legacy `populate`)
 */
export interface QueryOptionsV2 {
  /** Filter conditions (WHERE clause). Accepts MongoDB-style $op object or FilterCondition AST. */
  where?: Record<string, any> | unknown[];
  /** Fields to retrieve (SELECT clause). */
  fields?: string[];
  /** Sort definition (ORDER BY clause). */
  orderBy?: string | string[] | SortNode[];
  /** Maximum number of records to return (LIMIT). */
  limit?: number;
  /** Number of records to skip (OFFSET). */
  offset?: number;
  /** Relations to expand (JOIN / eager-load). */
  expand?: Record<string, any> | string[];
  /** Aggregation functions. */
  aggregations?: AggregationNode[];
  /** Group by fields. */
  groupBy?: string[];
}

/**
 * [#6322] A key that exists on {@link QueryOptionsV2} and on NO spelling of the
 * legacy {@link QueryOptions} — computed by the type system, not restated by
 * hand. Presence of any one of them is what tells `data.find()` the caller
 * wrote canonical vocabulary.
 *
 * `aggregations` / `groupBy` are excluded automatically because both options
 * types declare them: shared vocabulary cannot discriminate between the two.
 */
type QueryOptionsV2OnlyKey = Exclude<keyof QueryOptionsV2, keyof QueryOptions>;

/**
 * Every canonical-only key, exhaustively.
 *
 * WHY A `Record<QueryOptionsV2OnlyKey, true>` AND NOT AN ARRAY OF STRINGS.
 * `data.find()` used to sniff the branch with a hand-written inline condition
 * (`'where' in options || 'fields' in options || 'orderBy' in options ||
 * 'offset' in options`), duplicated verbatim in both `find` copies. A
 * hand-written list is a second, independent statement of what
 * `QueryOptionsV2` declares, and it had already fallen behind that declaration
 * TWICE:
 *
 *   - `limit` was never in it, so `find('task', { limit: 20 })` — the most
 *     natural canonical spelling of "first 20" — fell to the legacy branch,
 *     which reads only `top`/`skip`/`sort`/`select`/`filter`/`filters`/
 *     `aggregations`/`groupBy`. Nothing there reads `limit`, so the value was
 *     dropped between the call and the wire: HTTP 200, server default page
 *     size, no warning. Its pagination twin `offset` WAS in the list, so one
 *     interface shipped two pagination keys with opposite behaviour.
 *   - `expand` was never in it either (see {@link canonicalExpandParam}).
 *
 * Appending the missing key would have been the third round of the same
 * mistake. This shape cannot fall behind: TypeScript rejects the object if a
 * canonical-only key is MISSING and rejects it if a key that is not
 * canonical-only is present, so the next key added to `QueryOptionsV2` is a
 * compile error here until it is listed — and both `find` copies pick it up
 * from this one definition on the same commit.
 */
const QUERY_OPTIONS_V2_ONLY_KEYS: Record<QueryOptionsV2OnlyKey, true> = {
  where: true,
  fields: true,
  orderBy: true,
  limit: true,
  offset: true,
  expand: true,
};

/**
 * Does this options bag speak canonical {@link QueryOptionsV2} vocabulary?
 *
 * ONE definition read by both `data.find()` implementations
 * (`ObjectStackClient` and `ScopedEnvironmentClient`), which are two faces of one
 * wire contract and were byte-identical copies of the old inline condition.
 */
function isCanonicalQueryOptions(options: QueryOptions | QueryOptionsV2): options is QueryOptionsV2 {
  return Object.keys(QUERY_OPTIONS_V2_ONLY_KEYS).some((key) => key in options);
}

/**
 * `QueryOptionsV2.expand` → the `?expand=` transport spelling, or `undefined`
 * when there is nothing to expand.
 *
 * THE ACCEPTED SPELLING, verified against the server rather than invented:
 * `HttpFindQueryParamsSchema` (packages/spec/src/api/protocol.zod.ts) declares
 * `expand` on the GET list route as a "Comma-separated list of
 * lookup/master_detail field names to expand", and the protocol normalizer
 * (packages/metadata-protocol/src/protocol.ts, `findData`) splits that string
 * on commas and folds each name into `{ [name]: { object: name } }` before the
 * engine batch-loads it. So a comma-joined name list is not one encoding among
 * several — it is the only shape this route reads.
 *
 * Until #6322 `expand` was declared on `QueryOptionsV2`, documented as the
 * replacement for a legacy `populate` that `QueryOptions` never had, and mapped
 * on NEITHER branch: not one character of it reached the wire.
 *
 * WHY A NESTED PER-RELATION QUERY IS REFUSED RATHER THAN TRIMMED. The `Record`
 * form's KEYS are relation names — exactly what the server derives from the
 * comma list, so they map losslessly. Its VALUES are nested QueryASTs, and a
 * query string has no spelling for them: trimming them away would deliver a
 * wider read than the caller asked for and say nothing, which is the same
 * silent-drop defect this function exists to close (and the one the engine
 * itself refused inside `expand` in #4371). `data.query()` carries a QueryAST
 * body and is where nested expand detail belongs.
 */
function canonicalExpandParam(expand: QueryOptionsV2['expand']): string | undefined {
  if (expand == null) return undefined;

  let names: string[];
  if (Array.isArray(expand)) {
    names = expand.map((name) => String(name).trim()).filter(Boolean);
  } else if (typeof expand === 'object') {
    for (const [relation, nested] of Object.entries(expand)) {
      const nestedKeys = nested != null && typeof nested === 'object' && !Array.isArray(nested)
        ? Object.keys(nested as Record<string, unknown>)
        : [];
      if (nestedKeys.length > 0) {
        throw new Error(
          `data.find(): expand['${relation}'] carries a nested query (${nestedKeys.slice().sort().join(', ')}), `
          + 'but the list route accepts only `expand=<comma-separated relation names>` — a nested per-relation '
          + 'query has no transport spelling on a GET, so it would be dropped rather than applied. '
          + 'Pass relation names only, or use data.query() with a QueryAST `expand` for nested detail.',
        );
      }
    }
    names = Object.keys(expand).map((name) => name.trim()).filter(Boolean);
  } else {
    return undefined;
  }

  return names.length > 0 ? names.join(',') : undefined;
}

/**
 * The `select` value `data.find()` puts on the wire, or the list door's own
 * refusal, raised before any request.
 *
 * The door (`findData` in `@objectstack/metadata-protocol`) splits `select` on
 * commas, trims each member and refuses a value naming NO field with
 * `400 VALIDATION_ERROR`: an empty projection read as no projection answers
 * every column. An empty array is truthy, so `{ select: [] }` used to reach the
 * wire as `?select=` and come back as that 400 after a round trip. Dropping
 * the parameter instead is the one thing this must never do — absent means
 * "every column", the widening the door exists to refuse.
 *
 * The rule and the sentence are the door's, applied to the exact value this
 * client would have sent, so the caller gets the same `code`, `httpStatus`
 * and message either way. The sentence is restated here because the door's
 * copy is private to a server package this SDK does not depend on;
 * `client.hono.test.ts` holds the two equal against the real door.
 *
 * Shared by both `data.find` copies so they cannot diverge.
 */
function projectionSelectParam(select: readonly string[]): string {
  const value = select.join(',');
  if (value.split(',').some((name) => name.trim() !== '')) return value;
  const error = new Error(
    `Query parameter 'select' names no field; got ${JSON.stringify(value)}. The query was not run: `
    + 'an empty projection was read as no projection, which answers every column. Name at least one '
    + 'field, or leave the parameter out to read every column.',
  ) as Error & { code: string; httpStatus: number };
  error.code = 'VALIDATION_ERROR';
  error.httpStatus = 400;
  throw error;
}

export interface PaginatedResult<T = any> {
  /** Spec-compliant: array of matching records */
  records: T[];
  /** Total number of matching records (if requested) */
  total?: number;
  /** The object name */
  object?: string;
  /** Whether more records are available */
  hasMore?: boolean;
}

/** Spec: GetDataResponseSchema */
export interface GetDataResult<T = any> {
  object: string;
  id: string;
  record: T;
}

/** Spec: CreateDataResponseSchema */
export interface CreateDataResult<T = any> {
  object: string;
  id: string;
  record: T;
  /**
   * [#3431/#3455] Caller-supplied fields the server LEGALLY stripped before the
   * record was written — e.g. a non-system create cannot seed a static `readonly`
   * column (#3043), so those keys are dropped and the field re-derives its default.
   * Present only when ≥1 field was dropped; the create still succeeded. REST also
   * mirrors this in the `X-ObjectStack-Dropped-Fields` response header.
   */
  droppedFields?: DroppedFieldsEvent[];
  /**
   * [#22726] The advisory validation-rule hits of this write — each
   * `severity: 'warning'` / `'info'` rule whose verdict was "violated", with its
   * `rule`, `severity`, `field`, `code` and author-written `message`. Advisory
   * rules never block, so the write succeeded; this is the advisory to show the
   * person who made it. Present only when at least one rule hit.
   */
  warnings?: ValidateDataIssue[];
  /**
   * [#27703] The ids of the users this write @mentioned whose mention
   * notification the mention gate withheld: they will not be notified. Ids only,
   * never the reason. Only a `sys_comment` write fills it, only on the answer to
   * the request that made the write, and nothing about it is stored on the
   * comment. Present only when at least one mention was withheld.
   */
  withheldMentions?: string[];
  /**
   * [#28000] One author-written message a hook on this write set to tell the
   * person who made it what the save set in motion (for example "Sent to your
   * manager for approval"). Info severity, distinct from `warnings`: show it
   * with, or in place of, your own success message. Present only when a hook
   * set one; never stored on the record.
   */
  notice?: string;
}

/**
 * Spec: CloneDataResponseSchema (#11924)
 *
 * `CreateDataResult`'s structural sibling plus `sourceId` — `id` names the NEW
 * record, `sourceId` the record it was copied from. Since #15703 it carries
 * `droppedFields` too: the clone producer reports the engine's readonly-strip
 * verdict exactly as `createData` does.
 */
export interface CloneDataResult<T = any> {
  object: string;
  id: string;
  sourceId: string;
  record: T;
  /**
   * [#15703] Fields the server LEGALLY stripped before the clone was written —
   * a non-system clone cannot seed a static `readonly` column, whether the value
   * was COPIED from the source row or supplied through `overrides`, so those
   * keys are dropped and the field re-derives its default. Present only when
   * ≥1 field was dropped; the clone still succeeded. REST also mirrors this in
   * the `X-ObjectStack-Dropped-Fields` response header, as it does for `create`.
   */
  droppedFields?: DroppedFieldsEvent[];
  /**
   * [#22726] The advisory validation-rule hits of this write — each
   * `severity: 'warning'` / `'info'` rule whose verdict was "violated", with its
   * `rule`, `severity`, `field`, `code` and author-written `message`. Advisory
   * rules never block, so the write succeeded; this is the advisory to show the
   * person who made it. Present only when at least one rule hit.
   */
  warnings?: ValidateDataIssue[];
}

/** Spec: UpdateDataResponseSchema */
export interface UpdateDataResult<T = any> {
  object: string;
  id: string;
  record: T;
  /**
   * [#3431/#3455] Caller-supplied fields the server LEGALLY stripped from the
   * write before persisting — static `readonly` (#2948) or a TRUE `readonlyWhen`
   * predicate (#3042). Present only when ≥1 field was dropped; the update still
   * succeeded. REST also mirrors this in the `X-ObjectStack-Dropped-Fields` header.
   */
  droppedFields?: DroppedFieldsEvent[];
  /**
   * [#22726] The advisory validation-rule hits of this write — each
   * `severity: 'warning'` / `'info'` rule whose verdict was "violated", with its
   * `rule`, `severity`, `field`, `code` and author-written `message`. Advisory
   * rules never block, so the write succeeded; this is the advisory to show the
   * person who made it. Present only when at least one rule hit.
   */
  warnings?: ValidateDataIssue[];
  /**
   * [#27703] The ids of the users this write @mentioned whose mention
   * notification the mention gate withheld: they will not be notified. Ids only,
   * never the reason. Only a `sys_comment` write fills it, only on the answer to
   * the request that made the write, and nothing about it is stored on the
   * comment. Present only when at least one mention was withheld.
   */
  withheldMentions?: string[];
  /**
   * [#28000] One author-written message a hook on this write set to tell the
   * person who made it what the save set in motion (for example "Sent to your
   * manager for approval"). Info severity, distinct from `warnings`: show it
   * with, or in place of, your own success message. Present only when a hook
   * set one; never stored on the record.
   */
  notice?: string;
}

/**
 * Spec: DeleteDataResponseSchema
 *
 * [#5638] The success flag is `success`, matching the schema this comment
 * names (`packages/spec/src/api/protocol.zod.ts`). It was declared `deleted`
 * — a key no schema has ever declared and no server path has ever returned on
 * `/data/:object/:id`, so `r.deleted` compiled and read `undefined` at
 * runtime. Both `delete` surfaces below are pure `unwrapResponse` / `_unwrap`
 * passthroughs: this interface is a claim about the server's body, never a
 * rewrite of it, so the claim has to be the schema's.
 */
export interface DeleteDataResult {
  object: string;
  id: string;
  success: boolean;
  /**
   * [#30237] The recycle-bin entry the delete wrote: pass it to
   * `recycleBin.restore(object, recycleBinEntryId)` to undo the delete. Absent
   * when the delete wrote none (a platform object, or no recycle bin).
   */
  recycleBinEntryId?: string;
}

export interface StandardError {
  code: StandardErrorCode;
  message: string;
  category: ErrorCategory;
  httpStatus: number;
  retryable: boolean;
  /**
   * Seconds to wait before sending the request again. With `httpStatus` 503 and
   * `retryable: true`, the environment is still starting and the request was not
   * executed, so a write may be sent again too. The same holds for an atomic
   * batch refused with 409 and `retryable: true`: nothing of it was stored.
   */
  retryAfterSeconds?: number;
  details?: Record<string, any>;
}

/**
 * Parse an SSE response body into the JSON frames it carries.
 *
 * Used by `ai.chatStream` (#3718). Both AI streaming routes write one JSON
 * object per `data:` line and terminate with `data: [DONE]`, so this reads
 * line-by-line rather than splitting on the `\n\n` frame separator: the
 * encoder also emits a few single-`\n` `g:`-prefixed lines (the legacy Data
 * Stream Protocol form for reasoning deltas) that a frame-split would glue
 * onto the next event. Non-`data:` lines are skipped, as is a `data:` payload
 * that is not JSON — a malformed frame mid-stream must not destroy the frames
 * around it.
 *
 * A module-level function, not a client method: the SDK's URL-conformance
 * sweep enumerates every callable on the client and demands each one either
 * issue a request or carry an explicit non-HTTP reason. A parser is neither.
 */
async function* parseEventStream(res: Response): AsyncIterable<AiStreamChunk> {
  const body = res.body as (ReadableStream<Uint8Array> & AsyncIterable<Uint8Array>) | null | undefined;
  if (!body) {
    throw new Error('Streaming response carried no body — this runtime\'s fetch does not expose `Response.body`');
  }

  const decoder = new TextDecoder();
  let buffer = '';

  const emit = function* (chunk: string): Generator<AiStreamChunk> {
    buffer += chunk;
    let nl: number;
    while ((nl = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line.startsWith('data:')) continue;      // blank separators, `g:` reasoning frames
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        yield JSON.parse(payload) as AiStreamChunk;
      } catch {
        // A frame the server did not finish writing, or a non-JSON payload.
      }
    }
  };

  // `getReader()` in the browser and modern Node; async iteration for the
  // Node-stream bodies older fetch polyfills hand back.
  if (typeof body.getReader === 'function') {
    const reader = body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        yield* emit(decoder.decode(value, { stream: true }));
      }
    } finally {
      reader.releaseLock?.();
    }
  } else {
    for await (const value of body) {
      yield* emit(decoder.decode(value as Uint8Array, { stream: true }));
    }
  }

  yield* emit(decoder.decode());
}

/**
 * What `client.actions.invoke` and `invokeGlobal` resolve to. Neither throws:
 * a failure is `success: false` with the door's message in `error`.
 */
export interface ActionInvokeResult<T> {
  success: boolean;
  data?: T;
  error?: string;
  /**
   * [ADR-0150 D5] Every holder the door named when it refused the call with
   * `409 RESOURCE_CONFLICT` because the address names no one action: a bare
   * name two packages declare, or a namespace that holds no such action while
   * another package does. Each is `{ kind: 'package', packageId }` or
   * `{ kind: 'environment' }`; retry with the intended holder's `namespace`
   * (or `'_env'`). Absent on every other failure, and on success.
   */
  candidates?: readonly PackageScopedHolder[];
}

/** Best human-readable text for an action failure, whatever shape carried it. */
function actionErrorMessage(e: any): string {
  if (typeof e === 'string' && e) return e;
  if (typeof e?.message === 'string' && e.message) return e.message;
  return 'Action failed';
}

/**
 * Fold a 2xx `POST /api/v1/actions/...` body into the `{ success, data?,
 * error? }` shape `client.actions.invoke` has always returned.
 *
 * `payload` is what `unwrapResponse` produced. On a #3962 server a 2xx means
 * the action ran and returned, and `payload` IS the handler's return value —
 * every failure (rejection 400, dispatch 404/403/503, crash 500) arrives as a
 * non-2xx, `fetch` throws on it, and `invoke` catches. This surface does not
 * throw either way.
 *
 * Servers older than #3962 answered a 2xx with the legacy INNER envelope —
 * `{success: true, data}` on success, `{success: false, error, code?,
 * fields?}` when the handler rejected. A current SDK still has to talk to
 * them, so that shape is detected NARROWLY (a `boolean` `success` and no keys
 * beyond the envelope's own) and unwrapped; anything else passes through as
 * the handler's data. The residual ambiguity — a handler whose own return
 * value is exactly envelope-shaped — is unavoidable while both servers exist
 * and resolves once the fleet is on #3962.
 */
function normalizeActionResult<T>(payload: any): { success: boolean; data?: T; error?: string } {
  const ENVELOPE_KEYS = new Set(['success', 'data', 'error', 'code', 'fields']);
  const legacy =
    payload && typeof payload === 'object' && !Array.isArray(payload)
    && typeof payload.success === 'boolean'
    && Object.keys(payload).every((k) => ENVELOPE_KEYS.has(k));
  if (legacy) {
    return payload.success === false
      ? { success: false, error: actionErrorMessage(payload.error) }
      : { success: true, data: payload.data as T };
  }
  return { success: true, data: payload as T };
}

/**
 * Write options for `meta.saveItem` on BOTH clients — the unscoped
 * `ObjectStackClient.meta` and {@link ScopedEnvironmentClient.meta}.
 *
 * Named for the WRITE, not for the query string: three members ride the query
 * string and `ifMatch` rides a request HEADER (#11713). One bag per write
 * whatever carrier each member takes — the same shape the other first-party
 * client's `MetadataClientSaveOptions`
 * (`@object-ui/data-objectstack`) already carries, and for the same reason.
 *
 * ONE exported type deliberately shared by the two declarations, rather than
 * an inline literal copied into each. The two `saveItem`s are the same method
 * on two clients reaching one pair of routes; every divergence measured
 * between them so far has been closed as a defect (#7019 and the cards citing
 * it), and a bag spelled twice is a divergence waiting to be introduced by
 * whoever next extends only the copy they happened to open.
 *
 * ## Why these three QUERY parameters, and why they are the ones that exist
 *
 * `PUT /api/v1/meta/:type/:name` reads exactly these three query parameters,
 * and until this type existed the SDK sent NONE of them — `saveItem` built a
 * bare path and a body. The sharpest consequence is `force`: `saveMetaItem`'s
 * Phase 3a-destructive gate refuses with `409 DESTRUCTIVE_CHANGE` and ends the
 * message `— re-submit with ?force=true to proceed.`, so a first-party SDK
 * caller was told to set a parameter their client had no way to set. Doing
 * literally what the refusal said returned the identical refusal, forever; the
 * only way out was to abandon the SDK for raw `fetch`. That is not a
 * hypothetical — the platform QA checklist instructs its own authors to issue
 * these steps "as raw HTTP with the query string appended" for exactly this
 * reason, and `@object-ui/data-objectstack` carries a hand-rolled
 * `MetadataClient.save` that composes these same three parameters itself.
 *
 * ⛔ The remedy clause is the contract here, not a nicety: it is a
 * risk-acknowledgement refusal, and `destructiveChangeRemedy` renders it per
 * write FACE precisely so that no caller is ever prescribed a mechanism their
 * door does not have. Both REST `PUT` doors state face `'meta-envelope'`,
 * whose clause names `?force=true` — so the clause is only true of an SDK
 * caller while this bag exists. Removing it re-breaks the prose, not just the
 * feature.
 *
 * The face is stated by the SERVER and is not derivable from the caller's
 * identity: an SDK save and a raw `fetch` save arrive at the same door as the
 * same request. There is therefore no "SDK-flavoured" wording available to
 * repair this from the message side — the parameter had to become reachable.
 */
export interface SaveMetaItemOptions {
    /**
     * `If-Match: <version>` — the ADR-0008 optimistic-concurrency token, and
     * the one member here that is NOT a query parameter.
     *
     * Echo back the `version` a previous `saveItem` (or `publishItem`)
     * resolved, and a concurrent edit is refused with `409
     * metadata_conflict` instead of silently overwriting the other author's
     * write. Omit for the last-write-wins behaviour every call had before
     * this member existed — the pin is opt-in on the door too.
     *
     * Opaque: echo it verbatim, never parse it. `SaveMetaItemResponse.version`
     * says so in the contract itself — currently `sha256:<64 hex chars>`, with
     * the format explicitly not promised.
     *
     * Only a non-empty token reaches the wire. `undefined` and `''` both OMIT
     * the header rather than sending an empty `If-Match`, which is not merely
     * tidier: the door reads the header's PRESENCE as "pin this write", so an
     * empty spelling would pin the write against the empty string and refuse
     * every save with a 409 the caller never asked for.
     *
     * [commit 7986d973f] There is ONE door now. The compound-name twin
     * `PUT /meta/:type/:section/:name` — which this note used to pair with —
     * is retired, and every name reaches `PUT /meta/:type/:name`
     * percent-encoded, so `if-match` behaviour no longer varies by how the
     * name is spelled.
     *
     * Same member name, same header, same truthy guard as the sibling
     * first-party `@object-ui/data-objectstack` `MetadataClient.save`, whose
     * read surface names this token `checksum` — one content hash, one
     * behaviour, two clients. `data.update` / `data.delete` on this same
     * client carry it under the same name too.
     */
    ifMatch?: string;
    /**
     * `?force=true` — acknowledge and proceed past the Phase 3a
     * destructive-change refusal (`409 DESTRUCTIVE_CHANGE`), whose message
     * names this parameter as the remedy.
     *
     * ⛔ It does not lift a `unique_over_duplicates` finding: a unique rule over
     * stored rows that repeat the key could not hold, so a forced save is
     * refused again. The message then names the ways on instead: change or
     * delete the repeated rows, or save without the rule.
     *
     * Only `true` reaches the wire. `false` and `undefined` both OMIT the
     * parameter rather than sending `?force=false`, which is not merely
     * tidier: the door refuses a REPEATED `?force` (#6877) because a repeated
     * value arrives as an array and a non-empty array is truthy — so a
     * spelled-out opt-OUT could turn the guard ON. Never emitting the
     * opt-out spelling keeps this client clear of that edge entirely.
     */
    force?: boolean;
    /**
     * `?package=<id>` — bind the saved row to that software package
     * (`sys_metadata.package_id`). Omit for an environment-local overlay.
     * Named `packageId` rather than `package` to match the sibling
     * `getItem`/`getItems` options on this same object (`package` is also a
     * reserved word).
     */
    packageId?: string;
    /**
     * `?mode=draft` — stage the write as a pending draft instead of
     * publishing it to the active overlay.
     *
     * `'publish'` is the explicit spelling of the default and deliberately
     * sends NOTHING: the door acts on `mode=draft` alone and treats every
     * other value as publish, so emitting `?mode=publish` would put a value
     * on the wire that the server ignores. Same shape the first-party
     * `@object-ui/data-objectstack` `MetadataClient.save` already uses.
     *
     * [commit 7986d973f] REACHES EVERY SAVE — the carve-out this note used to carry is
     * GONE, and it is worth recording why rather than deleting it silently.
     *
     * `mode` used to reach only the single-segment `PUT /meta/:type/:name`.
     * A `name` containing a slash landed on the compound-name twin
     * `PUT /meta/:type/:section/:name`, which never read this parameter — so
     * `{ mode: 'draft' }` there was IGNORED and the write was PUBLISHED LIVE,
     * answered 200, with no signal at the call site (objectstack#11712).
     *
     * Two changes closed it at the source rather than from this side. Stage 1
     * (commit 311433f6b) made a slash-bearing name unwritable at all, and this stage
     * retired the twin and unified this file on `encodeURIComponent`, so every
     * save now arrives at the one door that reads `mode`. A name that would
     * once have forked to the silent-publish door is now refused `400
     * INVALID_REQUEST` by the grammar — loud, at the door, before any write.
     */
    mode?: 'draft' | 'publish';
    /**
     * [#39998] `?createOnly=true` — make this save a CREATE: the door refuses
     * it `409 METADATA_CONFLICT`, writing nothing, when an item of this name
     * already exists in the target package, published or as a pending draft
     * (`SaveMetaItemRequestSchema.createOnly`). The same name in another
     * package is not judged. Only `true` reaches the wire, as for `force`;
     * `false` and `undefined` send nothing and the save is the plain one.
     */
    createOnly?: boolean;
}

/**
 * Compose the `meta.saveItem` query string — the ONE builder both `saveItem`
 * declarations call, for the same reason {@link SaveMetaItemOptions} is one
 * type: the twins must not be able to drift in what they put on the wire.
 *
 * Returns `''` (not `'?'`) when nothing is set, so an options-less call is
 * BYTE-IDENTICAL to what this method sent before the bag existed. That is the
 * backward-compatibility guarantee, and it is what the pre-existing URL pins
 * measure.
 *
 * `URLSearchParams.set` (never `append`) is load-bearing: the door REFUSES a
 * repeated `force` / `package` / `mode`, so a builder that could emit a key
 * twice would turn a caller's option into a 400.
 */
function metaSaveQuery(options?: SaveMetaItemOptions): string {
    if (!options) return '';
    const params = new URLSearchParams();
    // Only the opt-IN is spelled on the wire — see `force`'s doc comment.
    if (options.force) params.set('force', 'true');
    if (options.packageId) params.set('package', options.packageId);
    // Only `'draft'` is actionable server-side; `'publish'` is the default
    // said out loud and sends nothing.
    if (options.mode === 'draft') params.set('mode', 'draft');
    // [#39998] Only the opt-IN is spelled, as for `force`.
    if (options.createOnly) params.set('createOnly', 'true');
    const qs = params.toString();
    return qs ? `?${qs}` : '';
}

/**
 * Compose the `meta.saveItem` request headers — the ONE builder both
 * `saveItem` declarations call, for the same reason {@link metaSaveQuery} is
 * one function: the twins must not be able to drift in what they put on the
 * wire.
 *
 * Returns `undefined` (never `{}`) when nothing is set, so the call site can
 * omit the `headers` key entirely and an options-less save stays
 * BYTE-IDENTICAL to what it sent before this existed.
 *
 * ⛔ `ifMatch` must never be added to {@link metaSaveQuery}. It is a header;
 * neither PUT door reads an `?ifMatch=` parameter, so a query spelling would
 * look set at the call site and protect nothing — the exact failure #11713
 * exists to close, one carrier over.
 */
function metaSaveHeaders(options?: SaveMetaItemOptions): Record<string, string> | undefined {
    if (!options?.ifMatch) return undefined;
    // Verbatim and UNQUOTED. The door tolerates ETag-style quotes by stripping
    // them, but the token a save resolves carries none, and wrapping it here
    // would put bytes on the wire the sibling first-party client does not send.
    return { 'If-Match': String(options.ifMatch) };
}

/**
 * Request options for `meta.deleteItem` — the carriers the REST reset door
 * reads, made reachable from the SDK (commit cf71d73f8).
 *
 * `DELETE /meta/:type/:name` ("reset metadata item to artifact default")
 * reads these carriers: the `If-Match` header and the `state`, `package`,
 * `dropStorage` and `member` query parameters (`META_ITEM_RESET_PARAMS` in
 * `@objectstack/rest` is the query half). This bag declares `ifMatch`,
 * `state` and `packageId`; `dropStorage` and `member` are not members, and
 * the reason for each is stated below:
 *
 * - {@link DeleteMetaItemOptions.ifMatch} — the ADR-0008 OCC pin. The door
 *   already reads `If-Match` and threads it as `parentVersion`, and
 *   `DeleteMetaItemRequest.parentVersion` names that header in the spec text
 *   itself. Without an argument for it, every SDK reset was last-write-wins
 *   on the one verb whose whole job is destroying an overlay row.
 * - {@link DeleteMetaItemOptions.state} — `?state=draft`, the NARROWER
 *   reset: discard the pending draft and leave the published overlay
 *   serving. Its absence did not make the SDK safer, it made the SDK's only
 *   reachable reset the full one.
 * - {@link DeleteMetaItemOptions.packageId} — `?package=<id>` (#23293), the
 *   package whose row the delete removes (ADR-0048: one row per package).
 *   The door refuses a delete that names no package of an item two or more
 *   packages hold, `409 RESOURCE_CONFLICT`, and naming the package is that
 *   refusal's remedy, so without this member an SDK caller was prescribed a
 *   parameter their client could not send.
 *
 * ⛔ `?dropStorage=true` is deliberately NOT a member, and adding it "for
 * completeness" reverses a decision. It is the one carrier the door reads that
 * ADDS destructive reach — it drops the object's physical table after the
 * metadata row goes — no caller was measured needing it from this client,
 * and the door's repeated-parameter refusal exists because of that
 * destructiveness. Maintainer-seat ruling, landed by commit cf71d73f8: a destructive surface
 * with no measured pull is not published. A caller that needs it is a
 * separate, separately reviewable widening.
 *
 * `?member=<name>` — reset ONE member of a bundled type (#22877) — is not a
 * member either, and no `meta` method on this client declares it. That
 * absence records the bag as it stands, not a ruling against it: declaring
 * it is a separate widening, with its own review.
 *
 * Same bag on BOTH `deleteItem` declarations — the unscoped client and the
 * environment-scoped twin — for the reason #7019 states: the scoped mount is
 * not a second implementation, it is one `registerForBase` call replayed
 * against `/environments/:environmentId`, so a bag on one client only would
 * be a fresh divergence, not half a fix.
 */
export interface DeleteMetaItemOptions {
    /**
     * `If-Match: <version>` — the ADR-0008 optimistic-concurrency pin, and
     * the one member here that is NOT a query parameter.
     *
     * Echo back the `version` a previous `saveItem` (or `publishItem`)
     * resolved, and a concurrent edit is refused with `409
     * metadata_conflict` instead of silently resetting the row the other
     * author just wrote. Omit for the last-write-wins behaviour every reset
     * had before this member existed — the pin is opt-in on the door too
     * (Studio's "Reset" button is deliberately unpinned).
     *
     * Opaque: echo it verbatim, never parse it.
     *
     * Only a non-empty token reaches the wire. `undefined` and `''` both OMIT
     * the header rather than sending an empty `If-Match`: the door reads the
     * header's PRESENCE as "pin this reset", so an empty spelling would pin
     * against the empty string and refuse a reset the caller never asked to
     * pin.
     *
     * Same member name, same header, same truthy guard as the sibling
     * first-party `@object-ui/data-objectstack` `MetadataClient.reset`, and
     * as {@link SaveMetaItemOptions.ifMatch} on this same client.
     */
    ifMatch?: string;
    /**
     * `?state=draft` — discard ONLY the pending draft overlay, leaving the
     * still-active overlay serving.
     *
     * `'active'` is the explicit spelling of the default and deliberately
     * sends NOTHING: the door reads an absent `state` as active, so emitting
     * `?state=active` would only spell out the default. Any value outside
     * `active` / `draft` is refused `400 VALIDATION_ERROR` by the door
     * (#42057), never read as active. Same shape as
     * {@link SaveMetaItemOptions.mode}, and the same vocabulary the spec
     * declares (`DeleteMetaItemRequest.state`: `'active' | 'draft'`).
     *
     * This is the LESS destructive reset, not a new destructive one: without
     * it the only reachable reset is the full one, which drops the published
     * overlay too.
     */
    state?: 'active' | 'draft';
    /**
     * `?package=<id>` — the software package whose row this delete removes
     * (`sys_metadata.package_id`, ADR-0048), and no other package's row.
     *
     * Omit to name no package. The door then removes the row of the one
     * package the item's rows (at the deleted `state`) are bound to, removes
     * the package-unbound row when none is bound, and refuses `409
     * RESOURCE_CONFLICT`, naming the packages and deleting nothing, when two
     * or more hold the item. Naming one of them here is what that refusal
     * prescribes. A named package that holds no row removes nothing
     * (`reset: false`), unless it ships the item and the read naming it serves
     * the environment's own customization of it: that row is then removed
     * (`reset: true`), and the receipt's `message` says so. Not where the
     * same delete naming no package is refused `403 NOT_OVERRIDABLE`: nothing
     * is removed there. For a read-only package that takes customizations, `os
     * migrate packageless-overlays` moves the row into `<package>.custom`, and
     * naming that package removes it; a kernel package has none.
     *
     * Same member name, same `package` query key and same truthy guard as
     * {@link SaveMetaItemOptions.packageId}, the save door's address for the
     * row it writes: only a non-empty id reaches the wire, and `undefined` and
     * `''` both send nothing. The door reads the value through the same
     * function as the save door, so it reads `all` as naming no package there
     * too; this client forwards the id verbatim and decides nothing about it.
     */
    packageId?: string;
}

/**
 * Compose the `meta.deleteItem` query string — the ONE builder both
 * `deleteItem` declarations call, for the same reason
 * {@link DeleteMetaItemOptions} is one type: the twins must not be able to
 * drift in what they put on the wire.
 *
 * Returns `''` (not `'?'`) when nothing is set, so an options-less call is
 * BYTE-IDENTICAL to what this method sent before the bag existed.
 *
 * `URLSearchParams.set` (never `append`) is load-bearing: the door REFUSES a
 * repeated `state` (#6877) or `package` (#23165), so a builder that could emit
 * a key twice would turn a caller's option into a 400.
 */
function metaDeleteQuery(options?: DeleteMetaItemOptions): string {
    if (!options) return '';
    const params = new URLSearchParams();
    // Only `'draft'` is actionable server-side; `'active'` is the default
    // said out loud and sends nothing.
    if (options.state === 'draft') params.set('state', 'draft');
    // [#23293] The save path's spelling and guard (`metaSaveQuery`): an empty
    // id names no package, so it is never put on the wire.
    if (options.packageId) params.set('package', options.packageId);
    const qs = params.toString();
    return qs ? `?${qs}` : '';
}

/**
 * Compose the `meta.deleteItem` request headers — the ONE builder both
 * `deleteItem` declarations call, for the same reason {@link metaDeleteQuery}
 * is one function.
 *
 * Returns `undefined` (never `{}`) when nothing is set, so the call site can
 * omit the `headers` key entirely and an options-less reset stays
 * BYTE-IDENTICAL to what it sent before this existed.
 *
 * ⛔ `ifMatch` must never be added to {@link metaDeleteQuery}. It is a
 * header; the reset door reads no `?ifMatch=` parameter, so a query spelling
 * would look set at the call site and protect nothing.
 *
 * Deliberately a sibling of {@link metaSaveHeaders} rather than a call into
 * it: the two methods carry two separately-ruled option bags (#11713 for
 * `saveItem`, commit cf71d73f8 for this one), so neither type may quietly acquire the
 * other's members. The two builders are pinned IN STEP by a test instead —
 * one token in, identical header bytes out.
 */
function metaDeleteHeaders(options?: DeleteMetaItemOptions): Record<string, string> | undefined {
    if (!options?.ifMatch) return undefined;
    // Verbatim and UNQUOTED — the door tolerates ETag-style quotes by
    // stripping them, but the token a save resolves carries none, and
    // wrapping it here would put bytes on the wire the sibling first-party
    // client does not send.
    return { 'If-Match': String(options.ifMatch) };
}

/**
 * [#37440] The live-row pin of `meta.publishItem`
 * (`PublishMetaItemRequestSchema.parentVersion`) as the publish door reads it:
 * a token as `If-Match`, verbatim and unquoted as {@link metaSaveHeaders}
 * sends it, and `null` ("no live row is stored") as `If-None-Match: *`. The
 * door takes `*` alone and never beside `If-Match`, which one argument cannot
 * produce. `undefined` (never `{}`) when unset or empty, so the call site
 * omits the `headers` key and an unpinned publish is byte-identical to what
 * it sent before.
 */
function metaPublishHeaders(parentVersion: string | null | undefined): Record<string, string> | undefined {
    if (parentVersion === null) return { 'If-None-Match': '*' };
    if (!parentVersion) return undefined;
    return { 'If-Match': String(parentVersion) };
}

/**
 * An OAuth client application exactly as `@better-auth/oauth-provider` puts it
 * on the wire: RFC 7591 §2 client metadata, snake_case, served BARE — these
 * routes carry no ObjectStack envelope (`auth-route-ledger.ts` records all six
 * `oauth2/*` client routes as `source: 'better-auth'`).
 *
 * ⚠️ **The two timestamps are RFC 7591 numbers — Unix epoch SECONDS — not
 * `Date` and not ISO-8601 strings.** The provider converts its stored `Date`
 * to seconds before serialising, so a `Date` never reaches the wire and there
 * is nothing here to revive. `new Date(client_id_issued_at * 1000)` is the
 * caller's own step.
 *
 * Only `client_id` and `redirect_uris` are always present: the serialiser
 * emits every other column as `undefined` when the row does not carry it, and
 * `JSON.stringify` then drops the key. `redirect_uris` is unconditional
 * because the serialiser defaults it to `[]`.
 *
 * ⚠️ A row that carries provider `metadata` spreads those keys at the TOP
 * level alongside the members below. They are deliberately not declared: an
 * index signature here would erase every precise member it sits beside.
 */
export interface OAuthApplication {
    /** RFC 7591 `client_id`. Always present. */
    client_id: string;
    /**
     * Returned by registration ONLY. `get` strips it, and it is never on the
     * public projection — store it at creation time or lose it.
     */
    client_secret?: string;
    /**
     * Unix epoch **seconds** at which the secret expires; `0` is RFC 7591's
     * "never expires". Present whenever the client has a secret.
     */
    client_secret_expires_at?: number;
    /** Unix epoch **seconds** at which the client was registered. */
    client_id_issued_at?: number;
    /** Space-delimited scope list (RFC 7591 §2), not an array. */
    scope?: string;
    /**
     * Owning user. Declared `string` and not `string | null`: the serialiser
     * folds a null column to `undefined`, so `null` is not reachable here even
     * though the provider's own type admits it.
     */
    user_id?: string;
    client_name?: string;
    client_uri?: string;
    logo_uri?: string;
    contacts?: string[];
    tos_uri?: string;
    policy_uri?: string;
    /** RFC 7517 JWK Set, already parsed out of its stored JSON text. */
    jwks?: { keys: Record<string, unknown>[] };
    jwks_uri?: string;
    software_id?: string;
    software_version?: string;
    software_statement?: string;
    /** Always present; the public projection answers an empty array. */
    redirect_uris: string[];
    post_logout_redirect_uris?: string[];
    backchannel_logout_uri?: string;
    backchannel_logout_session_required?: boolean;
    /** Open union, as the provider declares it — the listed values autocomplete. */
    token_endpoint_auth_method?: 'none' | 'client_secret_basic' | 'client_secret_post' | 'private_key_jwt' | (string & {});
    /** Open union, as the provider declares it — the listed values autocomplete. */
    grant_types?: ('authorization_code' | 'client_credentials' | 'refresh_token' | (string & {}))[];
    response_types?: 'code'[];
    /** Not `| null`: the serialiser folds a null column to `undefined`. */
    application_type?: 'web' | 'native';
    disabled?: boolean;
    skip_consent?: boolean;
    enable_end_session?: boolean;
    require_pkce?: boolean;
    dpop_bound_access_tokens?: boolean;
    subject_type?: 'public' | 'pairwise';
    reference_id?: string;
}

/**
 * What dynamic registration answers (HTTP **201**): an {@link OAuthApplication}
 * plus the server-owned resources linked to the new client, when there are any.
 *
 * This is the one shape that carries `client_secret`.
 */
export interface OAuthApplicationRegistration extends OAuthApplication {
    /** Server-owned resources linked to the registered client, when present. */
    resources?: string[];
}

/**
 * The PUBLIC projection of an OAuth application — what the consent screen may
 * read about a client before the user has agreed to anything.
 *
 * Deliberately derived from {@link OAuthApplication} rather than restated, so
 * the two cannot drift, and deliberately NOT `OAuthApplication` itself: the
 * provider hand-picks these seven columns, so every other member is provably
 * absent rather than merely optional.
 *
 * ⚠️ `redirect_uris` is always `[]` here. The projection does not pass the
 * stored redirect URIs through, and the serialiser defaults the missing value
 * to an empty array — so this member carries no information on this route and
 * must not be read as "the client has no redirect URIs".
 */
export type OAuthApplicationPublic = Pick<
    OAuthApplication,
    | 'client_id'
    | 'client_name'
    | 'client_uri'
    | 'logo_uri'
    | 'contacts'
    | 'tos_uri'
    | 'policy_uri'
    | 'redirect_uris'
>;

/**
 * What submitting a consent decision answers — for BOTH decisions.
 *
 * Accepting and denying return the same shape and the same HTTP 200; the
 * outcome is carried inside `url`, which on a denial is the client's
 * `redirect_uri` with RFC 6749 §4.1.2.1 `error=access_denied` appended. So
 * `redirect` is `true` on every success and is not the accept/deny signal —
 * read `url`.
 */
export interface OAuthConsentResult {
    /** Always `true`; the provider's own type declares the literal. */
    redirect: true;
    /** Absolute URL the caller must navigate the user agent to. */
    url: string;
}

/**
 * One AI assistant (OAuth client) a person has authorized: a consent they
 * granted on the consent page, as `oauth.authorizedClients.list()` and
 * `oauth.authorizedClients.listForUser()` answer it.
 *
 * Exactly these members. Nothing here identifies or reconstructs a token: no
 * access-token, refresh-token or authorization-code value or id, no client
 * secret, no session.
 */
export interface AuthorizedClient {
    /** The consent's own id — the key `oauth.authorizedClients.withdraw()` takes to withdraw it. */
    id: string;
    /** The OAuth client the grant is for. */
    clientId: string;
    /** The client's display name; `null` when it declares none. */
    name: string | null;
    /** What the person granted. */
    scopes: string[];
    /** The organization the grant is held in; `null` when none was active when it was granted. */
    organizationId: string | null;
    /** When the grant was made (ISO 8601); `null` when the row carries no readable time. */
    authorizedAt: string | null;
    /**
     * The START of the most recent clock hour in which the client made a
     * verified MCP call under this grant (ISO 8601) — the server records it at
     * hour granularity, so it means "used during the hour starting at", never a
     * precise moment. `null` when no use has been recorded.
     */
    lastUsedAt: string | null;
}

/** What both `oauth.authorizedClients` reads answer. */
export interface AuthorizedClientsList {
    /** Newest grant first. */
    clients: AuthorizedClient[];
    /** `true` when the person holds more grants than the server answers in one read (200). */
    truncated: boolean;
}

/** What both `oauth.authorizedClients` withdraws answer: the consent that was withdrawn. */
export interface AuthorizedClientWithdrawal {
    /** The consent id the request named. */
    id: string;
}

/**
 * The user object better-auth puts on the wire from the `auth.*` routes that
 * echo one — `changePassword`, `verifyEmail` (on a change-email verification),
 * `twoFactor.verifyTotp` and `twoFactor.verifyBackupCode`. Served BARE by
 * better-auth (no `{ success, data }` envelope), camelCase, and exactly the
 * columns better-auth's own user schema declares: the serialiser
 * (`parseUserOutput`) walks that schema and nothing else, so ObjectStack's
 * extra `sys_user` columns (`locale`, `must_change_password`, …) never appear
 * here even though they sit on the same row.
 *
 * ⚠️ **Timestamps are ISO-8601 strings, never `Date`** (maintainer ruling on
 * #12104). The adapter is declared `supportsDates: false`, better-auth revives
 * the stored string into a `Date` server-side, and `JSON.stringify` puts an
 * ISO string back on the wire — measured `"createdAt":"2026-09-07T07:02:20.593Z"`
 * on a real SQL driver. There is no revival layer in this SDK; `new Date(x)`
 * is the caller's own step.
 *
 * A nullable column arrives as `null` on the SQL drivers (measured on
 * better-sqlite3: `"image":null`, `"banReason":null`) and as an ABSENT key on
 * a store that does not materialise an unset column (measured on the
 * in-memory engine) — hence `?: … | null` on every one of them.
 *
 * The plugin-conditional members below are on the wire only when the server
 * enables the better-auth plugin that declares them; each was measured both
 * with and without its plugin. No index signature: one would erase every
 * precise member beside it.
 */
export interface AuthWireUser {
    id: string;
    name: string;
    email: string;
    emailVerified: boolean;
    /** Avatar URL — `null` (SQL) or absent (document store) when unset. */
    image?: string | null;
    /** ISO-8601. */
    createdAt: string;
    /** ISO-8601. */
    updatedAt: string;
    /** `twoFactor` plugin only. */
    twoFactorEnabled?: boolean;
    /**
     * `admin` plugin only. An open string: the vocabulary is the deployment's
     * (`'user'` is the plugin's default), so no union is declared.
     */
    role?: string | null;
    /** `admin` plugin only; the plugin defaults it to `false`. */
    banned?: boolean | null;
    /** `admin` plugin only. */
    banReason?: string | null;
    /** `admin` plugin only. ISO-8601 when set. */
    banExpires?: string | null;
    /** `phoneNumber` plugin only. */
    phoneNumber?: string | null;
    /** `phoneNumber` plugin only; the plugin defaults it to `false`. */
    phoneNumberVerified?: boolean | null;
}

/**
 * `{ status: true }` — better-auth's receipt on the routes of the `auth.*`
 * family that carry no payload: `updateUser`, `changeEmail`,
 * `sendVerificationEmail`, `sessions.revoke` / `revokeOthers` / `revokeAll`,
 * `twoFactor.disable` and `accounts.unlink`. Every one of those handlers ends
 * `ctx.json({ status: true })` — read in the vendor's source and measured on
 * all eight against a real server — so the literal IS the wire fact: the
 * value never carries `false`. A refusal is a 4xx, which `this.fetch` raises
 * as a throw before any receipt exists.
 *
 * ⚠️ `updateUser` does NOT echo the updated user, whatever its OpenAPI stub
 * says: the handler answers this receipt and puts the new fields into the
 * session cookie. Re-read `me()` for the new values.
 */
export interface AuthStatusReceipt {
    status: true;
}

/**
 * What `POST /change-password` answers.
 */
export interface AuthPasswordChangeResult {
    /**
     * ⚠️ SECRET — an unsigned session token. When `revokeOtherSessions: true`
     * made the server rotate the caller's session this is the NEW session's
     * token (every other session is gone and the cookie the caller held is
     * dead); `null` otherwise.
     *
     * A bearer-mode caller no longer has to store it by hand: `changePassword`
     * adopts a non-null value into the client's own credential before it
     * resolves, the way `login()` adopts the token it is handed. The field is
     * unchanged and still echoed, for a caller that keeps its own store.
     */
    token: string | null;
    /** The caller, as better-auth's session held it when the write ran. */
    user: AuthWireUser;
}

/**
 * What `GET /verify-email` answers when it answers JSON — i.e. when the call
 * carries no `callbackURL`. With one, the route answers a 302 to that URL with
 * an EMPTY body (measured), and what `res.json()` then parses is whatever the
 * callback target serves — so a caller that wants this receipt omits
 * `callbackURL`.
 */
export interface AuthEmailVerificationResult {
    /**
     * Always `true`; a bad or expired token is a 401 raised by `this.fetch`.
     * A request that would sign in an account with an enrolled second factor
     * answers the two-factor challenge (`twoFactorRedirect`) instead of this
     * receipt: no one-time code or sign-in link alone signs such an account in.
     */
    status: true;
    /**
     * The updated user when the token was minted by `changeEmail` (the address
     * has changed and `emailVerified` is `true`); `null` when the token
     * verified the CURRENT address — on the first verification and on every
     * repeat of it alike.
     */
    user: AuthWireUser | null;
}

/**
 * What `POST /two-factor/verify-totp` and `POST /two-factor/verify-backup-code`
 * answer on success, on both lanes (a signed-in user confirming a factor, and
 * a sign-in challenge being completed).
 */
export interface AuthTwoFactorVerificationResult {
    /**
     * ⚠️ SECRET — the unsigned token of the session the caller now holds,
     * accepted as a bearer. On the enrolment lane the vendor rotates the
     * session mid-request; the value here is the LIVE one (plugin-auth's
     * `two-factor-rotated-token-echo` repairs the vendor's stale echo).
     * Through this SDK `verifyBackupCode` cannot send `disableSession`, so
     * the token is always present.
     *
     * `verifyTotp` adopts it into the client's own credential; `verifyBackupCode`
     * does NOT, and the asymmetry is the wire fact rather than an omission —
     * `/two-factor/verify-backup-code` never rotates, so what it echoes is the
     * session the caller is already presenting.
     */
    token: string;
    /**
     * The caller, as the row stands when the response is written. The vendor
     * echoes the user from its PRE-rotation snapshot on the enrolment lane, so
     * `twoFactorEnabled` used to read `false` here although the flag had just
     * flipped server-side; plugin-auth's `two-factor-rotated-token-echo`
     * repairs that member from the row on the same rotating routes it repairs
     * `token` on, so no second read is needed. The payload's shape is
     * unchanged — the repair corrects values only.
     */
    user: AuthWireUser;
}

/**
 * What ObjectStack's own `POST /set-initial-password` mount answers on success
 * — the platform envelope, not better-auth's `{ status }` receipt, because the
 * route is an ObjectStack wrapper around the vendor's server-only
 * `auth.api.setPassword`. Its refusals (`409 PASSWORD_ALREADY_SET`, `400`,
 * `401`) carry `{ success: false, error: { code, message } }` and are raised
 * by `this.fetch`, so `success` is never `false` here.
 */
export interface AuthSetInitialPasswordResult {
    success: true;
}

/**
 * The columns every organization answer of the `organizations.*` family
 * carries, served BARE (no `{ success, data }` envelope).
 *
 * ⭐ **This IS `@objectstack/spec/identity`'s `Organization`** — relayed, not
 * transcribed (#18728, maintainer ruling C batch #158 item 4). The two
 * divergences that used to make the published schema unable to parse a served
 * body are closed at their own ends:
 *
 *  - **`metadata` is DECODED.** plugin-auth's data adapter decodes
 *    `sys_organization.metadata` from its stored JSON text into an object on
 *    every route that reads the row back (`setActive`, `get`, `delete`,
 *    `list`), and omits the key when the column is unset — so the object the
 *    spec declares is what arrives. Previously only the two write echoes
 *    decoded it; see `organization-metadata-decode.ts` in plugin-auth for why
 *    the seam is the adapter's read verbs and why it must not touch the write
 *    ones.
 *  - **`updatedAt` is OPTIONAL in the spec**, which is the ruling's own
 *    fallback A: the wire is better-auth's own serializer and its documented
 *    organization shape declares no `updatedAt`, so the schema aligns to the
 *    documented wire. In practice the key is ABSENT on every route of this
 *    family — the vendor's `transformOutput` emits declared fields only, so
 *    `sys_organization.updated_at` never reaches it even though the column
 *    exists. Read it as "may be absent", and expect absent.
 *
 * ⚠️ **`createdAt` is an ISO-8601 string, never `Date`** (maintainer ruling on
 * #12104): the adapter is declared `supportsDates: false`, better-auth revives
 * the stored string into a `Date` server-side, and `JSON.stringify` puts an
 * ISO string back on the wire — measured `"createdAt":"2026-09-07T09:27:01.545Z"`.
 * There is no revival layer in this SDK; `new Date(x)` is the caller's step.
 *
 * ⚠️ `logo` is `null` (SQL) or absent (a store that does not materialise an
 * unset column) when never set — the `.nullish()` arm PR #18718 landed.
 */
export type OrganizationWire = Organization;

/**
 * The organization as the two WRITE routes echo it back — `create` and
 * `update`. An unset `metadata` is ABSENT here (the handlers fold it to
 * `undefined`), never `null`.
 *
 * ⭐ Since #18728 this is the SAME shape as {@link OrganizationWire}: the read
 * routes decode `metadata` too and omit it when unset, so the two used to
 * differ only in that one member and no longer differ at all. The name is kept
 * — it is published SDK surface, and it still records WHICH routes these are
 * (the write echoes decode in better-auth's own organization adapter,
 * `JSON.parse` on create and `parseJSON` on update, independently of the
 * producer fix on the read side).
 */
export interface OrganizationEchoWire extends Omit<OrganizationWire, 'metadata'> {
    /** Decoded object; absent when unset. */
    metadata?: Record<string, unknown>;
}

/**
 * A membership row as better-auth serves it — its own member schema, nothing
 * of ObjectStack's `sys_member` beyond it.
 *
 * ⭐ **This IS `@objectstack/spec/identity`'s `Member`** — relayed, not
 * transcribed (#18728, ruling C's fallback A). `updatedAt` is optional in the
 * spec and absent on this wire, for two reasons that stack: better-auth's
 * `member` model declares no such field, and `sys_member` provisions no
 * `updated_at` column to serve from either (it is `managedBy: 'better-auth'`,
 * so the audit family is not injected).
 *
 * `role` is one of the closed ADR-0108 vocabulary (`owner` / `admin` /
 * `delegated_admin` / `member`), typed `string` because the wire mirrors the
 * vendor's column, not because the set is open; the platform refuses a
 * multi-role (`'admin,member'`) at the door with `400 VALIDATION_FAILED`.
 *
 * ⚠️ `createdAt` is an ISO-8601 string, never `Date` — see
 * {@link OrganizationWire}.
 */
export type OrganizationMemberWire = Member;

/**
 * The four-column user projection better-auth hand-picks onto a member on the
 * routes that join the user (`listMembers`, `get`, `getActiveMember`, `leave`,
 * `removeMember` by email) — exactly these four, never the full user.
 */
export interface OrganizationMemberUserWire {
    id: string;
    name: string;
    email: string;
    /** `null` (SQL) or absent (document store) when unset. */
    image?: string | null;
}

/** A membership row with its user joined on. */
export interface OrganizationMemberWithUserWire extends OrganizationMemberWire {
    user: OrganizationMemberUserWire;
}

/**
 * What `POST /organization/create` answers: the new organization (metadata
 * decoded) plus `members`, which is ALWAYS exactly one row — the creator's
 * `owner` membership (the handler answers the literal `[member]`). The default
 * team the server also mints (teams are enabled on this platform) is NOT
 * echoed; read it through `get`.
 */
export interface OrganizationCreateResult extends OrganizationEchoWire {
    members: [OrganizationMemberWire];
}

/**
 * The team row as better-auth serves it from `teams.create` / `teams.update`.
 * `updatedAt` is on the wire from both, for two different reasons: the
 * `create-team` handler writes `updatedAt: new Date()` itself, while the
 * `update-team` handler writes NO timestamp of its own (its update is
 * `{ name, ...additionalFields }`) — the value comes from better-auth's team
 * schema, which declares `updatedAt` with an `onUpdate` default the adapter
 * applies on every update of the model, with the platform's own audit stamping
 * of `sys_team.updated_at` behind it. Measured: `update-team` on the default
 * team (which the vendor creates without `updatedAt`) answered a fresh
 * `updatedAt` on a real SQL driver and on an engine with no platform stamping
 * in the loop at all. The vendor's `memberCount` column is stripped on these
 * routes — but NOT inside `get`, see {@link OrganizationFullTeamWire}.
 */
export interface OrganizationTeamWire {
    id: string;
    name: string;
    organizationId: string;
    /** ISO-8601. */
    createdAt: string;
    /** ISO-8601. */
    updatedAt: string;
}

/**
 * The team rows inside `get(...).teams`. Two differences from
 * {@link OrganizationTeamWire}: the full-organization join does not strip the
 * vendor's `memberCount` (measured), and the default team minted at
 * organization creation is written without `updatedAt` by the vendor, so on
 * this row the value is the platform's own `sys_team.updated_at` stamp rather
 * than better-auth's (measured at rest on a real SQL driver before any
 * update). `updatedAt` is optional here as the safe direction for a store
 * without that stamping; the only place it was observed absent was a
 * hand-rolled test fake, never a real driver.
 */
export interface OrganizationFullTeamWire extends Omit<OrganizationTeamWire, 'updatedAt'> {
    /** ISO-8601 when present. */
    updatedAt?: string;
    memberCount: number;
}

/**
 * An invitation row as better-auth serves it: its invitation schema plus the
 * two `additionalFields` ObjectStack declares on it (`businessUnitId`,
 * `positions` — the ADR-0105 D8 placement intent), which arrive `null` on
 * SQL and absent on a document store when unset.
 *
 * ⭐ **`@objectstack/spec/identity`'s `Invitation` IS relayed** — every column
 * the spec declares comes from it (#18728, ruling C's fallback A), with
 * `status` narrowed per route by the `Status` parameter where the handler pins
 * it and the three platform-side members added on top. A served body parses
 * through `InvitationSchema` clean: the schema is a plain (non-strict) object,
 * so the three extra keys are stripped rather than refused.
 *
 * `updatedAt` is optional in the spec and absent on this wire for the same two
 * stacking reasons as {@link OrganizationMemberWire}: better-auth's
 * `invitation` model declares no such field, and `sys_invitation` provisions no
 * `updated_at` column.
 *
 * `teamId` is the comma-joined list of team ids the invitee joins on accept,
 * `null` when none (the handler writes the `null` explicitly).
 */
export type OrganizationInvitationWire<Status extends InvitationStatus = InvitationStatus> =
    Omit<Invitation, 'status'> & {
        status: Status;
        teamId: string | null;
        /** ADR-0105 D8 placement: `null` (SQL) or absent when the invitation carries none. */
        businessUnitId?: string | null;
        /** ADR-0105 D8 placement: `null` (SQL) or absent when the invitation carries none. */
        positions?: string[] | null;
    };

/** What `POST /organization/accept-invitation` answers. */
export interface OrganizationInvitationAcceptResult {
    invitation: OrganizationInvitationWire<'accepted'>;
    /** The membership just created for the caller — bare, no `user` joined. */
    member: OrganizationMemberWire;
}

/**
 * What `POST /organization/reject-invitation` answers. `member` is the
 * literal `null` — the vendor keeps the key for symmetry with accept.
 */
export interface OrganizationInvitationRejectResult {
    invitation: OrganizationInvitationWire<'rejected'>;
    member: null;
}

/** What `GET /organization/list-members` answers. */
export interface OrganizationMembersPage {
    members: OrganizationMemberWithUserWire[];
    /** Total members in the organization, independent of the page. */
    total: number;
}

/**
 * What `POST /organization/remove-member` answers. ⚠️ `user` is on the wire
 * ONLY when the member was addressed by EMAIL: that path answers the
 * user-joined row, while the by-id path explicitly strips the join before
 * answering (measured both ways). The vendor's OpenAPI stub omits `user`
 * entirely.
 */
export interface OrganizationRemoveMemberResult {
    member: OrganizationMemberWire & { user?: OrganizationMemberUserWire };
}

/**
 * What `GET /organization/get-full-organization` answers: the row (metadata
 * decoded, see {@link OrganizationWire}) plus every invitation of any status,
 * every member with its user joined, and — because this platform mounts the
 * organization plugin with `teams: { enabled: true }` unconditionally — the
 * organization's teams.
 */
export interface OrganizationFullWire extends OrganizationWire {
    invitations: OrganizationInvitationWire[];
    members: OrganizationMemberWithUserWire[];
    teams: OrganizationFullTeamWire[];
}

/** A team membership row as `teams.addMember` answers it (idempotent: re-adding answers the same row). */
export interface OrganizationTeamMemberWire {
    id: string;
    teamId: string;
    userId: string;
    /** ISO-8601. */
    createdAt: string;
}

/** The literal receipt `POST /organization/remove-team` answers; a refusal is a thrown 4xx. */
export interface OrganizationTeamRemovedReceipt {
    message: 'Team removed successfully.';
}

/** The literal receipt `POST /organization/remove-team-member` answers; a refusal is a thrown 4xx. */
export interface OrganizationTeamMemberRemovedReceipt {
    message: 'Team member removed successfully.';
}

/**
 * The conventional CRUD data prefix — `CrudEndpointsConfigSchema.dataPrefix`
 * in `packages/spec` declares `.default('/data')`, and REST mounts every data
 * route under `${basePath}${crud.dataPrefix}`.
 *
 * This is the same kind of value as the `routeMap` conventions below: what the
 * SDK falls back to when discovery has not told it otherwise, NOT a competing
 * source of truth. `_dataPrefix()` prefers the advertised value in every case
 * where it can read one.
 */
const DEFAULT_DATA_PREFIX = '/data';

/**
 * The conventional metadata prefix — `MetadataEndpointsConfigSchema.prefix`
 * in `packages/spec` declares `.default('/meta')`, and REST mounts every
 * metadata route under `${basePath}${metadata.prefix}`.
 *
 * The exact sibling of {@link DEFAULT_DATA_PREFIX}, and the same kind of
 * value: what the SDK falls back to when discovery has not told it otherwise,
 * NOT a competing source of truth. `_metaPrefix()` prefers the advertised
 * value in every case where it can read one.
 */
const DEFAULT_META_PREFIX = '/meta';

/**
 * The longest query string `data.export` puts in an address. Under the 8 KB a
 * proxy commonly allows for the whole request line, with room left for the
 * host's path prefix. The Console's data adapter draws the same line for its
 * list reads and exports (`@object-ui/data-objectstack`, `find-request.ts`).
 */
const MAX_EXPORT_QUERY_LENGTH = 6000;

/**
 * The response header better-auth's `bearer()` plugin puts a freshly installed
 * session token in — the SIGNED `<token>.<sig>` form, emitted on every response
 * that stages a session cookie, and added to `Access-Control-Expose-Headers` by
 * the plugin itself so a cross-origin caller can read it.
 *
 * Read on exactly one route (`twoFactor.disable`), for the reason
 * {@link ObjectStackClient.adoptRotatedSessionToken} states. Not exported: it
 * names a vendor wire detail, not a capability this SDK offers.
 */
const SET_AUTH_TOKEN_HEADER = 'set-auth-token';

/**
 * Lift better-auth's bare answer into the `SessionResponse` envelope the four
 * `auth.*` methods that read these routes declare (#16760, #17234).
 *
 * `/api/v1/auth/*` is better-auth's own byte stream — plugin-auth mounts one
 * catch-all straight onto its handler — and better-auth does not use
 * ObjectStack's REST envelope. Measured against a real `AuthManager`
 * (better-auth 1.7.3, organization plugin) over a real `ObjectQL` on a real
 * `SqliteWasmDriver`, these are the three bodies this helper is handed:
 *
 * ```
 * GET  /api/v1/auth/get-session   (signed in) -> 200 {"user":{…},"session":{…,"token":"…"}}
 * POST /api/v1/auth/sign-up/email             -> 200 {"token":"…","user":{…}}
 * POST /api/v1/auth/sign-in/email             -> 200 {"redirect":false,"token":"…","user":{…}}
 * ```
 *
 * ⚠️ The ANONYMOUS `/get-session` answer is not a fourth body this helper is
 * handed, and has not been since #17881 (`374d9d3afa`). `plugin-auth`'s
 * `refuseAnonymousSession` converts better-auth's `200` + literal `null` into
 * the declared ADR-0112 refusal on the way out (#17238):
 *
 * ```
 * GET  /api/v1/auth/get-session   (anonymous) -> 401 {"success":false,"error":{"code":"UNAUTHENTICATED",…}}
 * ```
 *
 * The SDK's shared `fetch` wrapper throws on any non-2xx, so that answer
 * reaches a caller as a REJECTION carrying `code: 'UNAUTHENTICATED'` and
 * `httpStatus: 401` and never arrives at this lift at all.
 *
 * The two families carry DISJOINT payload members — `/get-session` has the
 * session and no top-level token, the two credential routes have the token and
 * no session — so the lift copies the members a body actually has instead of
 * writing a fixed triple.
 *
 * Three properties this deliberately has:
 *
 * - **`success` is filled, not only `data`.** `SessionResponseSchema` is
 *   `BaseResponseSchema.extend(…)` and that base declares `success` as a
 *   REQUIRED boolean, so a body carrying `data` alone still does not parse as
 *   the type the method advertises. A producer that sent its own `success`
 *   keeps it — the spread below runs after the default.
 * - **The raw keys are kept, not replaced.** `{ …body, data }`. `.user` is the
 *   read callers have been using all along while the declared `.data.user` was
 *   `undefined`, and dropping it would break those callers in order to fix a
 *   type they were already working around.
 * - **`data.token` is carried from the body's OWN top-level `token`, and is
 *   never synthesized from `session.token`.** `login` / `register` are handed a
 *   credential in the body and put it here, which is where `login` reads it
 *   back from to arm `this.token`; `/get-session` is handed none and gets no
 *   `data.token` at all. The two spellings a session has are the UNSIGNED
 *   token and the SIGNED `token.signature` form, and the split is by CARRIER,
 *   not by method: measured on one sign-in, the response BODY's `token` and the
 *   `session.token` a following `/get-session` serves are the same unsigned
 *   string, while the SIGNED form is the one `bearer()` publishes in the
 *   `set-auth-token` RESPONSE HEADER. So synthesizing `data.token` from a
 *   session would not change which credential lands here — it would invent a
 *   `token` on a route that served none, which is a different lie.
 *
 * ⚠️ **`data.session` on `/sign-in|sign-up/email` is no longer residue —
 * closed server-side (#17234).** Those two routes now serve a `session`
 * member too: `plugin-auth`'s `after` hook (`session-envelope-completion.ts`)
 * reads the row `internalAdapter.createSession` already committed, back by
 * the response's OWN token — the same seam `/get-session` uses — and attaches
 * it, rather than this lift inventing one. So `login` and `register` now
 * parse as the full declared `SessionResponse`. The one gap that remained
 * when this was written — `data.user.image` served `null` against a declared
 * `string | undefined` — closed with #17235, which widened that declaration
 * to `z.string().nullish()`; the residue list those two routes are pinned
 * against (`auth-login-register-envelope.test.ts` ②) is now empty. This does
 * not touch the `data.token` rule above: `session.token` is the SAME unsigned
 * string the body's own `token` already carried, not a second credential, and
 * `data.token` is still never synthesized FROM a session.
 *
 * The `!body` guard no longer carries the anonymous answer — since #17881 that
 * answer is a rejection and never reaches this lift. The guard stays as the
 * defensive branch it always was: a 2xx body that is `null`, or not an object,
 * is handed back untouched rather than wrapped into a signed-in-looking
 * envelope that no session backs. The anonymous case is closed at the
 * PRODUCER, which is what #17238 ruled — `SessionResponseSchema` and every
 * published return annotation in this family are UNTOUCHED, rather than
 * widened to grow an arm meaning "nobody is signed in".
 */
const normalizeSessionResponse = (raw: unknown): SessionResponse => {
  const body = raw as
    | { user?: unknown; session?: unknown; token?: unknown; data?: unknown }
    | null;
  // Already enveloped, or nothing recognisable to lift: hand it back untouched
  // rather than inventing a `data` this response never carried.
  if (!body || typeof body !== 'object') return body as unknown as SessionResponse;
  if (body.data !== undefined) return body as unknown as SessionResponse;
  if (body.user === undefined && body.session === undefined && body.token === undefined) {
    return body as unknown as SessionResponse;
  }
  // Only the members this body really carries. The two route families answer
  // disjoint sets (`{ user, session }` vs `{ token, user }`), so writing all
  // three unconditionally would file an `undefined` under a key the route never
  // served — and for `token` that is the difference between "this body carries
  // no credential" and "this SDK dropped the credential it was handed".
  const data: { user?: unknown; session?: unknown; token?: unknown } = {};
  if (body.user !== undefined) data.user = body.user;
  if (body.session !== undefined) data.session = body.session;
  if (body.token !== undefined) data.token = body.token;
  return { success: true, ...body, data } as unknown as SessionResponse;
};

export class ObjectStackClient {
  private baseUrl: string;
  private token?: string;
  private environmentId?: string;
  private locale?: string;
  private fetchImpl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  private discoveryInfo?: DiscoveryResult;
  private logger: Logger;
  private realtimeAPI: RealtimeAPI;

  constructor(config: ClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/$/, ''); // Remove trailing slash
    this.token = config.token;
    this.environmentId = config.environmentId;
    this.locale = config.locale;
    this.fetchImpl = config.fetch || globalThis.fetch.bind(globalThis);

    // Initialize logger
    this.logger = config.logger || createLogger({
      level: config.debug ? 'debug' : 'info',
      format: 'pretty'
    });

    // Initialize realtime API
    this.realtimeAPI = new RealtimeAPI(this.baseUrl, this.token);

    this.logger.debug('ObjectStack client created', { baseUrl: this.baseUrl });
  }

  /**
   * Initialize the client by discovering server capabilities.
   */
  async connect() {
    this.logger.debug('Connecting to ObjectStack server', { baseUrl: this.baseUrl });

    try {
      let data: DiscoveryResult | undefined;

      // 1. Try Protocol-standard Discovery Path /api/v1/discovery (primary)
      try {
        const discoveryUrl = `${this.baseUrl}/api/v1/discovery`;
        this.logger.debug('Probing protocol-standard discovery endpoint', { url: discoveryUrl });
        const res = await this.fetchImpl(discoveryUrl);
        if (res.ok) {
          const body = await res.json();
          data = body.data || body;
          this.logger.debug('Discovered via /api/v1/discovery');
        }
      } catch (e) {
        this.logger.debug('Protocol-standard discovery probe failed', { error: (e as Error).message });
      }

      // 2. Fallback to Standard Discovery (.well-known)
      if (!data) {
        let wellKnownUrl: string;
        try {
          // If baseUrl is absolute, get origin
          const url = new URL(this.baseUrl);
          wellKnownUrl = `${url.origin}/.well-known/objectstack`;
        } catch {
          // If baseUrl is relative, use absolute path from root
          wellKnownUrl = '/.well-known/objectstack';
        }

        this.logger.debug('Falling back to .well-known discovery', { url: wellKnownUrl });
        const res = await this.fetchImpl(wellKnownUrl);
        if (!res.ok) {
           throw new Error(`Failed to connect to ${wellKnownUrl}: ${res.statusText}`);
        }
        const body = await res.json();
        data = body.data || body;
      }

      if (!data) {
         throw new Error('Connection failed: No discovery data returned');
      }

      this.discoveryInfo = data;

      this.logger.info('Connected to ObjectStack server', {
        version: data.version,
        apiName: data.apiName,
        services: data.services
      });

      return data as DiscoveryResult;
    } catch (e) {
      this.logger.error('Failed to connect to ObjectStack server', e as Error, { baseUrl: this.baseUrl });
      throw e;
    }
  }

  /**
   * Well-known capability flags discovered from the server.
   *
   * Returns `undefined` only when the client has not connected (or the server
   * returned no `capabilities` block at all). Otherwise **every** flag in the
   * vocabulary is present and boolean — see below.
   *
   * The server may return capabilities in hierarchical format
   * `{ key: { enabled: boolean } }` or flat boolean format `{ key: boolean }`.
   * This getter normalizes both to flat `WellKnownCapabilities`.
   *
   * ## [#5672] The type used to lie; now it does not
   *
   * This getter copied whatever keys the server happened to send and then
   * ASSERTED the result was a `WellKnownCapabilities`
   * (`result as unknown as WellKnownCapabilities`). The two discovery
   * producers filled disjoint key sets, so against a dispatcher-served host
   * `client.capabilities.transactionalBatch` was statically `boolean` and
   * actually `undefined` — as were `comments`, `cron`, `export` and
   * `chunkedUpload`. Every consumer that trusted the type got `undefined`
   * where it had been promised a boolean.
   *
   * The fix is not a wider return type: it is to stop copying the server's key
   * set. This iterates {@link WELL_KNOWN_CAPABILITY_KEYS} — the vocabulary
   * derived from `WellKnownCapabilitiesSchema` itself — so the returned object
   * has exactly the declared keys, all boolean, BY CONSTRUCTION. The assertion
   * is gone because there is nothing left to assert. Add a key to the spec and
   * this getter reports it with no edit here.
   *
   * Two deliberate reading rules:
   *
   * * **A key the server omits reads `false`**, matching the wire contract's
   *   own rule (ruling A: an undelivered capability is `enabled: false`). Since
   *   protocol 18 every conforming producer sends every key, so this only
   *   applies to a server that predates the vocabulary — and for a capability
   *   flag, "assume absent" is the fail-closed direction: a consumer skips the
   *   feature instead of calling an endpoint that may not exist.
   * * **Only a real `true` counts.** A non-boolean (`"yes"`, `1`) is off-spec
   *   on a machine-readable surface, and coercing it would fossilise a second
   *   dialect in the consumer — exactly the tolerance Prime Directive #12
   *   forbids. It reads `false` and the producer's conformance gate is the
   *   place that says so out loud.
   */
  get capabilities(): WellKnownCapabilities | undefined {
    const raw = this.discoveryInfo?.capabilities;
    if (!raw) return undefined;
    const source = raw as Record<string, unknown>;
    // Seeded empty and filled from the vocabulary's own key list, which is why
    // the result really is a complete `WellKnownCapabilities` when the loop ends.
    const flags = {} as WellKnownCapabilities;
    for (const key of WELL_KNOWN_CAPABILITY_KEYS) {
      const value = source[key];
      flags[key] = typeof value === 'object' && value !== null
        ? (value as { enabled?: unknown }).enabled === true
        : value === true;
    }
    return flags;
  }

  /**
   * Metadata Operations
   */
  meta = {
    /**
     * Get all available metadata types
     * Returns types like 'object', 'plugin', 'view', etc.
     */
    getTypes: async (): Promise<GetMetaTypesResponse> => {
        const route = this.getRoute('metadata');
        const res = await this.fetch(`${this.baseUrl}${route}`);
        return this.unwrapResponse<GetMetaTypesResponse>(res);
    },

    /**
     * Get all items of a specific metadata type
     * @param type - Metadata type name (e.g., 'object', 'plugin')
     * @param options - Optional filters: `packageId` scopes the list to one
     *   package; `names` narrows it to the items of those names, in ONE request
     *   (sent as `?names=a,b,c`). A name that matches no item is simply absent
     *   from the answer. An empty `names` array is sent as an empty filter,
     *   which the server refuses with `400`; leave `names` out to list every item.
     *   `include` asks for what the list leaves out by default (`?include=`):
     *   `'content'` keeps each `doc`'s body (ADR-0046), `'grants'` adds each
     *   `position`'s grants, `'usage'` each `permission` set's positions and people.
     */
    getItems: async (type: string, options?: MetaItemsListOptions): Promise<GetMetaItemsResponse> => {
        const route = this.getRoute('metadata');
        const params = new URLSearchParams();
        if (options?.packageId) params.set('package', options.packageId);
        if (options?.names !== undefined) params.set('names', options.names.join(','));
        if (options?.include) params.set('include', options.include);
        const qs = params.toString();
        const url = `${this.baseUrl}${route}/${type}${qs ? `?${qs}` : ''}`;
        const res = await this.fetch(url);
        return this.unwrapResponse<GetMetaItemsResponse>(res);
    },

    /**
     * Get a specific metadata item by type and name
     * @param type - Metadata type (e.g., 'object', 'plugin')
     * @param name - Item name (snake_case identifier)
     * @param options - Optional qualifiers: `packageId` (`?package=`) names
     *   the holding package by id, exactly; `namespace` names it by its
     *   manifest namespace, or `'_env'` for the environment's own item, and
     *   reads the qualified path `GET /meta/:type/:ns/:name` (ADR-0150 D5).
     *   Send one of the two: the door refuses both on one read with `400`.
     *   [ADR-0150 D3] `callerPackage` (`?callerPackage=`, `dataset` only) is
     *   the READER's package instead — a dashboard, report or chart of that
     *   package naming the item: the name resolves from it (its own item, else
     *   the unique holder in its declared dependency closure plus `sys`, else
     *   `409 RESOURCE_CONFLICT` naming the candidates). The door refuses it
     *   `400` beside `packageId` or `namespace`, and on any other type.
     *
     * Answers the spec's `GetMetaItemResponseSchema` envelope: the metadata
     * document lives under `item`, NOT spread at the top level. Naming that
     * type here is honest only because #5563 converged every serving path on
     * it — the cached path (the default one) used to answer the bare document,
     * so before that convergence no annotation could describe both (#5545).
     *
     * When the door refuses the read for its holders (a qualifier whose
     * package holds no item of the name while another holder does, or a name
     * the address cannot tell apart), the promise REJECTS with
     * `409 RESOURCE_CONFLICT` (`err.code`, `err.httpStatus`): `err.message`
     * names every holder, and `err.details.candidates` lists them
     * (`{ kind: 'package', packageId }` or `{ kind: 'environment' }`), so a
     * caller can retry with the one it means; the door never picks one. An item
     * named like one of the door's sub-resources (`history`, `audit`, `diff`,
     * …) has no qualified path, so a `namespace` for it is refused before any
     * request with `400 VALIDATION_ERROR`: read it with `packageId`.
     *
     * [#34777] `state: 'draft'` (`?state=draft`) reads the item's pending
     * DRAFT row instead of the published one: the strict draft read Studio's
     * editor opens, whose `item._diagnostics` carries what publishing that
     * draft would refuse (the runtime gate's verdict, #26707). Beside
     * `packageId` it reads that package's draft. `'active'` is the default
     * said out loud and sends nothing, as on `deleteItem`'s `state`: the door
     * reads `state=draft` alone, so a call without it is byte-identical to
     * what this method sent before the member existed.
     */
    getItem: async (
        type: string,
        name: string,
        options?: { packageId?: string; callerPackage?: string; state?: 'active' | 'draft' } & QualifiedAddressOptions,
    ): Promise<GetMetaItemResponse> => {
        const route = this.getRoute('metadata');
        const qualifier = metaItemQualifier(type, name, options);
        const params = new URLSearchParams();
        if (options?.packageId) params.set('package', options.packageId);
        if (options?.callerPackage) params.set('callerPackage', options.callerPackage);
        if (options?.state === 'draft') params.set('state', 'draft');
        const qs = params.toString();
        const url = `${this.baseUrl}${route}/${encodeURIComponent(type)}${qualifier}/${encodeURIComponent(name)}${qs ? `?${qs}` : ''}`;
        const res = await this.fetch(url);
        return this.unwrapResponse<GetMetaItemResponse>(res);
    },

    /**
     * Save a metadata item
     * @param type - Metadata type (e.g., 'object', 'plugin')
     * @param name - Item name
     * @param item - The metadata content to save
     *
     * The resolved `version` is the ADR-0008 optimistic-concurrency token:
     * pass it back as `options.ifMatch` on the next write to the same item —
     * this method sends it as the `If-Match` request header — and a concurrent
     * edit is reported as 409 `metadata_conflict` instead of silently
     * overwriting. Until #11713 that instruction named a header the SDK had no
     * argument for, so a first-party caller who followed it overwrote anyway. It is nameable here only because
     * `SaveMetaItemResponseSchema` declares the full body since #5745 — the
     * declaration used to stop at `{ success, message }`, and annotating
     * against that subset would have hidden the OCC carrier (#5545).
     */
    saveItem: async (
        type: string,
        name: string,
        item: any,
        options?: SaveMetaItemOptions,
    ): Promise<SaveMetaItemResponse> => {
        const route = this.getRoute('metadata');
        // Named `query`, not `qs`. Measured on this file: of 37 `const qs =`
        // bindings, 27 hold a BARE `params.toString()` (the `?` is added at
        // the interpolation site), 8 hold a string that CARRIES its own `?`,
        // and 2 hold a `URLSearchParams` object. One name, three meanings —
        // so a reader cannot tell from `${qs}` whether a `?` is already
        // there, and picking the wrong one builds `…name??force=true` or
        // `…nameforce=true`. This value carries its `?`; the distinct name
        // says so without the reader having to go and look.
        const query = metaSaveQuery(options);
        // The OCC token rides a HEADER, not the query string — see
        // {@link metaSaveHeaders}. `undefined` when unset, and the spread then
        // omits the `headers` key altogether, so a save without `ifMatch`
        // hands `fetch` the same `init` it always did.
        const headers = metaSaveHeaders(options);
        // [commit 7986d973f] ENCODED, like every other `/meta` item address in this file.
        // This site used to leave `type`/`name` RAW so a compound name's slash
        // would survive into a separate path segment and reach
        // `PUT /meta/:type/:section/:name`. That door is retired, and encoding
        // is now the single spelling: a legal name (commit 311433f6b's grammar — snake
        // case, optionally dot-qualified) contains nothing `encodeURIComponent`
        // alters, so this is byte-identical for every name that can be written,
        // and a pre-grammar residue name reaches the single-segment door with
        // its slash intact as `%2F` instead of forking the request.
        const res = await this.fetch(`${this.baseUrl}${route}/${encodeURIComponent(type)}/${encodeURIComponent(name)}${query}`, {
            method: 'PUT',
            body: JSON.stringify(item),
            ...(headers ? { headers } : {}),
        });
        return this.unwrapResponse<SaveMetaItemResponse>(res);
    },

    /**
     * Delete a metadata item — reset it to its artifact default by removing
     * the ADR-0005 customization overlay row.
     *
     * @param type - Metadata type (e.g., 'object', 'plugin')
     * @param name - Item name (snake_case identifier)
     * @param options - {@link DeleteMetaItemOptions}: the ADR-0008 OCC pin
     *   (`ifMatch`), the narrower draft-only discard (`state: 'draft'`), and
     *   the package whose row the delete removes (`packageId`).
     *
     * NAME THE PACKAGE when two packages hold the item. A delete that names
     * none of an item two or more packages hold is refused `409
     * RESOURCE_CONFLICT`, naming them, and nothing is deleted; pass the
     * package whose row you mean as `options.packageId` (`?package=` on the
     * wire), as `saveItem` names the row it writes.
     *
     * PIN THE RESET. This verb destroys a row: unpinned, a reset issued
     * against a version somebody else has already replaced silently destroys
     * their edit and answers 200. Echo the `version` a previous `saveItem`
     * resolved as `options.ifMatch` and the same situation answers `409
     * metadata_conflict` instead — the door has always read the header
     * (`DeleteMetaItemRequest.parentVersion` describes it), this client just
     * had no argument for it until commit cf71d73f8.
     *
     * [#13023] READ `reset`, NEVER `deleted`. This method used to declare
     * `{ type, name, deleted }` — an UNINHABITED shape: the door answers
     * `res.json(result)` with `deleteMetaItem`'s return, and not one of its
     * four branches carries `type`, `name` or `deleted`. So `r.deleted`
     * compiled and read `undefined` on EVERY reset, including the ones that
     * really removed a row, and the SDK's own tests had to cast through `any`
     * to see the truth. The truthful flag is {@link DeleteMetaItemResponse}'s
     * `reset`: `true` means an overlay row was deleted, `false` means none
     * existed and the item was already at its artifact default — exactly the
     * distinction a caller most wants. Same correction #5638 made one door
     * over on `DeleteDataResult`.
     */
    deleteItem: async (
        type: string,
        name: string,
        options?: DeleteMetaItemOptions,
    ): Promise<DeleteMetaItemResponse> => {
        const route = this.getRoute('metadata');
        // `query`, not `qs` — it carries its own `?`; see `saveItem`'s note on
        // the three meanings `qs` holds in this file.
        const query = metaDeleteQuery(options);
        // The OCC token rides a HEADER, not the query string — see
        // {@link metaDeleteHeaders}. `undefined` when unset, and the spread
        // then omits the `headers` key altogether, so an unpinned reset hands
        // `fetch` the same `init` it always did.
        const headers = metaDeleteHeaders(options);
        const res = await this.fetch(`${this.baseUrl}${route}/${encodeURIComponent(type)}/${encodeURIComponent(name)}${query}`, {
            method: 'DELETE',
            ...(headers ? { headers } : {}),
        });
        // The door answers BARE (`res.json(result)`), and `unwrapResponse`
        // strips only a body carrying BOTH a boolean `success` AND a `data`
        // key — this one has no `data` — so the caller receives the door's
        // whole body and the annotation above describes it.
        return this.unwrapResponse<DeleteMetaItemResponse>(res);
    },

    /**
     * Get the durable change-log for a specific metadata item.
     * Returns events recorded in `sys_metadata_history` for every
     * overlay put/delete, ordered by `event_seq` ascending. Non-overlay
     * metadata types return an empty list.
     *
     * [#13523] Returns {@link HistoryMetaItemResponse} — the published
     * declaration (#12005), replacing the inline shape this method carried
     * from before that schema existed. The route answers BARE, so the named
     * type is the whole body, exactly as on the `getAudit` twin.
     *
     * ⚠️ The rebind is NOT field-for-field: the inline shape declared
     * `actor: string` for a door that answers `null` on every
     * system-initiated write (boot sync, migration, scheduled job — the
     * producer's own `rowToEvent`), so a caller that read `actor` without a
     * null check was type-checked against a promise the door never made. It
     * also declared `op` as a plain `string` where the producer's vocabulary
     * is closed, `ref.org` as optional where the producer always writes one,
     * and omitted `ref.version` / `version` / `previousName` entirely. See
     * the card for the field-by-field measurement.
     */
    getHistory: async (
        type: string,
        name: string,
        options?: { sinceSeq?: number; limit?: number },
    ): Promise<HistoryMetaItemResponse> => {
        const route = this.getRoute('metadata');
        const params = new URLSearchParams();
        if (options?.sinceSeq !== undefined) params.set('sinceSeq', String(options.sinceSeq));
        if (options?.limit !== undefined) params.set('limit', String(options.limit));
        const qs = params.toString();
        const url = `${this.baseUrl}${route}/${encodeURIComponent(type)}/${encodeURIComponent(name)}/history${qs ? `?${qs}` : ''}`;
        const res = await this.fetch(url);
        return this.unwrapResponse<HistoryMetaItemResponse>(res);
    },
    
    /**
     * Get object metadata with cache support
     * Supports ETag-based conditional requests for efficient caching
     */
    getCached: async (name: string, cacheOptions?: MetadataCacheRequest): Promise<MetadataCacheResponse> => {
        const route = this.getRoute('metadata');
        const headers: Record<string, string> = {};
        
        if (cacheOptions?.ifNoneMatch) {
          headers['If-None-Match'] = cacheOptions.ifNoneMatch;
        }
        if (cacheOptions?.ifModifiedSince) {
          headers['If-Modified-Since'] = cacheOptions.ifModifiedSince;
        }
        
        // [#27627] The 304 is admitted by the transport; without it `fetch` threw on the
        // non-ok status and the branch below was unreachable.
        const res = await this.fetch(`${this.baseUrl}${route}/object/${name}`, {
          headers
        }, { admitNotModified: true });
        
        // Check for 304 Not Modified
        if (res.status === 304) {
          return {
            notModified: true,
            etag: cacheOptions?.ifNoneMatch ? { 
              value: cacheOptions.ifNoneMatch.replace(/^W\/|"/g, ''),
              weak: cacheOptions.ifNoneMatch.startsWith('W/')
            } : undefined
          };
        }
        
        const data = await res.json();
        const etag = res.headers.get('ETag');
        const lastModified = res.headers.get('Last-Modified');
        
        return {
          data,
          etag: etag ? { 
            value: etag.replace(/^W\/|"/g, ''), 
            weak: etag.startsWith('W/') 
          } : undefined,
          lastModified: lastModified || undefined,
          notModified: false
        };
    },
    
    getView: async (object: string, type: 'list' | 'form' = 'list') => {
        const route = this.getRoute('ui');
        // Path-param dialect (#3611): both surfaces accept it — the dispatcher
        // /ui domain takes /view/:object/:type?, and the REST server mounts
        // ONLY /ui/view/:object/:type. The old ?type= query dialect matched
        // nothing on REST, so it 404'd wherever REST is the serving surface
        // (e.g. project-scoped bases).
        const res = await this.fetch(
            `${this.baseUrl}${route}/view/${encodeURIComponent(object)}/${type}`,
        );
        return this.unwrapResponse(res);
    },

    /* [#3563 PR-5] The three meta routes that had no SDK expression. */

    /**
     * [#12038] Eight of the nine `meta.*` history / diagnostics methods below
     * are BOUND — schema first (`@objectstack/spec/api`), ledger row second,
     * annotation last, the #7294 order — under the recorded five-part ruling
     * (1C · 2C · 3A · 4A · 5A). Each annotation names the PAYLOAD: the value
     * after `unwrapResponse` strips the dispatcher envelope, and the whole
     * bare body where the REST server answers without one, so one type is
     * true on both surfaces.
     *
     * The exception is `migrateStored` (ruling 2C): it stays
     * `unwrapResponse< any >` DELIBERATELY — its report's only named type,
     * `StoredMigrationReport`, lives in `@objectstack/metadata-protocol`,
     * which is not a dependency of this package, and a second declaration in
     * spec would drift against the CLI that renders the same report. Its two
     * ledger rows carry the same note. ⛔ Do not re-declare it here.
     * `migrateRecordCurrencyCodes`, added after the ruling, stays unbound for
     * the same reason (its report type lives in `@objectstack/objectql`) and
     * answers `unknown`, which the caller narrows.
     */

    /**
     * ADR-0033: the published version of a metadata item.
     *
     * [commit 7986d973f] The name is percent-encoded, like every other `/meta` item
     * address in this file. This docblock used to promise the opposite — that
     * a compound name passed through UNENCODED, `getPublished('lead',
     * 'views/all_leads')`, so its slash would reach the compound arity
     * `GET /meta/:type/:section/:name/published`. That arity is retired and a
     * slash-bearing name is refused at the publish door (commit 311433f6b), so there is
     * one spelling and one door.
     */
    getPublished: async (type: string, name: string): Promise<GetPublishedMetaItemResponse> => {
        // [#12038 ruling 1C] `GetPublishedMetaItemResponse` is `unknown` BY
        // RULING, not by omission: the route answers an arbitrary metadata
        // item body, and freezing a union over today's type registry was
        // explicitly refused. Callers narrow with their own type knowledge.
        const route = this.getRoute('metadata');
        const res = await this.fetch(`${this.baseUrl}${route}/${encodeURIComponent(type)}/${encodeURIComponent(name)}/published`);
        return this.unwrapResponse<GetPublishedMetaItemResponse>(res);
    },

    /**
     * ADR-0033: pending drafts — metadata authored (e.g. by an AI) but not
     * yet published, which the active-only item lists hide.
     *
     * `opts.packageId` goes on the wire as `?package=`, the spelling every
     * `/meta` read takes; the door refuses the retired `?packageId=`.
     */
    listDrafts: async (opts?: { packageId?: string; type?: string }): Promise<ListDraftsResponse> => {
        const route = this.getRoute('metadata');
        const params = new URLSearchParams();
        if (opts?.packageId) params.set('package', opts.packageId);
        if (opts?.type) params.set('type', opts.type);
        const qs = params.toString();
        const res = await this.fetch(`${this.baseUrl}${route}/_drafts${qs ? `?${qs}` : ''}`);
        return this.unwrapResponse<ListDraftsResponse>(res);
    },

    /**
     * ADR-0087: rewrite stored `sys_metadata` rows into today's canonical
     * shape — the server-side form of `os migrate meta --stored` (#4327),
     * for operators who cannot reach the deployment's database from a shell.
     *
     * **Preview by default.** Without `apply: true` this reports what it
     * would do and writes nothing; the report is the same
     * `StoredMigrationReport` the CLI renders (`scanned` / `canonical` /
     * `pending` / `rewritten` / `skipped` / `failed`, plus a `rows` list of
     * everything that is not already canonical).
     *
     * Requires the `manage_metadata` capability (403 otherwise) — it rewrites
     * every eligible row in the deployment, not one item.
     *
     * [#12038 ruling 2C] DELIBERATELY UNBOUND — the one method in this family
     * that keeps `unwrapResponse< any >`: `StoredMigrationReport` lives in
     * `@objectstack/metadata-protocol`, which this package does not depend
     * on, and a second declaration in spec would drift against the CLI that
     * renders the same report. Both of its ledger rows carry the same note.
     */
    migrateStored: async (opts?: { apply?: boolean; types?: string[] }) => {
        const route = this.getRoute('metadata');
        const res = await this.fetch(`${this.baseUrl}${route}/_migrate-stored`, {
            method: 'POST',
            body: JSON.stringify({
                ...(opts?.apply === true ? { apply: true } : {}),
                ...(opts?.types && opts.types.length > 0 ? { types: opts.types } : {}),
            }),
        });
        return this.unwrapResponse<any>(res);
    },

    /**
     * ADR-0144: write a currency code into the rows of a `record`-mode amount
     * that hold an amount beside a blank code — the rows stored before the
     * field was switched to `currencyMode: 'record'`. The server-side form of
     * `os migrate record-currency-codes`, for an organization admin with no
     * shell on the deployment's database.
     *
     * **Your current organization only.** The server fills the rows of the
     * caller's current organization and no other; there is no
     * environment-wide form and no organization parameter (each organization
     * has its own home currency). `code` is the one you give, never derived.
     *
     * **Preview by default.** Without `apply: true` it reports what it would
     * write and writes nothing; the report is the one the CLI's `--json`
     * prints (`@objectstack/objectql`'s `RecordCurrencyBackfillReport`:
     * `scannedRecords` / `codeless` / `written` / the two skip counts,
     * `sampleRecordIds`, `applied`, `truncated`, `failures`, `organizations`).
     * `truncated: true` means the walk stopped at its row cap and some rows
     * were not examined.
     *
     * Requires `setup.write` in the current organization (403 otherwise).
     *
     * Unbound for the reason `migrateStored` above is (ruling 2C): the
     * report's named type lives in `@objectstack/objectql`, which this
     * package does not depend on. ⛔ Do not re-declare it here. Answered as
     * `unknown`, not `any`: a new `any` return is refused by
     * `check:exported-any-returns` (`exported-any-returns.json` is
     * shrink-only), and `unknown` makes the caller narrow, as `getPublished`
     * does under ruling 1C.
     */
    migrateRecordCurrencyCodes: async (opts: { object: string; field: string; code: string; apply?: boolean }) => {
        const route = this.getRoute('metadata');
        const res = await this.fetch(`${this.baseUrl}${route}/_migrate-record-currency-codes`, {
            method: 'POST',
            body: JSON.stringify({
                object: opts.object,
                field: opts.field,
                code: opts.code,
                ...(opts.apply === true ? { apply: true } : {}),
            }),
        });
        return this.unwrapResponse<unknown>(res);
    },

    /**
     * ADR-0020 D3.3 FSM introspection: the legal next states for `field`
     * from state `from`, per the object's `state_machine` validation rule.
     * `next` is `null` when no FSM governs the field (or `from` is omitted),
     * `[]` for a declared dead-end state.
     */
    getLegalNextStates: async (object: string, field: string, from?: string) => {
        const route = this.getRoute('metadata');
        const qs = from !== undefined ? `?from=${encodeURIComponent(from)}` : '';
        const res = await this.fetch(
            `${this.baseUrl}${route}/object/${encodeURIComponent(object)}/state/${encodeURIComponent(field)}${qs}`,
        );
        return this.unwrapResponse<{ object: string; field: string; from: string | null; next: string[] | null }>(res);
    },

    /**
     * Cross-type spec-validation sweep: every metadata entry that fails its
     * registered Zod schema. Powers governance dashboards and doctor-style
     * checks. 501s on kernels without `getMetaDiagnostics`.
     */
    getDiagnostics: async (opts?: { type?: string; severity?: 'error' | 'warning'; packageId?: string }): Promise<GetMetaDiagnosticsResponse> => {
        const route = this.getRoute('metadata');
        const params = new URLSearchParams();
        if (opts?.type) params.set('type', opts.type);
        if (opts?.severity) params.set('severity', opts.severity);
        if (opts?.packageId) params.set('package', opts.packageId);
        const qs = params.toString();
        const res = await this.fetch(`${this.baseUrl}${route}/diagnostics${qs ? `?${qs}` : ''}`);
        return this.unwrapResponse<GetMetaDiagnosticsResponse>(res);
    },

    /**
     * Reverse references: metadata items that reference `type`/`name`.
     * `{ references: [] }` on kernels without reference tracking.
     */
    getReferences: async (type: string, name: string): Promise<FindReferencesToMetaResponse> => {
        const route = this.getRoute('metadata');
        const res = await this.fetch(`${this.baseUrl}${route}/${encodeURIComponent(type)}/${encodeURIComponent(name)}/references`);
        return this.unwrapResponse<FindReferencesToMetaResponse>(res);
    },

    /**
     * [#27627] The app metadata bundle: the app and the objects, views, pages
     * and dashboards its navigation reaches, each as its own
     * `GET /meta/{type}/{name}` answers it to this caller, in one request
     * (`GET /meta/app/{appId}/bundle`). An item the caller may not read is
     * absent; an app the caller may not read rejects with the app read's own
     * answer. The response carries a per-caller `ETag` under
     * `Cache-Control: private, no-cache`, so the platform's HTTP cache
     * revalidates it with `If-None-Match`.
     */
    getAppBundle: async (appId: string, cacheOptions?: { ifNoneMatch?: string }): Promise<AppBundleCacheResponse> => {
        // The conditional spelling is `getCached`'s (`MetadataCacheRequest.ifNoneMatch` in,
        // `notModified` + `etag: { value, weak }` out), with the 304 admitted by the transport
        // instead of thrown as a failed request.
        const route = this.getRoute('metadata');
        const res = await this.fetch(
            `${this.baseUrl}${route}/app/${encodeURIComponent(appId)}/bundle`,
            cacheOptions?.ifNoneMatch ? { headers: { 'If-None-Match': cacheOptions.ifNoneMatch } } : {},
            { admitNotModified: true },
        );
        const header = res.headers.get('ETag');
        const etag = header ? { value: header.replace(/^W\/|"/g, ''), weak: header.startsWith('W/') } : undefined;
        if (res.status === 304) return { notModified: true, ...(etag ? { etag } : {}) };
        const data = await this.unwrapResponse<AppMetadataBundleResponse>(res);
        return { notModified: false, data, ...(etag ? { etag } : {}) };
    },

    /**
     * ADR-0046 §6: resolve a book spine against the docs that exist now.
     * An unknown name is treated as a package id (implicit per-package book).
     */
    getBookTree: async (name: string, opts?: { packageId?: string }): Promise<ResolvedBook> => {
        const route = this.getRoute('metadata');
        const qs = opts?.packageId ? `?package=${encodeURIComponent(opts.packageId)}` : '';
        const res = await this.fetch(`${this.baseUrl}${route}/book/${encodeURIComponent(name)}/tree${qs}`);
        return this.unwrapResponse<ResolvedBook>(res);
    },

    /**
     * ADR-0010 §3.6 protection-audit trail for a metadata item: recent
     * save/publish/rollback/delete/reset attempts, allowed and denied.
     * `{ events: [] }` where the audit table is not provisioned.
     */
    getAudit: async (type: string, name: string, opts?: { limit?: number }): Promise<AuditMetaItemResponse> => {
        const route = this.getRoute('metadata');
        const qs = opts?.limit !== undefined ? `?limit=${opts.limit}` : '';
        const res = await this.fetch(`${this.baseUrl}${route}/${encodeURIComponent(type)}/${encodeURIComponent(name)}/audit${qs}`);
        return this.unwrapResponse<AuditMetaItemResponse>(res);
    },

    /**
     * ADR-0033: promote a single item's pending draft overlay to live —
     * the per-item flow beside `packages.publishDrafts`' package-scoped one.
     * 404 `NO_DRAFT` when there is nothing to publish. The name is
     * percent-encoded, like `getItem` — this line used to promise unencoded
     * pass-through for compound names, whose arity is now retired.
     *
     * The resolved `version` is the ADR-0008 optimistic-concurrency token, the
     * same carrier `saveItem` returns and with the same job: pass it back as
     * `saveItem`'s `options.ifMatch`, which sends it as `If-Match` on the next
     * write to the item. It is nameable here only since
     * #7294, which declared `PublishMetaItemResponseSchema` — this method
     * resolved to `any` before that, because the publish door had no
     * declaration at all for a return type to point at.
     *
     * The three `*Applied` receipts are each present only when their side
     * effect ran, and each reports its own `success`: a 200 here means the
     * draft was promoted, NOT that a seed load or a data-plane projection
     * caught up.
     *
     * @param type - Metadata type (e.g., 'view', 'flow')
     * @param name - Item name (snake_case identifier)
     * @param opts - The publish `message`, which rides the request body, and
     *   the package whose draft the publish promotes (`packageId`).
     *
     * NAME THE PACKAGE when the draft you mean is not the one a publish naming
     * none promotes. A publish that names no package promotes the draft a
     * draft save naming no package writes, and is refused in two states, each
     * prescribing `?package=` and publishing nothing: `409 RESOURCE_CONFLICT`,
     * naming the packages, when two or more packages hold the item; and `404
     * NO_DRAFT`, naming the drafts that remain, when the item's one package
     * holds no draft and another package's draft is stored. Pass the package
     * whose draft you mean as `opts.packageId` (`?package=` on the wire), as
     * `saveItem` and `deleteItem` name the row they act on.
     *
     * PIN WHAT YOU PUBLISH when you wrote or read the draft first
     * (`PublishMetaItemRequestSchema`'s two ADR-0008 pins): `draftVersion`
     * names the draft you mean to promote, so a draft another writer changed
     * after you wrote or read it is refused `409 METADATA_CONFLICT` and
     * nothing is published on their behalf; `parentVersion` names the live
     * row you mean to replace. Pass your own draft save's receipt `version`
     * (or the draft read's) as `draftVersion` — never a fresh re-read, which
     * would pin whatever draft is pending now, someone else's included.
     */
    publishItem: async (
        type: string,
        name: string,
        opts?: {
            message?: string;
            /**
             * `?package=<id>` — the software package whose pending draft this
             * publish promotes (`sys_metadata.package_id`, ADR-0048), into
             * that package's active row, and no other package's draft.
             *
             * Omit to name no package: the door then promotes the draft a
             * draft save naming no package writes, and refuses the two states
             * the method's docblock names. Naming the package is what both
             * refusals prescribe.
             *
             * Same member name, same `package` query key and same truthy guard
             * as {@link SaveMetaItemOptions.packageId} and
             * {@link DeleteMetaItemOptions.packageId}: only a non-empty id
             * reaches the wire, and `undefined` and `''` both send nothing.
             * The door reads the value through the same function as the save
             * and delete doors, so it reads `all` as naming no package too;
             * this client forwards the id verbatim and decides nothing about
             * it.
             */
            packageId?: string;
            /**
             * `PublishMetaItemRequestSchema.draftVersion` — the version token
             * of the pending draft this publish means to promote: a draft
             * save's receipt `version` (`saveItem` in draft mode) or the
             * draft read's `version`. Sent as the `draftVersion` member of
             * the publish body, beside `message`. A draft that moved since is
             * refused `409 METADATA_CONFLICT`, its `currentVersion` naming the
             * draft's current token (`null` when no draft is pending any
             * more), and nothing is promoted. Omitted, whichever draft is
             * pending is promoted, as before. An empty string pins nothing and
             * is not sent.
             */
            draftVersion?: string;
            /**
             * `PublishMetaItemRequestSchema.parentVersion` — the version token
             * of the LIVE row this publish means to replace (a publish
             * receipt's `version`, a read's `version`), sent as `If-Match`.
             * `null` asserts that no live row is stored, sent as
             * `If-None-Match: *`. A live row that does not match is refused
             * `409 METADATA_CONFLICT` and nothing is promoted. Omitted, the
             * publish replaces whatever is live, as before. It pins the live
             * row only; the draft's own pin is `draftVersion`, and the two
             * may be sent together (the door judges the draft first). An
             * empty string pins nothing and is not sent, as for
             * `draftVersion`.
             */
            parentVersion?: string | null;
        },
    ): Promise<PublishMetaItemResponse> => {
        const route = this.getRoute('metadata');
        // [#23658] `metaSaveQuery`'s spelling and guard: an empty id names no
        // package, so it is never put on the wire, and an options-less publish
        // stays byte-identical to what this method sent before. `set`, never
        // `append`: the door refuses a repeated `?package=` with a 400.
        const params = new URLSearchParams();
        if (opts?.packageId) params.set('package', opts.packageId);
        const search = params.toString();
        // `query`, not `qs` — it carries its own `?`; see `saveItem`'s note on
        // the three meanings `qs` holds in this file.
        const query = search ? `?${search}` : '';
        // [#37440] The two ADR-0008 pins. `draftVersion` rides the BODY,
        // beside `message` (the REST door reads it there); `parentVersion`
        // rides a HEADER, as on the save and delete doors: a token as
        // `If-Match`, `null` as `If-None-Match: *`. Each is omitted when
        // unset, so an unpinned publish hands `fetch` the same `init` it
        // always did.
        const headers = metaPublishHeaders(opts?.parentVersion);
        const res = await this.fetch(`${this.baseUrl}${route}/${encodeURIComponent(type)}/${encodeURIComponent(name)}/publish${query}`, {
            method: 'POST',
            ...(headers ? { headers } : {}),
            body: JSON.stringify({
                ...(opts?.message ? { message: opts.message } : {}),
                ...(opts?.draftVersion ? { draftVersion: opts.draftVersion } : {}),
            }),
        });
        return this.unwrapResponse<PublishMetaItemResponse>(res);
    },

    /**
     * Restore the body at history version `toVersion` as the new live row.
     */
    rollbackItem: async (type: string, name: string, toVersion: number, opts?: { message?: string }): Promise<RollbackMetaItemResponse> => {
        const route = this.getRoute('metadata');
        const res = await this.fetch(`${this.baseUrl}${route}/${encodeURIComponent(type)}/${encodeURIComponent(name)}/rollback`, {
            method: 'POST',
            body: JSON.stringify({ toVersion, ...(opts?.message ? { message: opts.message } : {}) }),
        });
        return this.unwrapResponse<RollbackMetaItemResponse>(res);
    },

    /**
     * Structural diff between two history versions (`from`/`to`). Omit `to`
     * for the active version; omit `from` for the nearest earlier version
     * whose body differs from the `to` side's.
     */
    diffItem: async (type: string, name: string, opts?: { from?: number; to?: number }): Promise<DiffMetaItemResponse> => {
        const route = this.getRoute('metadata');
        const params = new URLSearchParams();
        if (opts?.from !== undefined) params.set('from', String(opts.from));
        if (opts?.to !== undefined) params.set('to', String(opts.to));
        const qs = params.toString();
        const res = await this.fetch(`${this.baseUrl}${route}/${encodeURIComponent(type)}/${encodeURIComponent(name)}/diff${qs ? `?${qs}` : ''}`);
        return this.unwrapResponse<DiffMetaItemResponse>(res);
    }
  };

  /**
   * Analytics Services
   */
  /**
   * [#13079] EVERY method here resolves to the PAYLOAD — never to the
   * dispatcher's `{ success, data }` envelope.
   *
   * `query` / `meta` / `explain` are dispatcher-served and end
   * `return this.unwrapResponse(res)`, which strips that envelope, exactly as
   * every other dispatcher-served method of this class does. Until #13079
   * they ended `return res.json()`, which strips nothing, and handed the
   * envelope back whole — so their callers alone had to read `.data`
   * (invisible while the methods were erased to `Promise< any >`, stated by
   * the #12104 declarations, converged by the 2026-08-31 ruling on #13079).
   * `queryDataset` is served by `@objectstack/rest` with no envelope at all
   * and keeps `res.json()` — see its docblock; ⛔ it is PROTECTED, not a fifth
   * instance. Either way the caller reads one shape: the producer's declared
   * return.
   */
  analytics = {
    /**
     * Run an `AnalyticsQuery` (`POST /analytics/query`).
     *
     * Resolves to `IAnalyticsService.query`'s declared return — relayed
     * verbatim by the domain (`deps.success(await analyticsService.query(…))`)
     * and unwrapped here. **BREAKING since #13079**: read `result.rows`, not
     * `result.data.rows`; the method used to resolve to the whole envelope.
     *
     * Deliberately bound to the CONTRACT, not to `AnalyticsResultResponse['data']`
     * (`@objectstack/spec/api`). When #12104 wrote this annotation the schema
     * was a stale projection — its `data.fields` declared `{ name, type }`
     * only, while the contract this route relays also carries `label` /
     * `format` / `currency` / `percentScale` and `totals` (measured on a real
     * `AnalyticsService` in `analytics-automation-json-erasure.test.ts`), so
     * binding it would have been the bound-but-false shape #12034 paid to
     * remove. #13078 has since brought the schema to parity (pinned
     * schema ≡ contract in `spec/api/analytics.test.ts`), but the binding
     * stays on the producer's contract on purpose: the contract is what the
     * route relays, and the schema is its transcription — annotating the
     * source rather than the copy is what keeps this method immune to the
     * transcription drifting again.
     */
    query: async (payload: any): Promise<AnalyticsResult> => {
      const route = this.getRoute('analytics');
      const res = await this.fetch(`${this.baseUrl}${route}/query`, {
         method: 'POST',
         body: JSON.stringify(payload)
      });
      return this.unwrapResponse<AnalyticsResult>(res);
    },
    /**
     * Cube metadata listing. Pass `cube` to filter to a single cube
     * (`?cube=` — [#3584] the dispatcher shape; the old `/meta/:cube` path
     * segment was served by nothing and 404ed everywhere).
     *
     * Resolves to `AnalyticsMetadataResponse['data']` — the bare `CubeMeta[]`
     * discovery projection `IAnalyticsService.getMeta` returns (#6442 narrowed
     * the route's schema to exactly that, and `spec`'s `analytics.test.ts` pins
     * `data[number]` ≡ `CubeMeta` at compile time). There is no `cubes`
     * wrapper and, **since #13079**, no envelope either:
     * `(await client.analytics.meta())[0].name`, where the method used to
     * resolve to `{ success, data }` and the caller read `.data[0].name`. The
     * annotation INDEXES the route's declared response type rather than
     * re-declaring the payload, so the schema and this method cannot drift
     * into saying two things.
     */
    meta: async (cube?: string): Promise<AnalyticsMetadataResponse['data']> => {
        const route = this.getRoute('analytics');
        const qs = cube ? `?cube=${encodeURIComponent(cube)}` : '';
        const res = await this.fetch(`${this.baseUrl}${route}/meta${qs}`);
        return this.unwrapResponse<AnalyticsMetadataResponse['data']>(res);
    },
    /**
     * Dry-run a query to its generated SQL (`POST /analytics/sql` — [#3584]
     * the dispatcher route; the old `/explain` route name was served by
     * nothing and 404ed everywhere).
     *
     * Resolves to `AnalyticsSqlResponse['data']` — `{ sql, params }`, exactly
     * `IAnalyticsService.generateSql`'s declared return, so the schema and the
     * producer say one thing here. **Since #13079** the value is that payload
     * itself: read `result.sql`, not `result.data.sql`.
     */
    explain: async (payload: any): Promise<AnalyticsSqlResponse['data']> => {
        const route = this.getRoute('analytics');
        const res = await this.fetch(`${this.baseUrl}${route}/sql`, {
            method: 'POST',
            body: JSON.stringify(payload)
         });
         return this.unwrapResponse<AnalyticsSqlResponse['data']>(res);
    },
    /**
     * ADR-0021 semantic-layer dataset query — the REST dialect
     * (`POST /analytics/dataset/query`), distinct from `query`'s dispatcher
     * dialect. Provide `dataset` (inline definition, Studio preview) or
     * `datasetName` (saved), plus `selection.measures`; `previewDrafts`
     * runs over draft-overlaid definitions (ADR-0037 P3). (#3587 gap closure)
     *
     * [#12104] ⚠️ The one method in this namespace served with NO envelope at
     * all: `@objectstack/rest` mounts it (the dispatcher mounts no twin) and
     * the route ends `res.json(result)`, so `res.json()` here IS the payload
     * read — there is nothing for `unwrapResponse` to strip. ⛔ PROTECTED by
     * the #13079 ruling: its three siblings above were converged on
     * `unwrapResponse` because their routes answer the envelope; this one was
     * correct as it stood and must not be "fixed" into their shape. Both
     * halves measured on the real route in
     * `analytics-automation-json-erasure.test.ts`; the shape is
     * `IAnalyticsService.queryDataset`'s declared return.
     *
     * [ADR-0150 D3] `options.callerPackage` (`?callerPackage=`) names the
     * package of the dashboard, report or chart that reads a saved
     * `datasetName`: the name resolves from that package (its own dataset,
     * else the unique holder in its declared dependency closure plus `sys`,
     * else `409 RESOURCE_CONFLICT` naming the candidates), so a package's
     * dashboard reads its dependency's dataset. Omitted, the name is read as a
     * caller with no package, as before.
     */
    queryDataset: async (payload: DatasetQueryBody, options?: { callerPackage?: string }): Promise<AnalyticsResult> => {
        const route = this.getRoute('analytics');
        const qs = options?.callerPackage ? `?${new URLSearchParams({ callerPackage: options.callerPackage })}` : '';
        const res = await this.fetch(`${this.baseUrl}${route}/dataset/query${qs}`, {
            method: 'POST',
            body: JSON.stringify(payload),
        });
        return res.json();
    },
    /**
     * [#32200] Several dataset queries in ONE request
     * (`POST /analytics/dataset/query/batch`), so a dashboard render sends one
     * POST instead of one per widget. Each entry is a `queryDataset` body, and
     * the server judges each one exactly as that door does, as the same caller.
     *
     * Resolves to the batch answer's `data`, `{ results }`: one entry per query,
     * in the order sent. An entry is `{ data }` (that query's `AnalyticsResult`)
     * or `{ status, error }` (that query's own refusal, in the house error
     * envelope). One refused query never fails the others, so branch per entry.
     *
     * Throws, like every method of this client, when the server refuses the
     * WHOLE batch: a malformed batch (`400 VALIDATION_FAILED`, including more
     * than `DATASET_QUERY_BATCH_MAX_QUERIES` queries), an identity refusal, or
     * no analytics service (`501`). It sends what it is given: it neither
     * bounds nor splits `queries` — a caller with more than the bound sends
     * consecutive batches.
     *
     * Unlike `queryDataset`, this door answers the `{ success, data }`
     * envelope, so `unwrapResponse` is the right read here.
     *
     * [ADR-0150 D3] `options.callerPackage` (`?callerPackage=`) is
     * `queryDataset`'s, once for every query: each saved `datasetName`
     * resolves from that package, and a name it cannot resolve (`409`, `404`)
     * is that query's own entry. A malformed value refuses the whole batch.
     */
    queryDatasetBatch: async (
        queries: DatasetQueryBody[],
        options?: { callerPackage?: string },
    ): Promise<DatasetQueryBatchResponse['data']> => {
        const route = this.getRoute('analytics');
        const qs = options?.callerPackage ? `?${new URLSearchParams({ callerPackage: options.callerPackage })}` : '';
        const res = await this.fetch(`${this.baseUrl}${route}/dataset/query/batch${qs}`, {
            method: 'POST',
            body: JSON.stringify({ queries }),
        });
        return this.unwrapResponse<DatasetQueryBatchResponse['data']>(res);
    },
  };

  /**
   * Transactional email (M11.B1) — `IEmailService` behind the REST surface.
   * 501s cleanly on deployments without an email provider. (#3587 gap closure)
   */
  email = {
    /**
     * Send a message. Returns the service outcome verbatim — branch on
     * `status` (`sent` / `logged` / `queued` / `failed`); the route answers
     * 200 for all four so failures carry their diagnostic body. `logged`
     * means the deployment's transport only recorded the message (the `log`
     * provider): nothing was delivered, and it is not a failure to retry.
     *
     * The caller must hold `manage_platform_settings`. `sentBy` is always the
     * authenticated user, the sender is the deployment's configured sender,
     * and the message is recorded under the caller's active organization.
     * Omit `from`, `sentBy`, `organizationId` and `identityMail`: a `from`
     * naming another address, a `sentBy` naming another user, an
     * `organizationId` naming another organization, any `identityMail` other
     * than `false`, and a custom `From` / `Sender` / `Return-Path` header are
     * each refused `403 PERMISSION_DENIED`. `headers`, when sent, is a plain
     * object mapping header names to single-line string values; any other
     * shape is refused the same way.
     */
    send: async (message: {
        to: string | Array<string | { name?: string; address: string }>;
        subject: string;
        text?: string;
        html?: string;
        from?: any;
        cc?: any;
        bcc?: any;
        replyTo?: any;
        sentBy?: string;
        [k: string]: any;
    }): Promise<SendEmailResult> => {
        // [#6714] The base comes from `getRoute('email')`: a connected client
        // follows the server's advertised `routes.email` (the REST discovery
        // endpoint projects it from its recorded route registrations — the
        // mount follows `apiPath`, so the old hard-coded `/api/v1` was a live
        // 404 on any `apiPath` deployment); an unconnected client — or one
        // talking to a server that advertises no `email` key — falls back to
        // the `/api/v1/email` convention, byte-identical to the old hardcode.
        const route = this.getRoute('email');
        const res = await this.fetch(`${this.baseUrl}${route}/send`, {
            method: 'POST',
            body: JSON.stringify(message),
        });
        return this.unwrapResponse<SendEmailResult>(res);
    },
  };

  /**
   * External-datasource federation admin (ADR-0015 Addendum) — the
   * direct-mount routes `@objectstack/rest` registers for browsing a remote
   * catalog and importing tables as federated objects. 503
   * [external_service_unavailable] without the `external-datasource`
   * service. (#3587 gap closure)
   *
   * [#6633] The family base comes from `getRoute('datasources')`: a connected
   * client follows the server's advertised `routes.datasources` (the REST
   * discovery endpoint derives it from its recorded mounts, ADR-0076 D12);
   * an unconnected client — or one talking to a server that advertises no
   * `datasources` key — falls back to the `/api/v1/datasources` convention,
   * byte-identical to the pre-#6633 hardcode.
   */
  datasources = {
    external: {
        /** List remote tables on a datasource, optionally by `schema`. */
        listTables: async (name: string, opts?: { schema?: string }): Promise<{ tables: RemoteTable[] }> => {
            const qs = opts?.schema ? `?schema=${encodeURIComponent(opts.schema)}` : '';
            const route = this.getRoute('datasources');
            const res = await this.fetch(
                `${this.baseUrl}${route}/${encodeURIComponent(name)}/external/tables${qs}`,
            );
            return this.unwrapResponse<{ tables: RemoteTable[] }>(res);
        },

        /** Generate an Object draft (structured + `*.object.ts` source) from a remote table. */
        draft: async (name: string, remoteTable: string, opts?: Record<string, any>): Promise<{ draft: ObjectDraft }> => {
            const route = this.getRoute('datasources');
            const res = await this.fetch(
                `${this.baseUrl}${route}/${encodeURIComponent(name)}/external/tables/${encodeURIComponent(remoteTable)}/draft`,
                { method: 'POST', body: JSON.stringify(opts ?? {}) },
            );
            return this.unwrapResponse<{ draft: ObjectDraft }>(res);
        },

        /**
         * Import a remote table as a live federated object ("Import as
         * Object"). 400 [external_import_error] when refused.
         */
        import: async (name: string, remoteTable: string, opts?: Record<string, any>): Promise<{ object: ImportObjectResult }> => {
            const route = this.getRoute('datasources');
            const res = await this.fetch(
                `${this.baseUrl}${route}/${encodeURIComponent(name)}/external/tables/${encodeURIComponent(remoteTable)}/import`,
                { method: 'POST', body: JSON.stringify(opts ?? {}) },
            );
            return this.unwrapResponse<{ object: ImportObjectResult }>(res);
        },

        /** Refresh and return the cached remote-catalog snapshot. */
        refreshCatalog: async (name: string): Promise<{ catalog: ExternalCatalog }> => {
            const route = this.getRoute('datasources');
            const res = await this.fetch(
                `${this.baseUrl}${route}/${encodeURIComponent(name)}/external/refresh-catalog`,
                { method: 'POST', body: JSON.stringify({}) },
            );
            return this.unwrapResponse<{ catalog: ExternalCatalog }>(res);
        },

        /** Validate this datasource's federated objects against the remote schema. */
        validate: async (name: string): Promise<SchemaValidationReport> => {
            const route = this.getRoute('datasources');
            const res = await this.fetch(
                `${this.baseUrl}${route}/${encodeURIComponent(name)}/external/validate`,
                { method: 'POST', body: JSON.stringify({}) },
            );
            return this.unwrapResponse<SchemaValidationReport>(res);
        },
    },
  };

  /**
   * Package Management Services
   * 
   * Manages the lifecycle of installed packages.
   * A package (ManifestSchema) is the unit of installation.
   * An app (AppSchema) is a UI navigation definition within a package.
   * A package may contain 0, 1, or many apps, or be a pure functionality plugin.
   * 
   * Endpoints:
   * - GET    /packages               → list installed packages
   * - GET    /packages/:id           → get package details  
   * - POST   /packages               → install a package
   * - DELETE  /packages/:id           → uninstall a package
   * - PATCH  /packages/:id/enable    → enable a package
   * - PATCH  /packages/:id/disable   → disable a package
   */
  packages = {
    /**
     * List all installed packages with optional filters.
     *
     * [#11925] Bound to `InstalledPackage`. Both mounted surfaces answer the
     * SAME envelope for this route, which is what makes it bindable:
     * `runtime`'s `/packages` domain sends `success({ packages, total:
     * packages.length })` and `rest`'s `GET {base}/packages` sends
     * `sendOk(res, { packages, total: packages.length })`. #8140 bound the
     * identical scoped sibling (`ScopedEnvironmentClient.packages.list`) the
     * same way. (The REST rows' `source: 'database' | 'registry' | 'both'`
     * stamp left with those routes in #14503.)
     *
     * [#23972] Every row carries two declared keys besides the record's own:
     * `source` (`'code' | 'marketplace' | 'authored'`, where the package came
     * from, stamped by the door that registered it) and `writable` (the
     * server's writability verdict, computed per read). Read the origin from
     * `source`; ⛔ do not reconstruct it from `writable` or from a second list.
     *
     * ⚠️ [#17536] The ROW type moved, the envelope did not. #11925 bound the
     * element to `InstalledPackage` — the AUTHORING stage — and PR #17517 then
     * declared the door at EITHER stage:
     * `ListInstalledPackagesResponseSchema.packages` is
     * `z.array(InstalledPackageAtEitherStageSchema)`. That left two declarations
     * one layer apart disagreeing, with this one under-declaring: a row a
     * `defineStack()` host installed carries the ASSEMBLED body, the door is
     * declared able to serve it, and this SDK's own types said it could not
     * arrive. The contract is `packages/spec` and this is a consumer of it
     * (Prime Directive #12), so the consumer's declaration is what moves.
     *
     * ⚠️ Clause-② widening, and what it costs a caller: the element is a union
     * of two stages that differ in ONE key, `manifest`. Every other member of
     * the row — `id`, `name`, `version`, `status`, `enabled`, … — is common to
     * both branches and reads exactly as before, so a caller that reads only
     * those members needs no change at all. No runtime behaviour changes; the
     * values were always these.
     *
     * ⚠️ Reaching INTO `manifest` is where the cost is, and the TYPE will not
     * do the narrowing for you. On the assembled branch `manifest` is declared
     * `Record<string, unknown>`, so a member read off the union —
     * `pkg.manifest.objects` — is `unknown` (measured with `tsc` against the
     * published declarations, not inferred from the schemas). Narrow by PARSING
     * the row with a `packages/spec` schema and reading the parse's output:
     *
     * ```ts
     * const parsed = AssembledInstalledPackageSchema.safeParse(pkg); // spec/api-assembled
     * if (parsed.success) {
     *   // parsed.data.manifest — the ASSEMBLED stage, object definitions
     * } else {
     *   const authoring = InstalledPackageSchema.parse(pkg);         // spec/kernel
     *   // authoring.manifest.objects — the AUTHORING stage, glob strings
     * }
     * ```
     *
     * ⛔ Do NOT narrow with `Array.isArray(pkg.manifest.objects)`, or with any
     * other structural guess. It separates the stages on NEITHER level: at the
     * type level `pkg.manifest` is the same union inside both branches of that
     * `if`, and at runtime BOTH stages' `objects` are arrays —
     * `z.array(z.string())` at the authoring stage against `z.array(ObjectSchema)`
     * at the assembled one. (Measured: a row carrying no `objects` at all parses
     * as either stage, which is the right answer for it — the key such a guess
     * would read is not there.)
     *
     * ⚠️ The RUNTIME half is the strict one, and the asymmetry is the ACCEPTED
     * static contract, not a gap waiting to close:
     * `InstalledPackageAtEitherStageSchema.safeParse()` refuses a `manifest`
     * belonging to neither stage, while that same row COMPILES against this
     * declaration. The index signature comes from the deliberate
     * `z.ZodType<Record<string, unknown>, …>` annotation on
     * `RecordStagePackageBodySchema` in `@objectstack/spec` (the #14513 pattern —
     * TS7056 and a declaration-chunk ceiling), and the maintainer ruled on
     * #19324 (letter 丙) to keep it: the runtime Zod schema is the enforced
     * contract, so narrow by parsing, as above. The precise form, A2, is
     * recorded beside `RecordStagePackageBodySchema` for the day the schema
     * depth allows it. ⛔ Not something this declaration can fix, and ⛔ not a
     * licence to relax either runtime branch to match the type.
     */
    list: async (filters?: { status?: string; type?: string; enabled?: boolean }): Promise<{ packages: InstalledPackageAtEitherStage[]; total: number }> => {
        const route = this.getRoute('packages');
        const params = new URLSearchParams();
        if (filters?.status) params.set('status', filters.status);
        if (filters?.type) params.set('type', filters.type);
        if (filters?.enabled !== undefined) params.set('enabled', String(filters.enabled));
        const qs = params.toString();
        const url = `${this.baseUrl}${route}${qs ? '?' + qs : ''}`;
        const res = await this.fetch(url);
        return this.unwrapResponse<{ packages: InstalledPackageAtEitherStage[]; total: number }>(res);
    },

    /**
     * Get a specific installed package by its ID (reverse domain identifier).
     *
     * [#12034] Bound to `InstalledPackage` — the BARE row, no envelope. This
     * was the last of the four `packages.*` methods #11925 left unbound, and
     * the reason it was unbindable is GONE.
     *
     * What blocked it was a REAL fork: two mounted surfaces answering
     * different envelopes, dispatcher `success(pkg)` against REST
     * `sendOk(res, { package: { …row, source } })`. #16628 removed the REST
     * twin outright. `registerPackageRoutes` mounts ONE route now —
     * `POST /packages/publish` — which is not a claim about registration
     * order but about the single `routes` array it hands to
     * `mountDirectRoutes`, the same array it reports back as the description
     * of what it mounted (`packages/rest/src/package-routes.ts`). So
     * `runtime`'s `/packages` domain is the one implementation left, and it
     * answers the bare row:
     *
     *     GET /packages/:id
     *       -> success(withWritableVerdict(qlService, toPackageResponse(pkg)))
     *
     * That is the SAME projection its `list` neighbour maps over every row
     * (`packages/runtime/src/domains/packages.ts` — one expression, two
     * doors), and `list` carries the identical element type directly above.
     * This binding therefore makes two doors of one domain agree rather than
     * making a new claim about either.
     *
     * ⚠️ [#17536] The sentence that closed this paragraph was measured STALE
     * and is corrected rather than deleted, because what it claimed is what
     * made the authoring-stage binding below look settled. It read:
     * «`packages/spec` has declared the same thing all along and was never the
     * fork's casualty: `GetInstalledPackageResponseSchema` is `data:
     * InstalledPackageSchema`, the bare row.» The first half still holds — the
     * door has always answered the BARE row, no envelope. The second half
     * stopped being true when PR #17517 landed: that schema's `data` now reads
     * `InstalledPackageAtEitherStageSchema`, the union of the two closed
     * manifest stages. It was a COMMENT and never a binding, which is why the
     * disagreement it describes could sit here unread by any gate.
     *
     * [#23972] The row carries the declared `source` and `writable`, as on
     * `list`.
     *
     * ⚠️ Clause-② narrowing (#12034). `{ package: any }` is what let
     * `(await client.packages.get(id)).package` compile, and on the only
     * surface that has served this route since #16628 it was `undefined` at
     * runtime — the falsehood was invisible precisely because the member was
     * `any`. Callers read the row itself. Pinned in
     * `return-type-precision.test.ts`, which is the only place it CAN be
     * pinned: a runtime test cannot observe a return-type narrowing at all.
     *
     * ⚠️ Clause-② widening (#17536), the LATER and opposite move on the same
     * member: the row is declared at whichever stage it was installed at, for
     * the reason and at the cost written out on `list` above. Both directions
     * are pinned in the same file, and for the same reason — only a
     * compile-time assertion can observe either.
     */
    get: async (id: string): Promise<InstalledPackageAtEitherStage> => {
        const route = this.getRoute('packages');
        const res = await this.fetch(`${this.baseUrl}${route}/${encodeURIComponent(id)}`);
        return this.unwrapResponse<InstalledPackageAtEitherStage>(res);
    },

    /**
     * Install a new package from its manifest.
     *
     * [#12034] Bound to `InstalledPackage` — the BARE row, no envelope.
     *
     * What this REPLACED was not an erasure but a FALSEHOOD: the declaration
     * read `{ package: any; message?: string }`, a shape no surface has ever
     * sent, and the `any` member is what kept that invisible —
     * `(await client.packages.install(m)).package` compiled and was
     * `undefined` at runtime. There is exactly ONE serving surface, so there
     * was never a "which surface do we match" question: `rest`'s registrar
     * mounts only `POST /packages/publish`, `GET /packages`,
     * `GET /packages/:id` and `DELETE /packages/:id` (measured by driving
     * `registerPackageRoutes` and enumerating what it mounted — this route is
     * `NO_HANDLER` there), leaving `runtime`'s `/packages` domain alone to
     * answer, and it answers `success(pkg)`: `{ success: true, data: <row> }`,
     * status 201. `message` is gone with the wrapper — no surface sends one.
     *
     * The wire fact is pinned end-to-end in
     * `packages-write-envelope.test.ts` (the real dispatcher answering a real
     * client call), and the DECLARATION in `return-type-precision.test.ts` —
     * a runtime test cannot observe a return-type narrowing at all.
     *
     * By default the server rejects a manifest whose `id` is already
     * installed with **409 Conflict** (duplicate-id guard) instead of
     * silently overwriting the existing package. Intentional upgrade /
     * re-install flows opt back in with `overwrite: true`.
     */
    install: async (
        manifest: any,
        options?: { settings?: Record<string, any>; enableOnInstall?: boolean; overwrite?: boolean },
    ): Promise<InstalledPackage> => {
        const route = this.getRoute('packages');
        const res = await this.fetch(`${this.baseUrl}${route}`, {
            method: 'POST',
            body: JSON.stringify({
                manifest,
                settings: options?.settings,
                enableOnInstall: options?.enableOnInstall,
                ...(options?.overwrite !== undefined ? { overwrite: options.overwrite } : {}),
            }),
        });
        return this.unwrapResponse<InstalledPackage>(res);
    },

    /**
     * Uninstall a package by its ID.
     */
    uninstall: async (id: string) => {
        const route = this.getRoute('packages');
        const res = await this.fetch(`${this.baseUrl}${route}/${encodeURIComponent(id)}`, {
            method: 'DELETE',
        });
        return this.unwrapResponse<{ id: string; success: boolean; message?: string }>(res);
    },

    /**
     * Enable a disabled package.
     *
     * [#12034] Bound to `InstalledPackage` — the BARE row, no envelope, for
     * the reason spelled out on `install` above: one serving surface
     * (`PATCH /packages/:id/enable` is `NO_HANDLER` on the REST registrar),
     * and it answers `success(registry.enablePackage(id))`. The
     * `{ package: any; message?: string }` this replaces was never emitted by
     * anything.
     */
    enable: async (id: string): Promise<InstalledPackage> => {
        const route = this.getRoute('packages');
        const res = await this.fetch(`${this.baseUrl}${route}/${encodeURIComponent(id)}/enable`, {
            method: 'PATCH',
        });
        return this.unwrapResponse<InstalledPackage>(res);
    },

    /**
     * Disable an installed package.
     *
     * [#12034] Bound to `InstalledPackage` — the BARE row, no envelope, same
     * single-producer argument as `install` / `enable` above
     * (`PATCH /packages/:id/disable` is `NO_HANDLER` on the REST registrar).
     * The dispatcher answers `success(registry.disablePackage(id))`, so the
     * row comes back with `enabled: false` — the caller reads the row itself,
     * never a `.package` member.
     */
    disable: async (id: string): Promise<InstalledPackage> => {
        const route = this.getRoute('packages');
        const res = await this.fetch(`${this.baseUrl}${route}/${encodeURIComponent(id)}/disable`, {
            method: 'PATCH',
        });
        return this.unwrapResponse<InstalledPackage>(res);
    },

    /* [#3563 PR-4] Lifecycle beyond install/enable — these eleven routes
     * existed server-side (ADR-0033 drafts, ADR-0067 commits, ADR-0070
     * portability) with no SDK expression; Studio reached them via raw
     * fetch. Shapes mirror `domains/packages.ts` exactly. */

    /**
     * Edit a package's manifest (partial: name / description / version).
     * Identity (`id` / `scope` / `type`) and lifecycle state are not editable
     * here; the server rejects an empty patch and non-semantic versions.
     *
     * [#11925] Bound to `InstalledPackage` — the BARE row, with no envelope.
     * `PATCH /packages/:id` is served only by `runtime`'s `/packages` domain
     * (`rest` mounts no PATCH twin), and that handler answers
     * `success((updated as any)?.package ?? updated)` on the protocol path and
     * `success(pkg)` on the registry fallback — the row either way. This method
     * declared no envelope before the binding, so the shape claim is unchanged
     * and only the erased `any` moved.
     */
    update: async (id: string, patch: { name?: string; description?: string; version?: string }): Promise<InstalledPackage> => {
        const route = this.getRoute('packages');
        const res = await this.fetch(`${this.baseUrl}${route}/${encodeURIComponent(id)}`, {
            method: 'PATCH',
            body: JSON.stringify(patch),
        });
        return this.unwrapResponse<InstalledPackage>(res);
    },

    /**
     * [#12038] The eight methods from here down — `publish`, `discardDrafts`,
     * `listCommits`, `revertCommit`, `rollback`, `export`, `adoptOrphans`
     * (retired since, #38150; `moveIn` replaced it), `duplicate` — were BOUND under the recorded five-part ruling. The
     * handlers' `(protocol as any)` casts erase types their producers declare
     * completely a few files away, so every one of these annotations is a
     * describe-only transcription of that producer shape, published in
     * `@objectstack/spec/api` with conformance coverage first, then named by
     * the route-ledger row, then annotated here (the #7294 order). All eight
     * routes are dispatcher-only; each type is the payload `unwrapResponse`
     * yields after stripping the `{ success, data }` envelope.
     *
     * ⭐ `rollback`: the near-miss `PackageRollbackResponse` — a VERSION
     * rollback declaration the spec had bound to this route's exact live path
     * — is RETIRED (ruling 3A, ADR-0087 discipline); the binding below is the
     * true COMMIT-rollback contract, `RollbackToPackageCommitResponse`.
     * `return-type-precision.test.ts` guards the shape distinction.
     */

    /**
     * Publish the package's metadata snapshot. The one method in this family
     * whose producer (`MetadataManager.publishPackage`) already had an exact
     * published schema — `PackagePublishResultSchema`, declared in
     * `@objectstack/spec/system` and re-exported into `/api` (#12038 ruling
     * 5A, never a second copy).
     */
    publish: async (id: string, opts?: Record<string, unknown>): Promise<PackagePublishResult> => {
        const route = this.getRoute('packages');
        const res = await this.fetch(`${this.baseUrl}${route}/${encodeURIComponent(id)}/publish`, {
            method: 'POST',
            body: JSON.stringify(opts ?? {}),
        });
        return this.unwrapResponse<PackagePublishResult>(res);
    },

    /**
     * ADR-0033 "publish whole app": promote every pending draft bound to the
     * package to active in one shot. Published `seed` drafts also materialize
     * their rows (reported under `seedApplied`).
     *
     * Nameable at the type level only since #9406, which declared
     * `PublishPackageDraftsResponseSchema` — the batch sibling of #7294's
     * single-item declaration; this method resolved to `any` before that.
     * The batch is all-or-nothing (ADR-0067 D2), but `success: false` on a
     * 200 does not by itself mean nothing landed — read `outcome`: `refused`
     * means NOTHING landed (read `failed[]`), `nothing_to_publish` means there
     * was nothing to promote, and `published_unregistered` (#33277) means the
     * drafts landed but the runtime registry refused the objects
     * `unregistered[]` names, which are not served until registered: publish
     * them again or restart before seeding or reading them. Each `published[]` element's
     * `version` is the ADR-0008 OCC token (pass to `saveItem` as
     * `options.ifMatch`, which sends it as `If-Match`), and the
     * conditional receipts (`seedApplied` / `materializeApplied` /
     * `unhiddenApps` / `unhideError` / `rebindError`) each report their own
     * outcome: a 200 does not mean the data plane or the visibility flip
     * caught up. `probes` is the modeled post-publish probe report: each of
     * its `issues[]` has `message` / `fix` for an agent and `userMessage`,
     * the sentence to show a person, already in the request's language.
     *
     * `opts.backfill` (#24253) names fields this publish adds whose literal
     * `defaultValue` is written into the object's existing rows, as the
     * signed-in caller; `backfillApplied` reports the rows written per field.
     * A field that is not new, or declares no literal default, refuses the
     * whole request with a 400 before anything is published.
     *
     * `opts.items` names the drafts to publish, by type and name; without it
     * every pending draft of the package is published. They go live together
     * or not at all, and the other drafts stay pending. `draftVersion` and
     * `parentVersion` pin an entry as `meta.publishItem` pins one item: a draft
     * or a published item that changed since refuses the whole batch.
     *
     * `opts.message` (ADR-0146 D1) is the author's change note: the package
     * commit records it, and so does every item history row this publish
     * writes (`change_note`, read back as each event's `message` by `meta.getHistory`).
     * Without one those rows carry the sentence naming the package.
     *
     * The publish is recorded as the signed-in caller. `opts.actor` is
     * ignored by this door and kept only so existing callers still compile.
     */
    publishDrafts: async (
        id: string,
        opts?: {
            /** @deprecated Ignored: the door records the signed-in caller (ADR-0146 D1). */
            actor?: string;
            backfill?: Array<{ object: string; field: string }>;
            items?: PublishPackageDraftsRequest['items'];
            message?: string;
        },
    ): Promise<PublishPackageDraftsResponse> => {
        const route = this.getRoute('packages');
        const res = await this.fetch(`${this.baseUrl}${route}/${encodeURIComponent(id)}/publish-drafts`, {
            method: 'POST',
            body: JSON.stringify(opts ?? {}),
        });
        return this.unwrapResponse<PublishPackageDraftsResponse>(res);
    },

    /** ADR-0033: drop every pending draft bound to the package. */
    discardDrafts: async (id: string, opts?: { /** @deprecated Ignored: the server records the signed-in caller, never a name the request supplies. */ actor?: string }): Promise<DiscardPackageDraftsResponse> => {
        const route = this.getRoute('packages');
        const res = await this.fetch(`${this.baseUrl}${route}/${encodeURIComponent(id)}/discard-drafts`, {
            method: 'POST',
            body: JSON.stringify(opts ?? {}),
        });
        return this.unwrapResponse<DiscardPackageDraftsResponse>(res);
    },

    /**
     * ADR-0067: the package's commit timeline (newest-first). The `commits`
     * wrapper is the HANDLER's (the producer returns a bare array) — declared
     * as such in `ListPackageCommitsResponseSchema`.
     */
    listCommits: async (id: string): Promise<ListPackageCommitsResponse> => {
        const route = this.getRoute('packages');
        const res = await this.fetch(`${this.baseUrl}${route}/${encodeURIComponent(id)}/commits`);
        return this.unwrapResponse<ListPackageCommitsResponse>(res);
    },

    /**
     * ADR-0067: revert ONE commit (the revert is itself a commit).
     *
     * **A commit whose items were changed since it was made has to be answered
     * for.** The server compares every item with the version the commit wrote.
     * When one was edited, deleted or created again since, or the commit does
     * not record what it wrote, the call rejects with `err.httpStatus` `409`
     * and `err.code` `COMMIT_REVERT_CONFIRMATION_REQUIRED`, and nothing is
     * written. `err.details.findings` lists each such item: its `type` and
     * `name`, the `change`, who made it (`by`, a user id) and when (`at`).
     *
     * ⛔ Show the findings to the person who decides, then call again with
     * `laterEdits`: `'keep'` leaves those items as they are and reverts the
     * rest (the answer names them in `kept`), `'replace'` reverts them too
     * (`replaced`). Send `err.details.findingSet` as `findingSet` with it: if
     * an item changes once more in between, the call is refused again instead
     * of acting on a choice made for an older state.
     */
    revertCommit: async (id: string, commitId: string, opts?: {
        /** @deprecated Ignored: the server records the signed-in caller, never a name the request supplies. */
        actor?: string;
        /** The choice for items changed since the commit: `'keep'` them, or `'replace'` them with the rest. Omit it unless a revert was refused for want of it. */
        laterEdits?: RevertPackageCommitRequest['laterEdits'];
        /** The `findingSet` of the refusal this call answers, copied from `err.details.findingSet`. */
        findingSet?: string;
    }): Promise<RevertPackageCommitResponse> => {
        const route = this.getRoute('packages');
        const res = await this.fetch(
            `${this.baseUrl}${route}/${encodeURIComponent(id)}/commits/${encodeURIComponent(commitId)}/revert`,
            { method: 'POST', body: JSON.stringify(opts ?? {}) },
        );
        return this.unwrapResponse<RevertPackageCommitResponse>(res);
    },

    /**
     * ADR-0067: roll back through all commits newer than `commitId`. A rollback
     * takes later edits back with each commit and does not ask; the answer's
     * `replaced` names every item whose later edit it replaced.
     */
    rollback: async (id: string, commitId: string, opts?: { /** @deprecated Ignored: the server records the signed-in caller, never a name the request supplies. */ actor?: string }): Promise<RollbackToPackageCommitResponse> => {
        const route = this.getRoute('packages');
        const res = await this.fetch(`${this.baseUrl}${route}/${encodeURIComponent(id)}/rollback`, {
            method: 'POST',
            body: JSON.stringify({ commitId, ...(opts ?? {}) }),
        });
        return this.unwrapResponse<RollbackToPackageCommitResponse>(res);
    },

    /** Revert the package to its last published state. */
    revert: async (id: string) => {
        const route = this.getRoute('packages');
        const res = await this.fetch(`${this.baseUrl}${route}/${encodeURIComponent(id)}/revert`, {
            method: 'POST',
        });
        return this.unwrapResponse<{ success: boolean }>(res);
    },

    /**
     * ADR-0070: assemble the package's portable manifest (offline export) —
     * the same shape `marketplace-install-local` consumes.
     */
    export: async (id: string): Promise<PackageExportManifest> => {
        // [#12038 ruling 4A] Four fixed keys (`id`, `name`, `version`,
        // `label?`) plus an open catch-all — the remaining keys are derived
        // from the metadata type registry at runtime and deliberately not
        // frozen into the contract.
        const route = this.getRoute('packages');
        const res = await this.fetch(`${this.baseUrl}${route}/${encodeURIComponent(id)}/export`);
        return this.unwrapResponse<PackageExportManifest>(res);
    },

    /**
     * [#28914] The deployment's whole ontology as installable packages, in one
     * read (`GET /packages/export`, `PackageExportBundleSchema`): every
     * installed package the deployment's own code does not register (registry
     * `source` other than `code`), enabled or not, each exactly as
     * {@link export} answers it, dependencies first, so a `.custom` pair
     * follows its base. Install the entries in the order listed; never
     * re-sort them. No credential value travels: a `credentialRef` stays the
     * reference it is. A package whose export cannot be assembled fails the
     * whole read, naming it.
     */
    exportAll: async (): Promise<PackageExportBundle> => {
        const route = this.getRoute('packages');
        const res = await this.fetch(`${this.baseUrl}${route}/export`);
        return this.unwrapResponse<PackageExportBundle>(res);
    },

    /**
     * [#28411, ADR-0146 D8 item 4] What this deployment changed on an installed
     * base: its `.custom` pair's served overrides, the members the pair adds to
     * the base's objects, and the base's switched-off items, with counts.
     * A `.custom` id is refused naming its base; a base with no pair answers
     * empty lists.
     */
    customizations: async (id: string): Promise<GetPackageCustomizationsResponse> => {
        const route = this.getRoute('packages');
        const res = await this.fetch(`${this.baseUrl}${route}/${encodeURIComponent(id)}/customizations`);
        return this.unwrapResponse<GetPackageCustomizationsResponse>(res);
    },

    /**
     * Move a selection of loose (package-less) items into this package — one
     * item, several, or every loose item of a type, across types. Whole or
     * nothing. A move resolves with `outcome: 'moved'`; `dryRun: true`
     * resolves with `outcome: 'would_move'` and calls no write, so a confirm
     * step can show what each item's addresses become (the judgement is the
     * door's own, so a save-door refusal can still meet the real move).
     *
     * A refusal is THROWN, never resolved: the server answers it 422, and the
     * error carries the first refused item's code as its `code` and the whole
     * answer (`outcome: 'refused'`, every item's refusal) in its `details`.
     * A refused dry run throws the same way.
     */
    moveIn: async (id: string, request: MoveIntoPackageRequest): Promise<MoveIntoPackageResponse> => {
        const route = this.getRoute('packages');
        const res = await this.fetch(`${this.baseUrl}${route}/${encodeURIComponent(id)}/move-in`, {
            method: 'POST',
            body: JSON.stringify(request),
        });
        return this.unwrapResponse<MoveIntoPackageResponse>(res);
    },

    /**
     * ADR-0070 D4: clone this base into a NEW writable package,
     * re-namespacing objects and rewriting references.
     * `targetPackageId` is required (the server 400s without it).
     */
    duplicate: async (
        id: string,
        targetPackageId: string,
        opts?: {
            targetName?: string;
            targetNamespace?: string;
            /** @deprecated Ignored: the server records the signed-in caller, never a name the request supplies. */
            actor?: string;
        },
    ): Promise<DuplicatePackageResponse> => {
        // ⚠ `success` on the returned payload is the OPERATION's verdict
        // (false for a partial or empty duplicate) — the envelope-level
        // `success` this method strips is transport-level and always true on
        // a 200 (the objectui#6593 confusion, ended by this declaration).
        const route = this.getRoute('packages');
        const res = await this.fetch(`${this.baseUrl}${route}/${encodeURIComponent(id)}/duplicate`, {
            method: 'POST',
            body: JSON.stringify({ targetPackageId, ...(opts ?? {}) }),
        });
        return this.unwrapResponse<DuplicatePackageResponse>(res);
    },

    /**
     * ADR-0146 D3: ensure the paired customization package `<id>.custom` of
     * the installed, read-only base `id` — the one creation path of the pair.
     * The server answers the pair, creating it when absent (`created: true`,
     * HTTP 201) or returning it unchanged (`created: false`, HTTP 200); its
     * namespace (`<base namespace>_custom`) and its dependency range on the
     * base are derived by the server, never sent. Customer changes to the base
     * are then authored into `packageId`.
     *
     * Refused, with nothing written: a base that is not installed (404), a
     * writable base — customize it directly — or one with no pair namespace,
     * and an installed `<id>.custom` that lacks the namespace or the
     * dependency (409); another package owning the namespace (422
     * `NAMESPACE_CONFLICT`). Under a walled tenancy posture only the platform
     * operator may call it.
     */
    ensureCustomization: async (id: string): Promise<EnsureCustomizationPackageResponse> => {
        const route = this.getRoute('packages');
        const res = await this.fetch(`${this.baseUrl}${route}/${encodeURIComponent(id)}/ensure-customization`, {
            method: 'POST',
        });
        return this.unwrapResponse<EnsureCustomizationPackageResponse>(res);
    },

    /**
     * [#40333] ADR-0146 D3 (as amended 2026-12-09): ensure the deployment's
     * one organization customization package
     * (`com.objectstack.organization-customization`, namespace
     * `org_customization`), which holds the positions and permission sets an
     * administrator creates. The server answers the package, creating it when
     * absent (`created: true`, HTTP 201) or returning it unchanged (`created:
     * false`, HTTP 200); its id, namespace and name are the platform's, never
     * sent.
     *
     * Refused, with nothing written: a package installed under the id that
     * does not declare the namespace — never adopted (409); another package
     * owning the namespace (422 `NAMESPACE_CONFLICT`). Under a walled tenancy
     * posture only the platform operator may call it.
     */
    ensureOrganizationCustomization: async (): Promise<EnsureOrganizationCustomizationPackageResponse> => {
        const route = this.getRoute('packages');
        const res = await this.fetch(`${this.baseUrl}${route}/ensure-organization-customization`, {
            method: 'POST',
        });
        return this.unwrapResponse<EnsureOrganizationCustomizationPackageResponse>(res);
    },
  };

  /**
   * Environment Management Services
   *
   * Environments are the v4.1+ isolation primitive — each environment owns a
   * physically separate data-plane database. All Studio-level switching goes
   * through this API.
   *
   * Endpoints:
   * - GET    /api/v1/cloud/environments            → list environments
   * - GET    /api/v1/cloud/environments/:id        → get one (with database info)
   * - POST   /api/v1/cloud/environments            → provision a new environment
   * - PATCH  /api/v1/cloud/environments/:id        → update (display_name, is_default, metadata)
   * - POST   /api/v1/cloud/environments/:id/activate → confirm the caller can use it (writes no server state)
   * - POST   /api/v1/cloud/environments/:id/credentials/rotate → rotate credential
   *
   * That PATCH accept-set is the WHOLE set. `plan`, `status` and `visibility`
   * are read-only on the control plane, and an unknown or read-only key is
   * answered with a **400** — ⛔ it is NOT dropped silently. A plan change goes
   * through the billing routes, a status change through the lifecycle actions
   * (archive / restore / suspend / resume), and `visibility` is server-owned.
   * Per-field detail, and the provenance of that 400, live on `update` below.
   *
   * @see docs/adr/0002-environment-database-isolation.md
   */
  /**
   * ⛔ [#11925] Every unannotated method in this namespace, and in the
   * environment-scoped `packages` block nested inside it, keeps its erased
   * `any` DELIBERATELY (#12036).
   *
   * Until #16325 `@objectstack/spec/cloud` declared row contracts that looked
   * like the obvious binding — `Environment`, `EnvironmentCredential`,
   * `EnvironmentPackageInstallation` — and they were camelCase
   * (`displayName`, `organizationId`, `isDefault`, `databaseUrl`; zero
   * snake_case keys across all three schemas). The `/api/v1/cloud/*` control
   * plane this namespace calls speaks **snake_case**: the in-repo CLI
   * consumers read `p.display_name`, `p.organization_id`, `p.is_default`,
   * `res.database.database_url`, `res.membership.role`, and send
   * `organization_id` / `display_name`.
   *
   * So those contracts are not this wire's types. Binding to them would
   * typecheck, be false, and break the CLI at compile time while telling it
   * that it is wrong when it is right — the `SearchResult` near-miss class
   * #8140 recorded, at family scale. The control-plane implementation is not
   * in this repo, so the casing cannot be settled from here.
   *
   * ⚠️ [#19383] That licence is BOUNDED, and this paragraph is no longer the
   * only thing holding it. `src/environments-any-family.pin.test.ts` enumerates
   * the family by name — 21 callables here, 14 of them `any`-carrying, derived
   * with a `ts.createProgram` + `TypeChecker` census rather than a text search,
   * because these methods carry no return annotation for text to read and
   * `check:exported-any-returns` asks IS-`any`, never CONTAINS-`any`. ⛔ Do not
   * read this paragraph as covering a method that pin does not list: a 15th is
   * a diff whose author adds its name, not a silent addition absorbed here.
   */
  environments = {
    /**
     * List environments visible to the current session. Optionally filter
     * by organization (control-plane query — not routed through a data-plane DB).
     */
    list: async (filters?: { organization_id?: string; env_type?: string; status?: string }) => {
      const params = new URLSearchParams();
      if (filters?.organization_id) params.set('organizationId', filters.organization_id);
      if (filters?.env_type) params.set('envType', filters.env_type);
      if (filters?.status) params.set('status', filters.status);
      const qs = params.toString();
      const url = `${this.baseUrl}/api/v1/cloud/environments${qs ? '?' + qs : ''}`;
      const res = await this.fetch(url);
      return this.unwrapResponse<{ environments: any[]; total: number }>(res);
    },

    /**
     * Get a single environment (joined with its database and membership row).
     */
    get: async (id: string) => {
      const res = await this.fetch(`${this.baseUrl}/api/v1/cloud/environments/${encodeURIComponent(id)}`);
      return this.unwrapResponse<{
        environment: any;
        database?: any;
        credential?: any;
        membership?: any;
        organization?: any;
      }>(res);
    },

    /**
     * Provision a new environment — `POST /api/v1/cloud/environments`.
     *
     * ⛔ This sentence names the ENDPOINT on purpose, and must keep doing so.
     * It used to name a server class (`ProjectProvisioningService`, method
     * `provisionProject`) that the control plane does not have: measured
     * 2026-08-28 against the cloud repo's `main`, that spelling has ZERO hits
     * anywhere in `packages/service-cloud/src`. The class was renamed there
     * and this docblock rotted in silence, because the implementation lives in
     * a repo this one never compiles against — no gate here could ever have
     * caught it. The endpoint is the one identifier this method itself builds,
     * so it is the only one an in-repo reader can verify. Do not reintroduce a
     * server-class name here (ADR-0006 D1 point 3).
     *
     * What that endpoint does today: the control plane creates the
     * `sys_environment` row, provisions its physically separate data-plane
     * database, and answers `201` with the created environment. Environments
     * are created EMPTY — starter content is installed afterwards from the App
     * Marketplace (`sys_package` with `is_starter = true`), which
     * `environments.packages.install` already does.
     *
     * No `template_id`: it was removed in #3731 because no control plane has
     * ever read it — the `blank`/`crm`/`todo` registry it addressed died with
     * the `apps/server` templates route, and `sys_environment` has no such
     * column, so the field was accepted, transmitted, and dropped. Its
     * listing counterpart went the same way in #3702.
     *
     * No `clone_from_environment_id`, for the same reason: the control plane's
     * create schema does not declare it and strips it unread, so a create that
     * carried it answered success and made an EMPTY environment. Cloning an
     * environment is not implemented.
     */
    create: async (req: {
      organization_id: string;
      slug?: string;
      display_name: string;
      env_type?: string;
      project_type?: string;
      plan?: string;
      region?: string;
      driver?: string;
      is_default?: boolean;
      is_system?: boolean;
      storage_limit_mb?: number;
      metadata?: Record<string, unknown>;
    }) => {
      const res = await this.fetch(`${this.baseUrl}/api/v1/cloud/environments`, {
        method: 'POST',
        body: JSON.stringify(req),
      });
      // Two corrections in one declaration, both measured against the cloud
      // repo's `main` on 2026-08-28 (the handler is
      // `packages/service-cloud/src/routes/environment-lifecycle.ts`, POST
      // `/cloud/environments`, which builds its body key by key):
      //
      //  - the single-row key is `environment`. This route has NEVER emitted a
      //    `project` key — unlike its siblings it was not carrying the old
      //    spelling, so the old declaration here was not merely pre-rename, it
      //    was FALSE against the running control plane.
      //  - there is no `database` key. It was declared non-optional, so every
      //    caller was told `res.database` is always present when the server
      //    never sends it at all; reading it is a runtime TypeError the types
      //    promised could not happen. `get` is the method that really does
      //    answer a `database` block.
      //
      // The three keys the route sends BESIDE `environment` are declared here
      // as of 2026-08-29. That absence used to be deliberate and this comment
      // used to say so; the decision it was waiting for has since been made, so
      // the stance is recorded rather than left standing:
      //
      //   ⚖️ Maintainer ruling, 2026-08-29, verbatim: 「同意」— option 甲.
      //   `warnings` and `durationMs` are declared PRESENT, `hostnameAssignment`
      //   OPTIONAL (the producer's own "absence stays absence" contract), and
      //   all three are typed as the INLINE WIRE SHAPE.
      //
      // ⛔ Inline, and NOT bound to `ProvisionEnvironmentResponseSchema`
      // (declared by `@objectstack/spec/cloud` until #16325; the cloud repo's
      // own declaration since). That is the namespace docblock's
      // #11925/#12036 constraint applied to the response side: those contracts
      // are camelCase row types for a control plane that speaks snake_case on
      // `/api/v1/cloud/*`, so binding them would typecheck and be false. The
      // ruling names the inline shape for that reason.
      //
      // ⚠️ Two facts a later reader must not have to rediscover:
      //
      //  - The producer shape is an INHERITED reading, not one measured from
      //    this repo. `objectstack-ai/cloud` is not readable from here, so the
      //    handler body quoted on the card (`packages/service-cloud/src/routes/
      //    environment-lifecycle.ts`, POST `/cloud/environments`, spreading
      //    `environment` / `warnings` / `durationMs` / conditional
      //    `hostnameAssignment`) is the card author's 2026-08-28 measurement,
      //    relayed. No gate in this repo can check it.
      //  - `ProvisionEnvironmentResponseSchema` additionally declares a REQUIRED
      //    `credential`, which that handler quote does not send, and marks
      //    `warnings` `.optional()`, which the ruling declares present. Both
      //    divergences are recorded and UNJUDGED; neither is settled here. The
      //    `credential` one is why binding the schema is not the safe default
      //    it looks like: it would make this SDK declare a key the wire does
      //    not carry — this method's own defect class, pointed the other way.
      return this.unwrapResponse<{
        environment: any;
        warnings: string[];
        durationMs: number;
        hostnameAssignment?: { requestedHostname: string; assignedHostname: string };
      }>(res);
    },

    /**
     * Update an environment. The control plane accepts exactly three keys on
     * this route: `display_name`, `is_default` and `metadata`.
     *
     * ⛔ Every other key is REFUSED, ⛔ not silently dropped — an unknown or
     * read-only key is answered with a **400**. Silent-drop is the assumption
     * a caller reasonably makes today, and it is the wrong one: the write does
     * not half-succeed, the whole call fails loudly.
     *
     * - `plan` — read-only column. Plan changes go through the billing routes,
     *   never through this call.
     * - `status` — read-only column. Use the lifecycle actions instead:
     *   archive / restore / suspend / resume.
     * - `visibility` — server-owned, `private` today. The control plane forces
     *   it at create time and refuses the column here; a write entry arrives
     *   with the public-listing feature, on its OWN endpoint rather than this
     *   generic update (2026-09-12 maintainer ruling). This SDK carries no
     *   method for that write: `updateVisibility` was RETIRED with exactly this
     *   refusal as its reason — see the retirement note below.
     *
     * ⚠️ That 400 is an INHERITED reading, not one measured from this repo:
     * `/api/v1/cloud/*` is served by `objectstack-ai/cloud`, which is not
     * readable from here, so no gate in this repo can check it — the same
     * constraint the namespace docblock above records for the wire's casing.
     *
     * `patch` stays `Record<string, unknown>` deliberately. Narrowing it to a
     * named type would narrow a published accept-set, which is a breaking
     * change to this SDK and the maintainer's ruling to make, not a doc fix's.
     */
    update: async (id: string, patch: Record<string, unknown>) => {
      const res = await this.fetch(`${this.baseUrl}/api/v1/cloud/environments/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      return this.unwrapResponse<{ environment: any }>(res);
    },

    /**
     * Delete an environment — `DELETE /api/v1/cloud/environments/:id` — in the
     * hosted control plane's TWO steps (cloud ADR-0014): no live environment is
     * ever one call from irreversible destruction.
     *
     * 1. **Archive.** A live environment (active, provisioning, suspended, …) is
     *    archived, whatever the flags. Its row and data are retained and it stays
     *    recoverable until the retention window (`retentionDays`) ends, when the
     *    control plane reclaims it. An archived environment deleted again without
     *    `purge` stays archived and gets the same answer. The answer is
     *    `deleted: false, archived: true`.
     * 2. **Purge.** `purge: true` on an environment that is ALREADY archived tears
     *    it down now, irreversibly — dependent rows, the physical database,
     *    domains and attachments. The answer is `deleted: true, purged: true`.
     *    `purge` on a live environment is deferred, never honoured: that call
     *    archives it and answers `purgeDeferred: true`; delete again with `purge`
     *    to tear it down.
     *
     * A `failed` environment (provisioning never completed) is torn down in ONE
     * call, with or without `purge`.
     *
     * `force` and `purge` are independent confirmations; neither implies the
     * other. `force: true` confirms the organization's PRODUCTION environment
     * (for a legacy row with no `environment_type`, its default environment). It
     * is required on every delete of one — the archiving call and the purging
     * call — and it is never a purge: tearing down a production environment is
     * `{ force: true }`, then `{ force: true, purge: true }`.
     *
     * Refusals reject instead of resolving (read `err.httpStatus` / `err.code`):
     * `409` for a production environment without `force` and for a system
     * environment, `404` for an id the caller cannot see, `403` for an
     * organization member who is neither an owner/admin nor the environment's
     * creator.
     *
     * The resolved value is one of the route's two 200 answers, discriminated by
     * `deleted`; each member declares exactly the keys that answer carries.
     *
     * **`outcome` and `message` are both optional, on purpose.** The control
     * plane is moving from composing an English sentence to reporting a
     * closed fact (ruling B on objectstack-ai/cloud#2315: the server returns
     * facts, the console composes the message in the user's locale, from the
     * action's `outcomeMessages`). The two ends land in order — this SDK
     * first, the control plane last — so at any moment a 200 may carry the
     * sentence, the fact, or both, and this type claims neither as
     * guaranteed. `outcome` is the closed vocabulary to read, split by arm:
     * `archived` (a live environment archived now), `already_archived` (an
     * archived one deleted again without `purge`), `purge_deferred` (`purge`
     * asked of a live environment, archived instead) — and `destroyed` on the
     * teardown answer. A caller that branches on what happened reads
     * `deleted` / `purgeDeferred`, which every answer carries, or `outcome`
     * when present; ⛔ never the `message` prose.
     */
    delete: async (id: string, opts?: { force?: boolean; purge?: boolean }) => {
      const params = new URLSearchParams();
      if (opts?.force) params.set('force', '1');
      if (opts?.purge) params.set('purge', '1');
      const qs = params.toString();
      const res = await this.fetch(
        `${this.baseUrl}/api/v1/cloud/environments/${encodeURIComponent(id)}${qs ? `?${qs}` : ''}`,
        { method: 'DELETE' },
      );
      return this.unwrapResponse<
        | {
            environmentId: string;
            deleted: false;
            archived: true;
            /**
             * Which archive happened, as a closed fact: `archived` (archived now),
             * `already_archived` (it already was, and stays so), `purge_deferred`
             * (`purge` was asked of a live environment; it was archived instead).
             * Optional until the control plane reports it — see the docblock above.
             */
            outcome?: 'archived' | 'already_archived' | 'purge_deferred';
            /** `true` when `purge` was asked of a LIVE environment: it was archived instead — delete again with `purge`. */
            purgeDeferred: boolean;
            /** Days the archived environment is retained before the control plane reclaims it. */
            retentionDays: number;
            /** Always empty on an archive. */
            warnings: string[];
            /**
             * The control plane's English account of what happened. Optional: the
             * sentence leaves the wire as `outcome` replaces it — compose display
             * copy from `outcome`, never parse this.
             */
            message?: string;
          }
        | {
            environmentId: string;
            deleted: true;
            purged: true;
            /** `destroyed` — the environment was torn down. Optional until the control plane reports it. */
            outcome?: 'destroyed';
            /** Best-effort cleanup steps that failed after the teardown itself succeeded. */
            warnings: string[];
          }
      >(res);
    },

    /**
     * Confirm the caller can use this environment. The control plane reads
     * the environment, checks the caller is a member of it, and answers it
     * back. It writes no server state: the session is not changed (the answer
     * carries `sessionUpdated: false`), and later requests are not routed by
     * this call. Which environment a client targets is the caller's own
     * choice: the CLI keeps it in its local credentials and sends it on each
     * request.
     */
    activate: async (id: string) => {
      const res = await this.fetch(`${this.baseUrl}/api/v1/cloud/environments/${encodeURIComponent(id)}/activate`, {
        method: 'POST',
      });
      return this.unwrapResponse<{ environment: any; sessionUpdated: boolean }>(res);
    },

    /**
     * Rotate the active database credential for this environment.
     */
    rotateCredential: async (id: string, plaintext: string) => {
      const res = await this.fetch(`${this.baseUrl}/api/v1/cloud/environments/${encodeURIComponent(id)}/credentials/rotate`, {
        method: 'POST',
        body: JSON.stringify({ plaintext }),
      });
      return this.unwrapResponse<{ credential: any }>(res);
    },

    /**
     * Update the hostname bound to this environment. Validates format and
     * uniqueness server-side; invalidates the dispatcher's routing cache.
     */
    updateHostname: async (id: string, hostname: string) => {
      const res = await this.fetch(`${this.baseUrl}/api/v1/cloud/environments/${encodeURIComponent(id)}/hostname`, {
        method: 'POST',
        body: JSON.stringify({ hostname }),
      });
      return this.unwrapResponse<{ environment: any }>(res);
    },

    // ⛔ RETIRED — `updateVisibility(id, visibility)` was REMOVED from this
    // namespace under ADR-0049 enforce-or-remove (#17964; director-seat decision
    // batch #132 item 1, maintainer 「同意」 2026-09-13). It PATCHed the generic
    // `/api/v1/cloud/environments/:id` route with `{ visibility }`, and
    // `visibility` is one of the server-owned columns that route refuses (see
    // `update` above): a published method whose only behaviour was a write the
    // control plane rejects. Declared-but-unfulfillable, so it is removed rather
    // than left throwing forever.
    //
    // ADR-0087 structured TODO. A CALL SITE HAS NO CONVERSION — `objectstack
    // migrate meta` rewrites stored metadata and an SDK call site is not stored
    // metadata — so the TODO, not a conversion entry, is the channel that exists:
    //
    //   surface      `ObjectStackClient.environments.updateVisibility(id, visibility)`
    //   reason       the capability its docblock described does not exist. The
    //                2026-09-12 maintainer ruling keeps `visibility` server-owned
    //                and forced to `private` until the public-listing feature
    //                ships, at which point it arrives on its OWN endpoint rather
    //                than on this generic update — so this method was never going
    //                to be the carrier, even once the capability lands.
    //   acceptance   when that endpoint ships, a NEW method is written here
    //                against it. ⛔ Do not restore this one: restoring it
    //                re-declares the generic-update write the control plane
    //                refuses.
    //
    // There is no rewrite for a caller to apply — delete the call; the compiler
    // is the channel that reaches every TypeScript consumer. Nothing in this repo
    // called it, measured at retirement with a positive control on the sibling
    // `updateHostname`.

    /**
     * List published artifact revisions for an environment. Each revision has
     * an immutable commitId (content-addressable) and storage_key.
     * Optional `branch` filter narrows to a single logical branch
     * (default branch `main` also matches rows with NULL `branch`).
     */
    listRevisions: async (id: string, opts?: { limit?: number; cursor?: string; branch?: string }) => {
      const params = new URLSearchParams();
      if (opts?.limit !== undefined) params.set('limit', String(opts.limit));
      if (opts?.cursor) params.set('cursor', opts.cursor);
      if (opts?.branch) params.set('branch', opts.branch);
      const qs = params.toString();
      const res = await this.fetch(
        `${this.baseUrl}/api/v1/cloud/environments/${encodeURIComponent(id)}/revisions${qs ? `?${qs}` : ''}`,
      );
      return this.unwrapResponse<{
        items: Array<{
          commitId: string;
          checksum: string;
          storageKey: string;
          sizeBytes: number;
          builtAt: string;
          publishedAt: string;
          publishedBy: string | null;
          note: string | null;
          isCurrent: boolean;
          branch: string;
          isBranchHead: boolean;
        }>;
        nextCursor: string | null;
        branch: string | null;
      }>(res);
    },

    /**
     * List logical branches for an environment. Each branch has a head commit
     * (latest published revision on that branch) and a count of revisions.
     * Branches without a head row (e.g. all rows demoted) are omitted.
     */
    listBranches: async (id: string) => {
      const res = await this.fetch(
        `${this.baseUrl}/api/v1/cloud/environments/${encodeURIComponent(id)}/branches`,
      );
      return this.unwrapResponse<{
        environmentId: string;
        branches: Array<{
          branch: string;
          headCommitId: string;
          headRevisionId: string;
          revisionCount: number;
          headPublishedAt: string | null;
          headNote: string | null;
          isCurrent: boolean;
        }>;
      }>(res);
    },

    /**
     * Rename a branch. Updates every revision row in `from` to `to`.
     * 409 if `to` already has rows.
     */
    renameBranch: async (id: string, from: string, to: string) => {
      const res = await this.fetch(
        `${this.baseUrl}/api/v1/cloud/environments/${encodeURIComponent(id)}/branches/${encodeURIComponent(from)}/rename`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ newName: to }),
        },
      );
      return this.unwrapResponse<{ environmentId: string; from: string; to: string; renamed: number }>(res);
    },

    /**
     * Delete (demote) a branch. Soft-removal — clears `is_branch_head` on
     * every row in this branch; the revisions themselves remain. The
     * `main` branch and any branch carrying the active revision cannot be
     * deleted.
     */
    deleteBranch: async (id: string, name: string) => {
      const res = await this.fetch(
        `${this.baseUrl}/api/v1/cloud/environments/${encodeURIComponent(id)}/branches/${encodeURIComponent(name)}`,
        { method: 'DELETE' },
      );
      return this.unwrapResponse<{ environmentId: string; branch: string; demoted: number; totalRevisions: number }>(res);
    },

    /**
     * Retry provisioning for an environment stuck in `failed` (or
     * `provisioning`) state. The server re-runs the driver handshake; on
     * success the environment flips to `active`, on failure it stays
     * `failed` with `metadata.provisioningError` updated.
     */
    retryProvisioning: async (id: string) => {
      const res = await this.fetch(`${this.baseUrl}/api/v1/cloud/environments/${encodeURIComponent(id)}/retry`, {
        method: 'POST',
      });
      return this.unwrapResponse<{ environment: any }>(res);
    },

    /**
     * List ObjectQL drivers registered on the server. Useful for populating a
     * driver selector when provisioning a new environment (memory / turso /
     * future sql drivers). Returned `name` is the short alias (e.g. `memory`,
     * `turso`); `driverId` is the full FQN (e.g. `com.objectstack.driver.memory`).
     */
    listDrivers: async () => {
      const res = await this.fetch(`${this.baseUrl}/api/v1/cloud/drivers`);
      return this.unwrapResponse<{ drivers: Array<{ name: string; driverId: string }>; total: number }>(res);
    },

    // The former `listTemplates` was removed in #3702 — it built
    // `GET /api/v1/cloud/templates`, which nothing mounts in this repo or in
    // `cloud` (the string occurred exactly once in each: at the call itself),
    // so every invocation was a 404. Templates are a DATA concept — the
    // `sys_package_templates` view over `sys_package` (`is_starter = true`) —
    // never a route; `cloud`'s ledger pins that absence deliberately. It comes
    // back when a route exists to back it, with an `sdk` ledger row proving so.

    /**
     * Per-environment package installation management (Power Apps "solution" model).
     * Install records are stored in the environment's own database.
     */
    packages: {
      /** List all packages installed in a specific environment. */
      list: async (envId: string) => {
        const res = await this.fetch(`${this.baseUrl}/api/v1/cloud/environments/${encodeURIComponent(envId)}/packages`);
        return this.unwrapResponse<{ packages: any[]; total: number }>(res);
      },

      /**
       * Install a package into the environment. Over an older installed version
       * this is an upgrade, and the control plane can refuse it with the same
       * three questions as `upgrade`. Each refusal rejects with
       * `err.httpStatus` `409` before anything is written:
       *
       * - `err.code` `PERMISSION_RECONSENT_REQUIRED`: the version asks for
       *   permissions this installation was not granted. `err.details.widened`
       *   names them. Answer with `reconsent: true`.
       * - `err.code` `ACCESS_UPGRADE_CONFIRMATION_REQUIRED`: the version changes
       *   what access choices made in this environment cover.
       *   `err.details.findings` lists each change, with a one-line `describe`.
       *   Answer with `confirmAccessUpgrade`, the token in
       *   `err.details.findingSet`.
       * - `err.code` `SCHEMA_UPGRADE_CONFIRMATION_REQUIRED`: the version renames
       *   or retypes stored fields. `err.details.findings` says which. Answer
       *   with `confirmSchemaUpgrade`, the token in `err.details.findingSet`.
       *
       * ⛔ Show what the refusal names to the person who decides, and answer only
       * once they agree. Then call again with the same `body`, its `version` set
       * to `err.details.version`. One version can be refused for more than one of
       * them, one after the other: the call that gets through carries every answer.
       * A token answers only the refusal it came from.
       *
       * @example
       * <!-- os:check -->
       * ```ts
       * import type { ObjectStackClient } from '@objectstack/client';
       *
       * declare const client: ObjectStackClient;
       * declare function personAccepts(permissions: Record<string, string[]>): Promise<boolean>;
       *
       * const { packages } = client.environments;
       * try {
       *   await packages.install('env_1', { packageId: 'com.acme.crm', version: '2.0.0' });
       * } catch (err) {
       *   const { code, details } = err as { code?: string; details: { widened: Record<string, string[]> } };
       *   if (code !== 'PERMISSION_RECONSENT_REQUIRED') throw err;
       *   if (await personAccepts(details.widened)) {
       *     await packages.install('env_1', { packageId: 'com.acme.crm', version: '2.0.0' }, { reconsent: true });
       *   }
       * }
       * ```
       */
      install: async (envId: string, body: {
        packageId: string;
        version?: string;
        settings?: Record<string, unknown>;
        enableOnInstall?: boolean;
      }, opts?: {
        /**
         * The `findingSet` token of the `SCHEMA_UPGRADE_CONFIRMATION_REQUIRED`
         * refusal this call answers, copied from `err.details.findingSet`. Omit
         * it unless an install was refused for want of it.
         */
        confirmSchemaUpgrade?: string;
        /**
         * `true` grants the version the permissions a
         * `PERMISSION_RECONSENT_REQUIRED` refusal named in `err.details.widened`,
         * once a person agreed to them. Omit it unless an install was refused for
         * want of it.
         */
        reconsent?: boolean;
        /**
         * The `findingSet` token of the `ACCESS_UPGRADE_CONFIRMATION_REQUIRED`
         * refusal this call answers, copied from `err.details.findingSet` once a
         * person agreed to the access changes in `err.details.findings`. Omit it
         * unless an install was refused for want of it.
         */
        confirmAccessUpgrade?: string;
      }) => {
        const res = await this.fetch(`${this.baseUrl}/api/v1/cloud/environments/${encodeURIComponent(envId)}/packages`, {
          method: 'POST',
          // An absent answer is `undefined`, which JSON drops: the body is then
          // `body` alone. `body` is spread last so an untyped caller that already
          // puts these wire keys in it still sends them.
          body: JSON.stringify({
            confirm_schema_upgrade: opts?.confirmSchemaUpgrade,
            reconsent: opts?.reconsent,
            confirm_access_upgrade: opts?.confirmAccessUpgrade,
            ...body,
          }),
        });
        return this.unwrapResponse<{ package: any }>(res);
      },

      /** Get a single installation record. */
      get: async (envId: string, pkgId: string) => {
        const res = await this.fetch(`${this.baseUrl}/api/v1/cloud/environments/${encodeURIComponent(envId)}/packages/${encodeURIComponent(pkgId)}`);
        return this.unwrapResponse<{ package: any }>(res);
      },

      /** Enable a previously disabled package. */
      enable: async (envId: string, pkgId: string) => {
        const res = await this.fetch(`${this.baseUrl}/api/v1/cloud/environments/${encodeURIComponent(envId)}/packages/${encodeURIComponent(pkgId)}/enable`, {
          method: 'PATCH',
        });
        return this.unwrapResponse<{ package: any }>(res);
      },

      /** Disable an installed package (metadata will not be loaded). */
      disable: async (envId: string, pkgId: string) => {
        const res = await this.fetch(`${this.baseUrl}/api/v1/cloud/environments/${encodeURIComponent(envId)}/packages/${encodeURIComponent(pkgId)}/disable`, {
          method: 'PATCH',
        });
        return this.unwrapResponse<{ package: any }>(res);
      },

      /** Uninstall a package from the environment. Forbidden for scope=platform packages. */
      uninstall: async (envId: string, pkgId: string) => {
        const res = await this.fetch(`${this.baseUrl}/api/v1/cloud/environments/${encodeURIComponent(envId)}/packages/${encodeURIComponent(pkgId)}`, {
          method: 'DELETE',
        });
        return this.unwrapResponse<{ id: string; success: boolean }>(res);
      },

      /**
       * Upgrade an installed package to a newer version (the one the control
       * plane's registry holds when `targetVersion` is omitted).
       *
       * **An upgrade that would rename or retype stored fields without carrying
       * their values has to be confirmed.** A rename the package declares
       * (`renamedFrom`) is carried and asks for nothing. Without a confirmation
       * the call rejects before anything is written, with `err.httpStatus` `409`
       * and `err.code` `SCHEMA_UPGRADE_CONFIRMATION_REQUIRED`:
       *
       * - `err.details.findings`: what has to be confirmed, each entry with a
       *   one-line `describe` to show to a person.
       * - `err.details.findingSet`: the token that confirms exactly those
       *   findings.
       *
       * Show the findings to the person who decides. Once they accept them, call
       * again with the token as `confirmSchemaUpgrade`, naming the same
       * `targetVersion`. ⛔ Do not send the token on without that step: it
       * accepts each finding as listed, stored values included.
       *
       * The token stands for the findings, not for the upgrade. When they have
       * changed since (another target version, another version installed in
       * between), the call rejects again, with the new findings and their token.
       *
       * **An upgrade that asks for permissions this installation was not granted
       * has to be agreed to.** Without that the call rejects before anything is
       * written, with `err.httpStatus` `409` and `err.code`
       * `PERMISSION_RECONSENT_REQUIRED`. `err.details.widened` names the added
       * permissions by kind (`{ network: ['api.example.com'] }`), and
       * `err.details.version` the version that asks for them. ⛔ Show them to the
       * person who decides, and only once they agree call again with
       * `reconsent: true`. Name that version as `targetVersion`: `reconsent`
       * carries no token, so it grants whatever the upgraded version asks for.
       *
       * **An upgrade that changes what access choices made in this environment
       * cover has to be confirmed too.** Without that the call rejects before
       * anything is written, with `err.httpStatus` `409` and `err.code`
       * `ACCESS_UPGRADE_CONFIRMATION_REQUIRED`. `err.details.findings` lists each
       * access change, with a one-line `describe` to show to a person, and
       * `err.details.findingSet` is the token that confirms exactly those. ⛔ Only
       * once the person who decides agrees to the listed changes, call again with
       * that token as `confirmAccessUpgrade`, naming the same `targetVersion`.
       * When the changes are others by then, the call rejects again, with the new
       * list and its token.
       *
       * One upgrade can be refused for more than one of these, one after the
       * other. The call that gets through carries every answer, and a token
       * answers only the refusal it came from.
       *
       * @example
       * <!-- os:check -->
       * ```ts
       * import type { ObjectStackClient } from '@objectstack/client';
       *
       * declare const client: ObjectStackClient;
       * declare function personAccepts(changes: string[]): Promise<boolean>;
       *
       * const { packages } = client.environments;
       * try {
       *   await packages.upgrade('env_1', 'com.acme.crm', '2.0.0');
       * } catch (err) {
       *   const { code, details } = err as {
       *     code?: string;
       *     details: { findings: Array<{ describe: string }>; findingSet: string };
       *   };
       *   if (code !== 'SCHEMA_UPGRADE_CONFIRMATION_REQUIRED') throw err;
       *   if (await personAccepts(details.findings.map((f) => f.describe))) {
       *     await packages.upgrade('env_1', 'com.acme.crm', '2.0.0', { confirmSchemaUpgrade: details.findingSet });
       *   }
       * }
       * ```
       */
      upgrade: async (envId: string, pkgId: string, targetVersion?: string, opts?: {
        /**
         * The `findingSet` token of the `SCHEMA_UPGRADE_CONFIRMATION_REQUIRED`
         * refusal this call answers, copied from `err.details.findingSet`. Omit
         * it unless an upgrade was refused for want of it.
         */
        confirmSchemaUpgrade?: string;
        /**
         * `true` grants the version the permissions a
         * `PERMISSION_RECONSENT_REQUIRED` refusal named in `err.details.widened`,
         * once a person agreed to them. Omit it unless an upgrade was refused for
         * want of it.
         */
        reconsent?: boolean;
        /**
         * The `findingSet` token of the `ACCESS_UPGRADE_CONFIRMATION_REQUIRED`
         * refusal this call answers, copied from `err.details.findingSet` once a
         * person agreed to the access changes in `err.details.findings`. Omit it
         * unless an upgrade was refused for want of it.
         */
        confirmAccessUpgrade?: string;
      }) => {
        const res = await this.fetch(`${this.baseUrl}/api/v1/cloud/environments/${encodeURIComponent(envId)}/packages/${encodeURIComponent(pkgId)}/upgrade`, {
          method: 'POST',
          // An absent answer is `undefined`, which JSON drops: the body is then `{ targetVersion }` alone.
          body: JSON.stringify({
            targetVersion,
            confirm_schema_upgrade: opts?.confirmSchemaUpgrade,
            reconsent: opts?.reconsent,
            confirm_access_upgrade: opts?.confirmAccessUpgrade,
          }),
        });
        return this.unwrapResponse<{ package: any }>(res);
      },
    },
  };

  /**
   * Environment-scoped client factory.
   *
   * Returns a thin wrapper around the data / meta / packages namespaces that
   * prefixes every request with `/api/v1/environments/:environmentId/...`. Use this
   * when the server has `enableProjectScoping: true` in its REST API config.
   * (That config key keeps the old spelling deliberately here: it is a REAL,
   * live key read by `packages/cli/src/commands/serve.ts`, on the REST API's
   * surface rather than this client's, so renaming it is a different breaking
   * change on a different package — naming it correctly is what keeps this
   * sentence true.)
   *
   * Backward compatibility: `client.data.*`, `client.meta.*`, and
   * `client.packages.*` continue to work unchanged; they hit unscoped routes
   * and rely on hostname / `X-Environment-Id` header / session resolution.
   *
   * @example
   * <!-- os:check -->
   * ```ts
   * import type { ObjectStackClient } from '@objectstack/client';
   *
   * declare const client: ObjectStackClient;
   *
   * const scoped = client.environment('00000000-0000-0000-0000-000000000001');
   * const tasks = await scoped.data.find('task', { top: 10 });
   * const objects = await scoped.meta.getItems('object');
   * ```
   */
  environment(environmentId: string): ScopedEnvironmentClient {
    if (!environmentId) {
      throw new Error('[ObjectStack] environment(id): environmentId is required');
    }
    return new ScopedEnvironmentClient(this, environmentId);
  }

  // ── Internal accessors exposed to ScopedEnvironmentClient ──────────────
  // The scoped client lives in the same module so using module-level access
  // works; TypeScript requires these to be accessible, so we expose them via
  // small protected getters that keep the public surface unchanged.
  /** @internal */
  _baseUrl(): string { return this.baseUrl; }
  /** @internal */
  _fetch(url: string, init?: RequestInit): Promise<Response> {
    return this.fetch(url, init);
  }
  /** @internal */
  _unwrap<T>(res: Response): Promise<T> { return this.unwrapResponse<T>(res); }
  /** @internal */
  _isFilterAST(v: unknown): boolean { return this.isFilterAST(v); }

  /**
   * @internal The CRUD data prefix this client's server actually mounts, read
   * off the advertised routes (commit cf74a1128).
   *
   * `crud.dataPrefix` moves the mounted CRUD paths and the advertised
   * discovery document TOGETHER — REST builds every data route as
   * `${basePath}${crud.dataPrefix}` and then advertises the same value as
   * `routes.data = ${realBase}${crud.dataPrefix}`. The SDK is the third
   * surface that has to describe those same paths, so it must read the value
   * rather than restate it: a deployment on a non-default prefix mounts
   * nothing at `/data`, and a client that assumes `/data` calls paths that do
   * not exist.
   *
   * The advertised `routes.data` is `{realBase}{dataPrefix}` — ONE string
   * carrying TWO unknowns, and no discovery key carries either half alone.
   * The split is recovered in the order below, and where it cannot be
   * recovered this DECLINES to the conventional `/data` rather than guess,
   * exactly as `_apiBase()` declines rather than return a base of unknown
   * shape:
   *
   *   1. If the advertised value already ends with the conventional `/data`,
   *      that IS the prefix. Taking this first is what makes the change
   *      incapable of regressing a deployment that works today: every rule
   *      below can only run in the branch where the current code — which
   *      knows the single literal `/data` — is ALREADY wrong.
   *   2. Otherwise `routes.metadata` supplies the missing equation. It is
   *      `{realBase}{metadata.prefix}` over the SAME `realBase` (both are
   *      substituted from one `realBase` in the same discovery handler), so
   *      the two advertised routes share exactly `realBase` plus whatever
   *      their two prefixes happen to share. Cutting their common run back to
   *      its last `/` therefore lands on the `realBase` boundary, and the
   *      remainder of `routes.data` is the prefix. This is also correct when
   *      the document was served from the environment-scoped mount, where
   *      both routes carry the same `/environments/{id}` segment and it
   *      simply becomes part of the shared run.
   *
   * A derived prefix of `/` or empty is not a prefix this understands, so it
   * declines too, as does the case where the two routes share nothing but the
   * leading `/` and therefore share no base at all. The one shape that survives all of it — a deployment that
   * moved `dataPrefix` off `/data` AND whose `routes.metadata` is not
   * substituted from the same base (i.e. `api.enableMetadata` is off) — is
   * one the SDK cannot serve today either; it keeps today's answer.
   */
  _dataPrefix(): string {
    const data = this.discoveryInfo?.routes?.data;
    if (typeof data !== 'string' || !data) return DEFAULT_DATA_PREFIX;

    // (1) The conventional prefix — today's entire rule, kept first.
    if (data.endsWith(DEFAULT_DATA_PREFIX)) return DEFAULT_DATA_PREFIX;

    // (2) `routes.metadata` as the second equation over the same `realBase`.
    const meta = this.discoveryInfo?.routes?.metadata;
    if (typeof meta !== 'string' || !meta || meta === data) return DEFAULT_DATA_PREFIX;

    let shared = 0;
    while (shared < data.length && shared < meta.length
           && data.charCodeAt(shared) === meta.charCodeAt(shared)) shared++;

    // `boundary === 0` means the two advertised routes have nothing in common
    // but the leading `/` — so they do NOT share a `realBase`, and the whole of
    // `routes.data` would be mistaken for the prefix. That happens when
    // `routes.metadata` was never substituted from this deployment's base (its
    // endpoints are off, so it still carries the conventional literal) while
    // `routes.data` was. Decline: a wrong prefix is worse than today's.
    const boundary = data.lastIndexOf('/', shared - 1);
    if (boundary <= 0) return DEFAULT_DATA_PREFIX;

    const derived = data.slice(boundary);
    return derived.length > 1 ? derived : DEFAULT_DATA_PREFIX;
  }

  /**
   * @internal The metadata prefix this client's server actually mounts, read
   * off the advertised routes (#16675).
   *
   * The defect commit cf74a1128 fixed, one key over, so deliberately the same
   * derivation shape as {@link ObjectStackClient._dataPrefix}, fallback
   * discipline included. `metadata.prefix` moves the mounted metadata paths
   * and the advertised discovery document TOGETHER — REST builds every
   * metadata route as `${basePath}${metadata.prefix}` and then advertises the
   * same value as `routes.metadata = ${realBase}${metadata.prefix}`. The SDK
   * is the third surface that has to describe those same paths, so it must
   * read the value rather than restate it: a deployment on a non-default
   * prefix mounts nothing at `/meta`, and a client that assumes `/meta` calls
   * paths that do not exist.
   *
   * The advertised `routes.metadata` is `{realBase}{metadata.prefix}` — ONE
   * string carrying TWO unknowns, and no discovery key carries either half
   * alone. The split is recovered in the order below, and where it cannot be
   * recovered this DECLINES to the conventional `/meta` rather than guess. An
   * SDK must not become unusable because a server's discovery document is
   * missing a key:
   *
   *   1. If the advertised value already ends with the conventional `/meta`,
   *      that IS the prefix. Taking this first is what makes the change
   *      incapable of regressing a deployment that works today: every rule
   *      below can only run in the branch where the current code — which
   *      knows the single literal `/meta` — is ALREADY wrong. It is also what
   *      keeps a DEFAULT deployment free of any new dependency: the answer is
   *      reached from `routes.metadata` alone, and an unconnected client
   *      never reaches a rule at all.
   *   2. Otherwise `routes.data` supplies the missing equation. It is
   *      `{realBase}{crud.dataPrefix}` over the SAME `realBase` (both are
   *      substituted from one `realBase` in the same discovery handler), so
   *      the two advertised routes share exactly `realBase` plus whatever
   *      their two prefixes happen to share. Cutting their common run back to
   *      its last `/` therefore lands on the `realBase` boundary, and the
   *      remainder of `routes.metadata` is the prefix. This is also correct
   *      when the document was served from the environment-scoped mount,
   *      where both routes carry the same `/environments/{id}` segment and it
   *      simply becomes part of the shared run.
   *
   * A derived prefix of `/` or empty is not a prefix this understands, so it
   * declines too, as does the case where the two routes share nothing but the
   * leading `/` and therefore share no base at all. The one shape that
   * survives all of it — a deployment that moved `metadata.prefix` off
   * `/meta` AND whose `routes.data` is not substituted from the same base
   * (i.e. `api.enableCrud` is off) — is one the SDK cannot serve today
   * either; it keeps today's answer.
   */
  _metaPrefix(): string {
    const meta = this.discoveryInfo?.routes?.metadata;
    if (typeof meta !== 'string' || !meta) return DEFAULT_META_PREFIX;

    // (1) The conventional prefix — today's entire rule, kept first.
    if (meta.endsWith(DEFAULT_META_PREFIX)) return DEFAULT_META_PREFIX;

    // (2) `routes.data` as the second equation over the same `realBase`.
    const data = this.discoveryInfo?.routes?.data;
    if (typeof data !== 'string' || !data || data === meta) return DEFAULT_META_PREFIX;

    let shared = 0;
    while (shared < meta.length && shared < data.length
           && meta.charCodeAt(shared) === data.charCodeAt(shared)) shared++;

    // `boundary === 0` means the two advertised routes have nothing in common
    // but the leading `/` — so they do NOT share a `realBase`, and the whole
    // of `routes.metadata` would be mistaken for the prefix. That happens when
    // `routes.data` was never substituted from this deployment's base (its
    // endpoints are off, so it still carries the conventional literal) while
    // `routes.metadata` was. Decline: a wrong prefix is worse than today's.
    const boundary = meta.lastIndexOf('/', shared - 1);
    if (boundary <= 0) return DEFAULT_META_PREFIX;

    const derived = meta.slice(boundary);
    return derived.length > 1 ? derived : DEFAULT_META_PREFIX;
  }

  /**
   * @internal The unscoped API base this client's server actually serves,
   * derived from the advertised routes (#6714 face 3).
   *
   * There is no discovery key that carries the raw API base itself, and the
   * `scoping` block carries posture only (`enabled` / `resolution` / `scoped`
   * / `environmentId` — no path), so the one derivable source is
   * `routes.data`: the REST discovery endpoint advertises it as
   * `{realBase}{dataPrefix}` with `dataPrefix` defaulting to `/data`. This
   * derivation strips that advertised suffix — `_dataPrefix()` reads which
   * suffix it is (commit cf74a1128), so a deployment that moves `crud.dataPrefix` off
   * the default no longer forces this derivation to decline. When the suffix
   * is not derivable either, the caller falls back to the `/api/v1`
   * convention — exactly today's behavior, so the change is strictly "follow
   * the advertised base when it is derivable".
   *
   * When the discovery response was served from the environment-scoped mount
   * (`scoping.scoped`), `routes.data` is `{base}/environments/{id}/data`; the
   * scope segment must come off so the returned base is the UNSCOPED one (the
   * scoped client re-appends its own environment id, which need not be the one
   * discovery resolved). `scoping.environmentId` names that segment when the
   * server resolved one — but rest advertises it as `req.params?.environmentId`,
   * so a host that did not populate the route param answers `scoped: true` with
   * NO id and a `routes.data` still carrying the literal `:environmentId`. That
   * case strips one trailing `/environments/{segment}` on the strength of
   * `scoped` alone, which is sound because a scoped response's base ends with
   * that segment by construction. If NEITHER shape is present the advertised
   * base is not one this derivation understands, so it declines rather than
   * return a base of unknown shape — handing back a still-scoped base would make
   * `scope()` build a doubled `/environments/…/environments/…` URL, i.e.
   * strictly WORSE than the hardcode this replaces. Declining is always
   * byte-identical to today.
   */
  _apiBase(): string {
    const data = this.discoveryInfo?.routes?.data;
    const dataPrefix = this._dataPrefix();
    if (typeof data === 'string' && data.endsWith(dataPrefix)) {
      let base = data.slice(0, -dataPrefix.length);
      const scoping = this.discoveryInfo?.scoping;
      if (scoping?.scoped) {
        const advertised = typeof scoping.environmentId === 'string' && scoping.environmentId
          ? `/environments/${scoping.environmentId}`
          : undefined;
        if (advertised && base.endsWith(advertised)) {
          base = base.slice(0, -advertised.length);
        } else {
          const stripped = base.replace(/\/environments\/[^/]+$/, '');
          if (stripped === base) return '/api/v1';
          base = stripped;
        }
      }
      if (base) return base;
    }
    return '/api/v1';
  }

  /**
   * Organization Services
   *
   * Thin wrapper around better-auth's organization plugin endpoints, which
   * are mounted under `/api/v1/auth/organization/**`. Used by the Studio
   * OrganizationSwitcher and the /orgs management routes.
   */
  organizations = {
    /**
     * List organizations the current user belongs to.
     * GET /api/v1/auth/organization/list
     */
    list: async () => {
      const route = this.getRoute('auth');
      const res = await this.fetch(`${this.baseUrl}${route}/organization/list`);
      const data = await res.json();
      // better-auth returns the array directly, sometimes wrapped in { data }.
      const orgs = Array.isArray(data) ? data : (data?.data ?? []);
      return { organizations: orgs as Array<{ id: string; name: string; slug?: string; logo?: string; metadata?: any }> };
    },

    /**
     * Create a new organization.
     * POST /api/v1/auth/organization/create
     *
     * Answers the new organization with `metadata` DECODED (one of the two
     * routes that does) and `members` holding exactly the creator's `owner`
     * row — measured; the vendor's OpenAPI stub names the bare Organization.
     */
    create: async (req: { name: string; slug?: string; logo?: string; metadata?: Record<string, unknown> }): Promise<OrganizationCreateResult> => {
      const route = this.getRoute('auth');
      const res = await this.fetch(`${this.baseUrl}${route}/organization/create`, {
        method: 'POST',
        body: JSON.stringify(req),
      });
      return res.json();
    },

    /**
     * Update an existing organization.
     * POST /api/v1/auth/organization/update
     *
     * better-auth requires the caller to be an owner/admin (server-side
     * enforcement); the body shape is `{ organizationId, data: {...} }`.
     */
    update: async (
      organizationId: string,
      data: { name?: string; slug?: string; logo?: string; metadata?: Record<string, unknown> },
    ): Promise<OrganizationEchoWire> => {
      const route = this.getRoute('auth');
      const res = await this.fetch(`${this.baseUrl}${route}/organization/update`, {
        method: 'POST',
        body: JSON.stringify({ organizationId, data }),
      });
      return res.json();
    },

    /**
     * Set the active organization on the current session. The server writes
     * `activeOrganizationId` on the better-auth session, which downstream
     * handlers (e.g. `EnvironmentProvisioningService`) consult.
     *
     * POST /api/v1/auth/organization/set-active
     *
     * Answers the organization row with `metadata` DECODED (see
     * {@link OrganizationWire}). Answers `null` — measured, a 4-byte body
     * — when `organizationId` is the empty string and the session has no
     * active organization to fall back to; a non-member is a thrown 403.
     */
    setActive: async (organizationId: string): Promise<OrganizationWire | null> => {
      const route = this.getRoute('auth');
      const res = await this.fetch(`${this.baseUrl}${route}/organization/set-active`, {
        method: 'POST',
        body: JSON.stringify({ organizationId }),
      });
      return res.json();
    },

    /**
     * Get full organization detail (members, invitations, teams).
     * GET /api/v1/auth/organization/get-full-organization?organizationId=...
     *
     * `metadata` is decoded here (see {@link OrganizationWire}).
     * Answers `null` (measured) when `organizationId` is the empty string and
     * the session has no active organization; an unknown id is a thrown 400.
     */
    get: async (organizationId: string): Promise<OrganizationFullWire | null> => {
      const route = this.getRoute('auth');
      const res = await this.fetch(
        `${this.baseUrl}${route}/organization/get-full-organization?organizationId=${encodeURIComponent(organizationId)}`,
      );
      return res.json();
    },

    /**
     * List members of an organization.
     */
    listMembers: async (organizationId: string): Promise<OrganizationMembersPage> => {
      const route = this.getRoute('auth');
      const res = await this.fetch(
        `${this.baseUrl}${route}/organization/list-members?organizationId=${encodeURIComponent(organizationId)}`,
      );
      return res.json();
    },

    /**
     * Invite a user to the organization.
     *
     * `role` is declared optional and STAYS optional — omitting it sends
     * `'member'`. better-auth 1.7.2's body schema for
     * `POST /organization/invite-member` makes `role` REQUIRED, so the shorter
     * call the declaration advertises was refused before it reached any
     * ObjectStack code. Measured against a real `AuthManager` (better-auth
     * 1.7.2, organization plugin, `teams: { enabled: true }`) over a real
     * `SqlDriver` (better-sqlite3):
     *
     * ```
     * invite({ email, organizationId })                  -> 400 [body.role] Invalid input  (VALIDATION_ERROR)
     * invite({ email, role: 'member', organizationId })   -> 200 status: 'pending'
     * ```
     *
     * The default is `'member'` because {@link ObjectStackClient.organizations}
     * `.invitations.resend` has always substituted exactly that over the same
     * vendor endpoint: one family, one behaviour. Since [#17274] `resend`
     * takes the default FROM HERE instead of spelling a second copy of it, so
     * the two cannot drift. It is also the least privileged name in the closed
     * membership vocabulary (ADR-0108 D1 — `orgRoleGrade` floors at `member`
     * and raises only for `owner`/`admin`), so the implicit choice cannot
     * confer more reach than the caller asked for. Declaring `role` required
     * instead would narrow a published request type to restate the vendor's
     * requirement, and buy nothing.
     *
     * ## `teamId` — declared here, and DELIVERED [#17274]
     *
     * better-auth's `invite-member` body schema carries `teamId`, and the
     * handler validates it against the organisation's own teams before
     * storing the placement on the invitation row. Measured against a real
     * `AuthManager` (better-auth 1.7.3, organization plugin,
     * `teams: { enabled: true }` — the posture `auth-manager.ts` hard-wires)
     * over a real `SqliteWasmDriver`:
     *
     * ```
     * { …, teamId: 'team_abc' }   -> 200  invitation.teamId === 'team_abc'
     * { …, teamId: 'nope' }       -> 400  Team not found            (TEAM_NOT_FOUND)
     * { …, teamId: null }         -> 400  [body.teamId] Invalid input (VALIDATION_ERROR)
     * { … }            (omitted)  -> 200  invitation.teamId === null
     * ```
     *
     * The last two rows are why this member is NOT forwarded verbatim. `null`
     * is the SDK's own spelling of "no team" — `invitations.list` answers
     * `teamId: string | null` and a caller round-trips that object straight
     * back into `resend` — while the vendor's spelling of the same fact is
     * ABSENCE. So a `null` (or an omitted member) sends no `teamId` at all,
     * and a string is forwarded unchanged. ⛔ Nothing else is normalised: an
     * unknown id must keep reaching the vendor, because `TEAM_NOT_FOUND` is
     * the loud refusal that replaces the silent drop this member used to be.
     */
    invite: async (
      req: { email: string; role?: string; organizationId?: string; teamId?: string | null },
    ): Promise<OrganizationInvitationWire<'pending'>> => {
      const route = this.getRoute('auth');
      // `teamId` is lifted out of the spread so the two spellings of "no team"
      // — `null` and absent — collapse to the ONE the vendor accepts. Every
      // other member keeps its position, which is what the byte pins in
      // `organization-invite-role-default.test.ts` assert.
      const { teamId, ...rest } = req;
      const res = await this.fetch(`${this.baseUrl}${route}/organization/invite-member`, {
        method: 'POST',
        body: JSON.stringify({
          ...rest,
          role: req.role ?? 'member',
          ...(teamId == null ? {} : { teamId }),
        }),
      });
      return res.json();
    },

    /**
     * Leave the given organization.
     */
    leave: async (organizationId: string): Promise<OrganizationMemberWithUserWire> => {
      const route = this.getRoute('auth');
      const res = await this.fetch(`${this.baseUrl}${route}/organization/leave`, {
        method: 'POST',
        body: JSON.stringify({ organizationId }),
      });
      return res.json();
    },

    /**
     * Delete an organization via better-auth's organization plugin.
     *
     * POST /api/v1/auth/organization/delete
     *
     * Answers the deleted organization's row as it stood immediately before
     * deletion (measured; `metadata` decoded, see {@link OrganizationWire}) —
     * NOT the bare id string the vendor's OpenAPI stub declares.
     *
     * better-auth removes the organization row, all members, and all
     * pending invitations. It deletes NO environment and releases no
     * environment database — no organization-plugin hook tears environments
     * down. On the hosted control plane, delete each of the organization's
     * environments first with {@link ObjectStackClient.environments}`.delete`
     * (archive, then `purge`), then delete the organization.
     */
    delete: async (organizationId: string): Promise<OrganizationWire> => {
      const route = this.getRoute('auth');
      const res = await this.fetch(`${this.baseUrl}${route}/organization/delete`, {
        method: 'POST',
        body: JSON.stringify({ organizationId }),
      });
      return res.json();
    },

    /**
     * Remove a member from an organization.
     *
     * better-auth: POST /organization/remove-member
     * Body: `{ memberIdOrEmail, organizationId? }` — note the parameter is the
     * **member id** (the row id from `member` table) or the user's email; it
     * is *not* the bare `userId`. Server enforces owner/admin permission.
     */
    removeMember: async (
      organizationId: string,
      params: { memberIdOrEmail: string },
    ): Promise<OrganizationRemoveMemberResult> => {
      const route = this.getRoute('auth');
      const res = await this.fetch(`${this.baseUrl}${route}/organization/remove-member`, {
        method: 'POST',
        body: JSON.stringify({ memberIdOrEmail: params.memberIdOrEmail, organizationId }),
      });
      return res.json();
    },

    /**
     * Change a member's role in an organization (owner/admin only).
     *
     * better-auth: POST /organization/update-member-role
     * Body: `{ memberId, role, organizationId? }`. The `memberId` is the
     * `member` table row id (not user id). `role` is one of the configured
     * organisation roles (default: `owner | admin | member`).
     *
     * Answers the updated membership row BARE (measured) — not wrapped in
     * `{ member }` as the vendor's OpenAPI stub declares, and without `user`.
     */
    updateMemberRole: async (
      organizationId: string,
      params: { memberId: string; role: string },
    ): Promise<OrganizationMemberWire> => {
      const route = this.getRoute('auth');
      const res = await this.fetch(`${this.baseUrl}${route}/organization/update-member-role`, {
        method: 'POST',
        body: JSON.stringify({ memberId: params.memberId, role: params.role, organizationId }),
      });
      return res.json();
    },

    /**
     * Look up the calling user's membership row in the GIVEN organisation.
     * Useful for permission checks on the client without having to scan the
     * full member list.
     *
     * Two requests, because no single better-auth route answers this question:
     *
     *   1. `GET /get-session` — who is calling. The body is the bare
     *      `{ user, session }` envelope for a signed-in caller (measured).
     *   2. `GET /organization/list-members?organizationId=…&filterField=userId`
     *      `&filterValue=<the caller>&limit=1` — the row, unwrapped from the
     *      one-entry page.
     *
     * ⚠️ An ANONYMOUS caller never gets a second request. Since #17881
     * (`374d9d3afa`) `plugin-auth`'s `refuseAnonymousSession` answers
     * `/get-session` the declared ADR-0112 envelope at `401` —
     * `code: 'UNAUTHENTICATED'` — instead of better-auth's `200` + the literal
     * `null`, and the SDK's shared `fetch` wrapper throws on the non-2xx. So
     * step 1 is TERMINAL for such a caller: this method rejects with that code
     * and `httpStatus: 401`, and step 2 never reaches the wire (#17238).
     *
     * ⚠️ It is deliberately NOT `GET /organization/get-active-member`, which
     * this method used to call. That handler reads only the session's
     * `activeOrganizationId` and never looks at `ctx.query`, so it answered the
     * ACTIVE organisation's row whatever id the caller named — the
     * wrong-but-plausible answer, silently. `list-members` reads
     * `ctx.query.organizationId` and its rows carry the identical shape
     * ({@link OrganizationMemberWithUserWire}), so only the addressing moved.
     * Measured 2026-09-09 (#16761) against the then-installed better-auth
     * 1.7.2, over a real `AuthManager` + `SqlDriver`. The drive is what made
     * this reading, so it is anchored rather than restamped: the family has
     * since lifted to 1.7.3 and this drive has not been re-run against it.
     *
     * What an existing caller sees change, all of it measured on the same drive:
     *
     *   - naming a NON-active organisation now answers THAT organisation's row
     *     instead of the active one's — the defect this method carried;
     *   - a caller who is not a member of `organizationId` is refused
     *     `403 YOU_ARE_NOT_A_MEMBER_OF_THIS_ORGANIZATION`. Before, the named
     *     organisation was never consulted, so the answer was about the
     *     ACTIVE one: a 200 carrying the active organisation's row, or
     *     `400 MEMBER_NOT_FOUND` when the caller had no row there either;
     *   - a caller with no active organisation gets their row rather than
     *     `400 NO_ACTIVE_ORGANIZATION` — `setActive` is no longer a
     *     precondition, which is the point of naming the organisation;
     *   - an anonymous caller was unchanged BY THIS MOVE: both routes sat
     *     behind the same better-auth session middleware, which answered
     *     `401 UNAUTHORIZED` either way. ⚠️ That row is RE-ANCHORED rather
     *     than restamped — it is no longer what such a caller reaches. Since
     *     #17881 the refusal arrives one request EARLIER, from `/get-session`
     *     as `401 UNAUTHENTICATED` (see above), so `list-members` is never
     *     asked and its `UNAUTHORIZED` is unreachable through this method;
     *   - a FALSY `organizationId` is refused here, before the wire. It used to
     *     answer the ACTIVE organisation's row at 200: better-auth resolves
     *     `ctx.query.organizationId || session.activeOrganizationId`, so an
     *     empty string fell through to session state — the same
     *     wrong-but-plausible answer this method was fixed to stop giving,
     *     surviving on one input while the contract above says "the GIVEN
     *     organisation". Naming the active organisation explicitly asks that
     *     question honestly; `auth.me()` carries the id, on
     *     `session.activeOrganizationId`.
     *
     * @param organizationId the organisation to ask about. Required and
     *   non-empty; there is no "whichever one is active" spelling, deliberately.
     * @throws if `organizationId` is falsy, or if the server answers 200 with no
     *   membership row for the caller.
     */
    getActiveMember: async (organizationId: string): Promise<OrganizationMemberWithUserWire> => {
      // A falsy id is not "the active organisation", it is a caller bug: the
      // route would silently substitute session state for the question asked.
      // Loud beats a plausible answer about the wrong organisation (#16568).
      if (!organizationId) {
        throw new Error('[ObjectStack] organizations.getActiveMember: organizationId is required');
      }
      const route = this.getRoute('auth');
      // Step 1 — the caller's own user id. Typed to the shape the route really
      // serves rather than to `SessionResponse`, which declares the REST
      // `{ success, data }` envelope this better-auth route does not use.
      const sessionRes = await this.fetch(`${this.baseUrl}${route}/get-session`, {
        headers: { Origin: this.baseUrl },
      });
      const session = (await sessionRes.json()) as { user?: { id?: string } } | null;
      // An anonymous caller never reaches this line: since #17881 the request
      // above answers `401 UNAUTHENTICATED` and the shared `fetch` wrapper
      // throws on that non-2xx, so the refusal is delivered before any filter
      // is built. The `| null` above and the `?? ''` here stay as the
      // defensive branch they always were — a 2xx body this SDK cannot read a
      // user out of yields an EMPTY filter rather than a fabricated one. The
      // refusal stays the SERVER's; nothing is invented here to stand in for it.
      const userId = session?.user?.id ?? '';
      const res = await this.fetch(
        `${this.baseUrl}${route}/organization/list-members`
          + `?organizationId=${encodeURIComponent(organizationId)}`
          + `&filterField=userId&filterValue=${encodeURIComponent(userId)}&limit=1`,
      );
      const page = (await res.json()) as OrganizationMembersPage;
      const [member] = page.members;
      if (!member) {
        // Unreachable through the route's own gate — `list-members` refuses a
        // non-member 403 before it filters, so a 200 with no row means the
        // membership vanished between the two requests. Loud beats a cast.
        throw new Error(
          `[ObjectStack] organizations.getActiveMember: no membership row for the calling user in organization "${organizationId}"`,
        );
      }
      return member;
    },

    /**
     * Invitation lifecycle — wraps better-auth's organization-plugin
     * invitation endpoints. Always go through here instead of writing to
     * `sys_invitation` via the data API: the better-auth writers handle
     * status transitions, expiry, dedupe, and the `sendInvitationEmail`
     * side-effect that the auth-manager wires up.
     */
    invitations: {
      /**
       * List pending/accepted/rejected/expired/canceled invitations for an
       * organization. Requires owner/admin role on that org.
       *
       * better-auth: GET /organization/list-invitations?organizationId=…
       */
      list: async (organizationId: string) => {
        const route = this.getRoute('auth');
        const res = await this.fetch(
          `${this.baseUrl}${route}/organization/list-invitations?organizationId=${encodeURIComponent(organizationId)}`,
        );
        const data = await res.json();
        const invitations = Array.isArray(data) ? data : (data?.data ?? data?.invitations ?? []);
        // [#7781] `status` is `InvitationStatus` (from `@objectstack/spec/identity`)
        // rather than a hand-copied literal — the SDK previously restated the
        // vocabulary and drifted from it (missing `expired`). Derived from the
        // spec union, so a future value reaches here by construction; see
        // `invitation-status-vocabulary.test.ts` for the pin.
        return { invitations: invitations as Array<{
          id: string;
          email: string;
          role: string;
          status: InvitationStatus;
          organizationId: string;
          inviterId: string;
          expiresAt: string;
          teamId?: string | null;
        }> };
      },

      /**
       * List the **current user's** incoming invitations across every
       * organisation. Used by the per-user "Invitations" inbox page.
       *
       * better-auth: GET /organization/list-user-invitations
       */
      listMine: async () => {
        const route = this.getRoute('auth');
        const res = await this.fetch(`${this.baseUrl}${route}/organization/list-user-invitations`);
        const data = await res.json();
        const invitations = Array.isArray(data) ? data : (data?.data ?? data?.invitations ?? []);
        // [#7781] Was a bare `string` — inconsistent with `list()` above and
        // just as untethered from the spec vocabulary. Same derivation as
        // `list()`.
        return { invitations: invitations as Array<{
          id: string;
          email: string;
          role: string;
          status: InvitationStatus;
          organizationId: string;
          inviterId: string;
          expiresAt: string;
        }> };
      },

      /** better-auth: POST /organization/cancel-invitation */
      cancel: async (invitationId: string): Promise<OrganizationInvitationWire<'canceled'>> => {
        const route = this.getRoute('auth');
        const res = await this.fetch(`${this.baseUrl}${route}/organization/cancel-invitation`, {
          method: 'POST',
          body: JSON.stringify({ invitationId }),
        });
        return res.json();
      },

      /** better-auth: POST /organization/accept-invitation */
      accept: async (invitationId: string): Promise<OrganizationInvitationAcceptResult> => {
        const route = this.getRoute('auth');
        const res = await this.fetch(`${this.baseUrl}${route}/organization/accept-invitation`, {
          method: 'POST',
          body: JSON.stringify({ invitationId }),
        });
        return res.json();
      },

      /** better-auth: POST /organization/reject-invitation */
      reject: async (invitationId: string): Promise<OrganizationInvitationRejectResult> => {
        const route = this.getRoute('auth');
        const res = await this.fetch(`${this.baseUrl}${route}/organization/reject-invitation`, {
          method: 'POST',
          body: JSON.stringify({ invitationId }),
        });
        return res.json();
      },

      /**
       * "Resend" an invitation. better-auth has no first-class resend
       * endpoint, so we implement it as cancel-then-invite: cancel the old
       * row (so its status flips to `canceled` and audit hooks fire), then
       * issue a fresh invite. The new invite re-runs `sendInvitationEmail`
       * on the server, so the recipient gets a brand-new accept URL.
       *
       * If `cancel()` fails (e.g. invite already accepted) the error is
       * re-thrown without re-inviting.
       *
       * ## [#17274] `teamId` reaches the wire
       *
       * This member has been declared since the family's first commit and was
       * never forwarded: the re-invite carried `email`, `role` and
       * `organizationId` only, so resending a TEAM invitation quietly landed
       * it with no team — nothing refused, nothing warned, and the placement
       * was simply gone. It is forwarded now. `null` and an omitted member
       * both mean "no team" and both send no `teamId`; see
       * {@link ObjectStackClient.organizations}`.invite` for the measured
       * vendor behaviour that fixes those spellings.
       *
       * The `role` default is likewise {@link ObjectStackClient.organizations}
       * `.invite`'s, not a second copy spelled here: an undeclared `role`
       * reaches the wire as `'member'` exactly as before, from one place.
       */
      resend: async (
        invitation: { id?: string; email: string; role?: string; organizationId: string; teamId?: string | null },
      ) => {
        if (invitation.id) {
          try {
            await this.organizations.invitations.cancel(invitation.id);
          } catch {
            // Best-effort: ignore "already canceled / accepted" so the
            // re-invite still goes out.
          }
        }
        return this.organizations.invite({
          email: invitation.email,
          role: invitation.role,
          organizationId: invitation.organizationId,
          teamId: invitation.teamId,
        });
      },
    },

    /**
     * Team management — only available when the organisation plugin is
     * configured with `teams: { enabled: true }` on the server. Calls return
     * a 4xx if teams aren't enabled; UI should hide the section in that case.
     */
    teams: {
      /** better-auth: GET /organization/list-teams?organizationId=… */
      list: async (organizationId: string) => {
        const route = this.getRoute('auth');
        const res = await this.fetch(
          `${this.baseUrl}${route}/organization/list-teams?organizationId=${encodeURIComponent(organizationId)}`,
        );
        const data = await res.json();
        const teams = Array.isArray(data) ? data : (data?.data ?? data?.teams ?? []);
        return { teams: teams as Array<{ id: string; name: string; organizationId: string; createdAt?: string }> };
      },

      /** better-auth: POST /organization/create-team */
      create: async (req: { name: string; organizationId: string }): Promise<OrganizationTeamWire> => {
        const route = this.getRoute('auth');
        const res = await this.fetch(`${this.baseUrl}${route}/organization/create-team`, {
          method: 'POST',
          body: JSON.stringify(req),
        });
        return res.json();
      },

      /** better-auth: POST /organization/update-team */
      update: async (params: { teamId: string; data: { name?: string } }): Promise<OrganizationTeamWire> => {
        const route = this.getRoute('auth');
        const res = await this.fetch(`${this.baseUrl}${route}/organization/update-team`, {
          method: 'POST',
          body: JSON.stringify(params),
        });
        return res.json();
      },

      /** better-auth: POST /organization/remove-team */
      delete: async (params: { teamId: string; organizationId?: string }): Promise<OrganizationTeamRemovedReceipt> => {
        const route = this.getRoute('auth');
        const res = await this.fetch(`${this.baseUrl}${route}/organization/remove-team`, {
          method: 'POST',
          body: JSON.stringify(params),
        });
        return res.json();
      },

      /** better-auth: GET /organization/list-team-members?teamId=… */
      listMembers: async (teamId: string) => {
        const route = this.getRoute('auth');
        const res = await this.fetch(
          `${this.baseUrl}${route}/organization/list-team-members?teamId=${encodeURIComponent(teamId)}`,
        );
        const data = await res.json();
        const members = Array.isArray(data) ? data : (data?.data ?? data?.members ?? []);
        return { members: members as Array<{ id: string; teamId: string; userId: string }> };
      },

      /** better-auth: POST /organization/add-team-member */
      addMember: async (params: { teamId: string; userId: string }): Promise<OrganizationTeamMemberWire> => {
        const route = this.getRoute('auth');
        const res = await this.fetch(`${this.baseUrl}${route}/organization/add-team-member`, {
          method: 'POST',
          body: JSON.stringify(params),
        });
        return res.json();
      },

      /** better-auth: POST /organization/remove-team-member */
      removeMember: async (params: { teamId: string; userId: string }): Promise<OrganizationTeamMemberRemovedReceipt> => {
        const route = this.getRoute('auth');
        const res = await this.fetch(`${this.baseUrl}${route}/organization/remove-team-member`, {
          method: 'POST',
          body: JSON.stringify(params),
        });
        return res.json();
      },
    },
  };

  /**
   * OAuth / OpenID Connect Provider — admin endpoints exposed by
   * `@better-auth/oauth-provider` (when enabled on the server). Lets users
   * register their own OAuth client applications, list them, and revoke them.
   *
   * All endpoints are mounted under the auth route, e.g. `/api/v1/auth/oauth2/*`.
   */
  oauth = {
    applications: {
      /**
       * Register a new OAuth client application.
       * POST /api/v1/auth/oauth2/create-client (authenticated)
       *
       * Returns the freshly-issued `client_id` and `client_secret`.
       * The secret is only returned at creation time — store it securely.
       *
       * ## Why `name`, `scopes` and `metadata` are NOT declared here (#15447)
       *
       * They used to be, and the route silently dropped all three. Its body
       * schema is `@better-auth/oauth-provider@1.7.2`'s, a zod object with no
       * `catchall` — so zod's default `strip` — and none of the three is among
       * its 21 members. A caller who set one got **HTTP 201 and a client that
       * quietly did not have it**: no error, no receipt, nothing to notice.
       * Driven end to end (real `betterAuth` + real `oauthProvider` over the
       * real ObjectQL engine on a real socket, through this very client): each
       * member came back absent from the response, absent from
       * `applications.get`, absent from `applications.list`, and `null` in the
       * `sys_oauth_application` row.
       *
       * A second, independent barrier stands behind the strip, so widening the
       * SDK alone could never have made them arrive: the handler funnels the
       * rest of the parsed body into the opaque-metadata envelope, and all
       * three names are in `OPAQUE_METADATA_RESERVED_FIELDS`.
       *
       * ## ⚠️ They were the vendor's RECORD vocabulary, not typos
       *
       * The two near-misses look like misspellings of `client_name` and
       * `scope` and are not — they are the names of the DB columns those two
       * wire members write. Measured: `client_name: 'CTRL-…'` lands in the
       * column literally named **`name`**, and `scope: 'openid profile email'`
       * lands in the column literally named **`scopes`**, as a JSON array. So
       * this type used to offer the record spelling and the wire spelling side
       * by side, and only the wire one worked. The right prescription is the
       * wire member, and for `scopes` it is not a rename: `scope` is a single
       * space-delimited `string`, and posting an array is refused —
       * `400 [body.scope] Invalid input: expected string, received array`.
       *
       * `metadata` has no reachable door at all: only the SERVER_ONLY
       * `PATCH /admin/oauth2/update-client` honours it, and `better-call`'s
       * router skips SERVER_ONLY endpoints, so over HTTP it answers 404 with a
       * zero-byte body.
       *
       * ## ⚠️ A plain `name` IS honoured somewhere — not here (#17210)
       *
       * There is exactly one door that reads a body member spelled `name`, and
       * this method does not build it:
       * `POST /api/v1/auth/sys-oauth-application/register`, the ObjectStack
       * mount behind the Console's *Setup → OAuth Applications* create form.
       * The same #15447 round drove both doors on one real socket: that mount
       * answered **200** to a body spelled `name`, mapped it onto
       * `client_name`, and the `sys_oauth_application` row's `name` column was
       * set; this method's route, `/oauth2/create-client`, answered **201**
       * with the value **stripped** — absent from the response, absent from
       * `applications.get`, absent from `applications.list`, and `null` in
       * that same column.
       *
       * ⛔ That mount is **not** an SDK door, and it is not withheld by
       * oversight: it is `disposition: 'server-only'` in the auth route ledger
       * (`packages/plugins/plugin-auth/src/auth-route-ledger.ts`), a
       * session-required self-service wrapper written to serve the Console's
       * form — and #17210 ruled that it **stays** `server-only`, so no SDK
       * method builds its URL. To name a client from here, post `client_name`.
       *
       * The wrapper's other Console-shaped convenience is the same asymmetry's
       * second half: it splits that form's newline-separated redirect-URL
       * **textarea** into the array the vendor schema requires. ⛔ This route
       * performs no such split — `redirect_uris` must arrive **pre-split**,
       * one entry per URL, which is what an SDK caller holds anyway.
       *
       * ## ⚠️ `redirect_uris` is OPTIONAL here, and that is measured parity (#17215)
       *
       * It used to be the one required member on this type. It was never a
       * deliberate guard — it is residue from the method's first commit, which
       * declared `client_name` required too; the same-day follow-up relaxed
       * `client_name` and left this one behind, and no comment, test, ADR or
       * review thread ever asserted a reason for it.
       *
       * Re-introspected at runtime against `@better-auth/oauth-provider@1.7.3`
       * — instantiate `oauthProvider()`, walk `endpoints`, read `options.body`
       * — the member is `optional`, and a body omitting it entirely parses
       * `ok`. All 21 members of that schema are optional.
       *
       * ⚠️ Optional does NOT mean `[]` will do. The vendor refuses an empty
       * array, so when the member is present it must be non-empty: omitting it
       * and passing `[]` are different requests, and only the first is legal.
       * ⚠️ Nor does it mean a client registered without redirect URIs is
       * usable — it cannot complete an `authorization_code` flow. This type
       * states what the route accepts, never that every accepted call yields a
       * client fit for every grant.
       *
       * Pinned by `oauth-applications-register-request-members.test.ts`.
       */
      register: async (req: {
        client_name?: string;
        redirect_uris?: string[];
        token_endpoint_auth_method?: 'none' | 'client_secret_basic' | 'client_secret_post';
        grant_types?: string[];
        response_types?: string[];
        client_uri?: string;
        logo_uri?: string;
        scope?: string;
        contacts?: string[];
        tos_uri?: string;
        policy_uri?: string;
      }): Promise<OAuthApplicationRegistration> => {
        const route = this.getRoute('auth');
        // The new oauth-provider package exposes `/oauth2/create-client`
        // (authenticated dynamic registration). The legacy `/oauth2/register`
        // endpoint is now disabled by default for security and only
        // available when the server explicitly opts in via the
        // `allowUnauthenticatedClientRegistration` option.
        const res = await this.fetch(`${this.baseUrl}${route}/oauth2/create-client`, {
          method: 'POST',
          body: JSON.stringify(req),
        });
        return res.json();
      },

      /**
       * Get a single OAuth application by its `client_id`.
       * GET /api/v1/auth/oauth2/get-client?client_id=...
       */
      get: async (clientId: string): Promise<OAuthApplication> => {
        const route = this.getRoute('auth');
        const res = await this.fetch(
          `${this.baseUrl}${route}/oauth2/get-client?client_id=${encodeURIComponent(clientId)}`,
        );
        return res.json();
      },

      /**
       * Get a single OAuth application's public fields (no auth required
       * once the user has signed in). Used by the consent screen.
       * GET /api/v1/auth/oauth2/public-client?client_id=...
       */
      getPublic: async (clientId: string): Promise<OAuthApplicationPublic> => {
        const route = this.getRoute('auth');
        const res = await this.fetch(
          `${this.baseUrl}${route}/oauth2/public-client?client_id=${encodeURIComponent(clientId)}`,
        );
        return res.json();
      },

      /**
       * List OAuth applications visible to the current user.
       *
       * Uses `@better-auth/oauth-provider`'s `/oauth2/get-clients` endpoint
       * which returns clients owned by the current user (and their
       * organization, if applicable).
       */
      list: async () => {
        const route = this.getRoute('auth');
        const res = await this.fetch(`${this.baseUrl}${route}/oauth2/get-clients`);
        const data = await res.json();
        const items = Array.isArray(data) ? data : data?.clients ?? data?.data ?? [];
        return { applications: items as Array<Record<string, any>> };
      },

      /**
       * Delete an OAuth application by its `client_id`.
       * POST /api/v1/auth/oauth2/delete-client
       *
       * Tokens and consents referencing the client cascade-delete via the
       * better-auth schema's `onDelete: cascade` foreign keys.
       *
       * ## Why this method does not call `res.json()` (#15451)
       *
       * Measured against a real server — real `betterAuth` + real
       * `oauthProvider` over the real ObjectQL adapter, driven through this
       * very client with only the socket stood in for:
       *
       *     POST /oauth2/delete-client -> 200 · 0 bytes
       *                                   content-type: application/json
       *                                   content-length: (absent)
       *
       * The handler returns nothing and the vendor declares the endpoint
       * `void` (`StrictEndpoint<'/oauth2/delete-client', …, void>`). A
       * `res.json()` on that body therefore rejected with `SyntaxError:
       * Unexpected end of JSON input` on EVERY successful delete, while the
       * row was already gone server-side — so the method had no success path
       * a caller could observe, and the obvious recovery (retry) failed
       * DIFFERENTLY, with the route's 404 `not_found`.
       *
       * ⛔ Emptiness is detected by READING the body, not from the status and
       * not from `content-length`. Both were measured and both are unusable
       * here: the status is `200`, not the `204` the `{ deleted: true }`
       * shortcut elsewhere in this file keys off, and the response carries NO
       * `content-length` header at all. Only the body itself answers.
       *
       * ⛔ The parse below is NOT decoration and must not be deleted as dead
       * code on the grounds that nothing reads its value. It is what keeps
       * this method LOUD on a malformed non-empty body: a body that is
       * present but unparseable still rejects exactly as it did before, so
       * the ONLY behaviour this method changed is the zero-byte case — the
       * defect itself. Pinned by `oauth-applications-delete.test.ts`.
       *
       * ## Why `void`, and not `{ deleted: boolean }`
       *
       * "Deleted" and "was already gone" are distinguished by the route, but
       * on the ERROR channel, not in the success value: a client that is not
       * there answers 404 `{ error: 'not_found' }`, which `this.fetch` has
       * already turned into a throw before this line runs. The 200 answer
       * carries zero bytes and therefore zero information, so a synthesised
       * `{ deleted: true }` would be a value the wire cannot support and
       * strictly less informative than the 404 the caller already gets.
       */
      delete: async (clientId: string): Promise<void> => {
        const route = this.getRoute('auth');
        const res = await this.fetch(`${this.baseUrl}${route}/oauth2/delete-client`, {
          method: 'POST',
          body: JSON.stringify({ client_id: clientId }),
        });
        const body = await res.text();
        if (body === '') return;
        // Present but unread: validated so a malformed body still speaks, and
        // discarded because the declared contract is `void`. The day this
        // route starts answering a payload, widening the return type is a
        // deliberate, reviewable edit here — never a silent change of shape.
        JSON.parse(body);
      },
    },

    /**
     * Submit the user's decision to a pending consent request.
     * POST /api/v1/auth/oauth2/consent
     *
     * Called by the consent screen after the user accepts or denies. The
     * `oauth_query` is the raw query string of the consent page URL — it
     * carries the signed authorization request that the consent endpoint
     * verifies before issuing the authorization code.
     */
    consent: async (req: { accept: boolean; scope?: string; oauth_query?: string }): Promise<OAuthConsentResult> => {
      const route = this.getRoute('auth');
      const res = await this.fetch(`${this.baseUrl}${route}/oauth2/consent`, {
        method: 'POST',
        body: JSON.stringify(req),
      });
      return res.json();
    },

    /**
     * The AI assistants (OAuth clients) a person has authorized, and when each
     * was last used. ObjectStack routes under the auth route, answered in the
     * `{ success, data }` envelope this unwraps.
     */
    authorizedClients: {
      /**
       * The signed-in person's own authorized assistants.
       * GET /api/v1/auth/authorized-clients
       *
       * Keyed by the session and nothing else: the route takes no parameter,
       * and refuses one (`400`) rather than ignoring it, so this method sends
       * none. Withdraw a grant with `withdraw()` and the row's `id`.
       */
      list: async (): Promise<AuthorizedClientsList> => {
        const route = this.getRoute('auth');
        const res = await this.fetch(`${this.baseUrl}${route}/authorized-clients`);
        return this.unwrapResponse<AuthorizedClientsList>(res);
      },

      /**
       * Another person's authorized assistants, in every organization they
       * granted in (each row names its `organizationId`).
       * GET /api/v1/auth/admin/authorized-clients?userId=...
       *
       * Platform administrators only, gated as the admin session doors are:
       * anyone else is refused `403` whoever `userId` names. A `userId` that
       * names no user answers `404`. Read only.
       */
      listForUser: async (userId: string): Promise<AuthorizedClientsList> => {
        const route = this.getRoute('auth');
        const res = await this.fetch(
          `${this.baseUrl}${route}/admin/authorized-clients?userId=${encodeURIComponent(userId)}`,
        );
        return this.unwrapResponse<AuthorizedClientsList>(res);
      },

      /**
       * Withdraw one of the signed-in person's own authorized assistants, by
       * the `id` `list()` answers on its row.
       * POST /api/v1/auth/authorized-clients/withdraw
       *
       * The grant is revoked: the assistant's token is refused on its next
       * call, and it must be authorized again to reconnect. Only the person's
       * own grant is withdrawn: an id that names another person's grant
       * answers `404` exactly as one that names none, and changes nothing.
       */
      withdraw: async (id: string): Promise<AuthorizedClientWithdrawal> => {
        const route = this.getRoute('auth');
        const res = await this.fetch(`${this.baseUrl}${route}/authorized-clients/withdraw`, {
          method: 'POST',
          body: JSON.stringify({ id }),
        });
        return this.unwrapResponse<AuthorizedClientWithdrawal>(res);
      },

      /**
       * Withdraw one of another person's authorized assistants, by the `id`
       * `listForUser()` answers on its row.
       * POST /api/v1/auth/admin/authorized-clients/withdraw
       *
       * Platform administrators only, behind the same gate as
       * `listForUser()`: anyone else is refused `403` whoever the request
       * names. A `userId` that names no user, or an `id` that is not that
       * person's grant, answers `404`.
       */
      withdrawForUser: async (userId: string, id: string): Promise<AuthorizedClientWithdrawal> => {
        const route = this.getRoute('auth');
        const res = await this.fetch(`${this.baseUrl}${route}/admin/authorized-clients/withdraw`, {
          method: 'POST',
          body: JSON.stringify({ userId, id }),
        });
        return this.unwrapResponse<AuthorizedClientWithdrawal>(res);
      },
    },
  };

  /**
   * Update the active project id used for subsequent requests.
   * Pass `undefined` to clear (falls back to the session default).
   */
  setProjectId(environmentId: string | undefined): void {
    this.environmentId = environmentId;
    this.logger.debug('Active project changed', { environmentId });
  }

  /**
   * Current active project id (if set).
   */
  getProjectId(): string | undefined {
    return this.environmentId;
  }

  /**
   * Update the active UI locale used for subsequent requests. Apps should
   * call this from their language switcher so server-translated metadata
   * (object/field labels, view headers, action text) follows the in-app
   * language without a page refresh. Pass `undefined` to clear and fall
   * back to the browser's `Accept-Language` (issue #1319).
   */
  setLocale(locale: string | undefined): void {
    this.locale = locale;
    this.logger.debug('Active locale changed', { locale });
  }

  /**
   * Current active UI locale (if set).
   */
  getLocale(): string | undefined {
    return this.locale;
  }

  /**
   * Authentication Services
   */
  auth = {
    /**
     * Get authentication configuration
     * Returns available auth providers and features
     */
    getConfig: async () => {
      const route = this.getRoute('auth');
      const res = await this.fetch(`${this.baseUrl}${route}/config`);
      return this.unwrapResponse(res);
    },

    /**
     * Login with email and password
     * Uses better-auth endpoint: POST /sign-in/email
     *
     * The route answers bare (`{ redirect, token, user }`), so the answer is
     * lifted into the declared `SessionResponse` envelope by
     * {@link normalizeSessionResponse} — one lift shared with `auth.me` /
     * `auth.refreshToken`, so the family cannot deliver two envelopes again
     * (#17234). The credential the route hands back stays at `data.token`
     * byte-identical and is what arms `this.token` below.
     *
     * ⚠️ `data.session` is the one member of the declared type this route
     * cannot deliver: `/sign-in/email` serves no session object, and no session
     * id or expiry reaches the client on this call at all. Read the session
     * from a following `auth.me()` (`GET /get-session`); nothing is fabricated
     * here. #17234 stays open for that shape decision.
     */
    login: async (request: LoginRequest): Promise<SessionResponse> => {
        const route = this.getRoute('auth');
        const res = await this.fetch(`${this.baseUrl}${route}/sign-in/email`, {
            method: 'POST',
            headers: { Origin: this.baseUrl },
            body: JSON.stringify(request)
        });
        const raw = await res.json().catch(() => ({}));
        if (!res.ok) {
            // better-auth signals errors via non-2xx status with `{ code, message }`.
            // Throw so callers can `try/catch` (e.g. detect EMAIL_NOT_VERIFIED and
            // redirect to the resend-verification page) instead of silently
            // receiving a normalized-looking response with no token.
            const message = raw?.message || raw?.error?.message || `Login failed (HTTP ${res.status})`;
            const err = new Error(message) as Error & { code?: string; status?: number };
            if (raw?.code) err.code = raw.code;
            err.status = res.status;
            throw err;
        }
        // Normalize: better-auth returns `{ redirect, token, user }` at top
        // level, but the declared `SessionResponse` wraps the payload in `data`
        // AND requires `success` — which the inline lift this replaced never
        // wrote, so neither method delivered the type it advertises (#17234).
        // One lift for both route families, so the two cannot drift again.
        const normalized = normalizeSessionResponse(raw);
        // Auto-set token if present in response
        if (normalized.data?.token) {
            this.token = normalized.data.token;
        }
        return normalized;
    },
    
    /**
     * Logout current user
     * Uses better-auth endpoint: POST /sign-out
     */
    logout: async () => {
        const route = this.getRoute('auth');
        await this.fetch(`${this.baseUrl}${route}/sign-out`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: this.baseUrl },
            body: '{}',
        });
        this.token = undefined;
    },

    /**
     * Get current user session
     * Uses better-auth endpoint: GET /get-session
     *
     * The route answers bare (`{ user, session }`), so the answer is lifted
     * into the declared `SessionResponse` envelope by
     * {@link normalizeSessionResponse} — since #17234 the same lift `login`
     * and `register` run. Read the payload off `data.user` / `data.session`; the raw
     * `.user` / `.session` keys are kept alongside for callers written against
     * the wire while the declared shape was unreachable.
     *
     * ⚠️ Anonymous REJECTS — it does not resolve. There is no `SessionResponse`
     * value that means "nobody is signed in", so since #17881 (`374d9d3afa`)
     * the route answers an anonymous caller the declared ADR-0112 envelope at
     * `401` instead of the literal `null` at 200, and the shared `fetch`
     * wrapper turns that into a thrown error carrying `code: 'UNAUTHENTICATED'`
     * and `httpStatus: 401`. Every value this method RESOLVES with is inside
     * its declared type; a logged-out caller is a `catch`, not a `null` check
     * (#17238).
     */
    me: async (): Promise<SessionResponse> => {
        const route = this.getRoute('auth');
        const res = await this.fetch(`${this.baseUrl}${route}/get-session`, {
            headers: { Origin: this.baseUrl },
        });
        return normalizeSessionResponse(await res.json());
    },

    /**
     * [#28709] The caller's effective permissions: `GET /auth/me/permissions`,
     * the body the console reads once per session for its whole permission
     * layer, declared strictly by `MePermissionsResponseSchema`
     * (`@objectstack/spec/api`). Served by plugin-hono-server, not better-auth.
     *
     * Discriminate on `authenticated`: an anonymous caller RESOLVES
     * `{ authenticated: false }` (the route answers it at 200, so a client can
     * tell "signed out" from a fault), unlike {@link me}, which rejects. The
     * authenticated answer carries `hasAnyQueue` and `objectsUsingQueues`
     * among the rest;
     * `systemPermissions` / `tabPermissions` are absent only on a server
     * without SecurityPlugin, where absent means unknown and an empty array
     * means none.
     */
    mePermissions: async (): Promise<MePermissionsResponse> => {
        const route = this.getRoute('auth');
        const res = await this.fetch(`${this.baseUrl}${route}/me/permissions`);
        return (await res.json()) as MePermissionsResponse;
    },

    /**
     * Register a new user account
     * Uses better-auth endpoint: POST /sign-up/email
     *
     * The route answers bare (`{ token, user }`) and is lifted into the
     * declared `SessionResponse` envelope by the same
     * {@link normalizeSessionResponse} `login` runs (#17234); the credential
     * stays at `data.token` and arms `this.token`.
     *
     * ⚠️ `data.session` is undelivered here for the same measured reason as on
     * `login`: `/sign-up/email` serves no session object. See that method.
     *
     * Under the `invite_only` audience posture a sign-up is admitted only by
     * the invitation it presents: pass its id (the last segment of the accept
     * link) as `request.invitationId`.
     */
    register: async (request: RegisterRequest): Promise<SessionResponse> => {
      const route = this.getRoute('auth');
      const res = await this.fetch(`${this.baseUrl}${route}/sign-up/email`, {
        method: 'POST',
        headers: { Origin: this.baseUrl },
        body: JSON.stringify(request)
      });
      // Same lift as `login`, for the same reason (#17234): `/sign-up/email`
      // answers the bare `{ token, user }` and the declared `SessionResponse`
      // requires `success` as well as `data`.
      const normalized = normalizeSessionResponse(await res.json());
      if (normalized.data?.token) {
        this.token = normalized.data.token;
      }
      return normalized;
    },

    /**
     * Initiate OAuth sign-in via a social or OIDC provider.
     *
     * - Social providers (Google, GitHub, etc.): calls POST /sign-in/social with `{ provider }`.
     * - OIDC/enterprise providers: calls POST /sign-in/oauth2 with `{ providerId }`.
     *
     * After the provider callback better-auth sets the session cookie and redirects to `callbackURL`.
     *
     * The default `callbackURL` is the CURRENT page (`window.location.href`),
     * not a hard-coded `/login`: the SDK cannot know the app's mount path (the
     * Console lives under `/_console`, others differ), so returning the user to
     * where they started is the only base-path-correct default. This mirrors
     * `linkSocial`. Pass an explicit `callbackURL` to land somewhere else.
     */
    signInWithProvider: async (
      provider: string,
      opts?: { callbackURL?: string; errorCallbackURL?: string; type?: 'social' | 'oidc' },
    ): Promise<void> => {
      if (typeof window === 'undefined') {
        throw new Error('signInWithProvider requires a browser environment');
      }
      const route = this.getRoute('auth');
      const callbackURL = opts?.callbackURL ?? window.location.href;
      const isOidc = opts?.type === 'oidc';
      const endpoint = isOidc ? '/sign-in/oauth2' : '/sign-in/social';
      const body: Record<string, string> = isOidc
        ? { providerId: provider, callbackURL }
        : { provider, callbackURL };
      if (opts?.errorCallbackURL) body.errorCallbackURL = opts.errorCallbackURL;
      const res = await this.fetch(`${this.baseUrl}${route}${endpoint}`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      const data = await res.json();
      const redirectUrl = data?.url ?? data?.data?.url;
      if (redirectUrl) {
        window.location.assign(redirectUrl);
      } else {
        throw new Error(`signInWithProvider: no redirect URL returned for provider "${provider}"`);
      }
    },

    /**
     * Refresh an authentication token
     * Note: better-auth handles token refresh automatically via /get-session
     * @param _refreshToken - Not used (better-auth handles refresh automatically)
     *
     * ## Where the credential really is (#16760)
     *
     * This used to assign from `data.data?.token` — a read that could never
     * resolve, on a route that has no top-level `token` at all. Measured
     * signed-in against a real `AuthManager` (better-auth 1.7.2) over a real
     * driver, the body's top level is exactly `user` and `session`, and the
     * only credential in it is `session.token`:
     *
     * ```
     * -> 200 {"user":{…},"session":{…,"token":"<unsigned>","expiresAt":"…"}}
     * ```
     *
     * So the old read was not a consequence of the envelope being misdeclared
     * — enveloping the body does not put a token at `data.token` either. It
     * named a field this route does not produce, and the method returned
     * successfully having captured nothing, which is the worst way for a
     * credential call to fail.
     *
     * ⚠️ `session.token` is the UNSIGNED spelling, while `bearer()` hands
     * clients the signed `token.signature` form. Both authenticate — the
     * server strips the signature on the bearer branch before it looks the
     * session up (`resolveActor`) — so storing this one keeps the caller
     * signed in.
     */
    refreshToken: async (_refreshToken: string): Promise<SessionResponse> => {
      const route = this.getRoute('auth');
      // better-auth doesn't have a separate refresh endpoint
      // Session refresh is handled automatically when calling /get-session
      const res = await this.fetch(`${this.baseUrl}${route}/get-session`, {
        method: 'GET'
      });
      const data = normalizeSessionResponse(await res.json());
      const token = data?.data?.session?.token;
      if (token) {
        this.token = token;
      }
      return data;
    },

    /**
     * Probe the framework-only `/auth/bootstrap-status` endpoint to determine
     * whether the very first owner has been provisioned. The Account portal's
     * `/setup` route uses this to decide whether to render the bootstrap form
     * or bounce the user straight to `/login`.
     */
    bootstrapStatus: async (): Promise<{ hasOwner: boolean }> => {
      const route = this.getRoute('auth');
      const res = await this.fetch(`${this.baseUrl}${route}/bootstrap-status`);
      const data = await res.json();
      // Endpoint may or may not be wrapped in `{ data }`.
      const payload = (data?.data ?? data) as { hasOwner?: boolean };
      return { hasOwner: !!payload?.hasOwner };
    },

    /**
     * Update the current user's profile.
     *
     * better-auth: POST /update-user — accepts `{ name?, image?, ... }`
     * (any custom user fields configured on the server).
     *
     * Answers `{ status: true }` and NOT the updated user — the handler puts
     * the new fields into the session cookie and echoes only the receipt
     * (measured; the vendor's OpenAPI stub, which promises `{ user }`, is
     * wrong). Re-read `me()` for the new values.
     */
    updateUser: async (data: { name?: string; image?: string | null; [key: string]: unknown }): Promise<AuthStatusReceipt> => {
      const route = this.getRoute('auth');
      const res = await this.fetch(`${this.baseUrl}${route}/update-user`, {
        method: 'POST',
        body: JSON.stringify(data),
      });
      return res.json();
    },

    /**
     * Change the current user's password (email/password accounts only).
     *
     * better-auth: POST /change-password.
     * Set `revokeOtherSessions: true` to invalidate every other session
     * after the change — the server then ROTATES the caller's session too and
     * answers the new token in `token`, and this SDK ADOPTS it (#16534), so a
     * bearer-mode caller stays signed in across the change. Without
     * `revokeOtherSessions` nothing rotates, the field is `null`, and the
     * stored credential is left exactly as it was.
     */
    changePassword: async (req: {
      currentPassword: string;
      newPassword: string;
      revokeOtherSessions?: boolean;
    }): Promise<AuthPasswordChangeResult> => {
      const route = this.getRoute('auth');
      const res = await this.fetch(`${this.baseUrl}${route}/change-password`, {
        method: 'POST',
        body: JSON.stringify(req),
      });
      const result = (await res.json()) as AuthPasswordChangeResult;
      this.adoptRotatedSessionToken(result?.token);
      return result;
    },

    /**
     * Set a **first** local password for a signed-in user who has none yet —
     * the SSO/social-onboarded account that has no `credential` row.
     *
     * This is NOT `changePassword`'s sibling-by-convenience: better-auth
     * registers `setPassword` with no HTTP path of its own (server-only
     * `auth.api.setPassword`), and ObjectStack's AuthPlugin mounts the wrapper
     * this method targets. The route requires a valid session and REFUSES
     * (409 `PASSWORD_ALREADY_SET`) when a credential already exists — in that
     * case use `changePassword`, which verifies the current password.
     *
     * ObjectStack mount: POST /set-initial-password — `{ newPassword }`.
     */
    setInitialPassword: async (req: { newPassword: string }): Promise<AuthSetInitialPasswordResult> => {
      const route = this.getRoute('auth');
      const res = await this.fetch(`${this.baseUrl}${route}/set-initial-password`, {
        method: 'POST',
        body: JSON.stringify(req),
      });
      return res.json();
    },

    /**
     * Begin a change-email flow. better-auth sends a verification mail to
     * the new address; the change only takes effect after the user clicks
     * the link.
     *
     * better-auth: POST /change-email — `{ newEmail, callbackURL? }`.
     */
    changeEmail: async (req: { newEmail: string; callbackURL?: string }): Promise<AuthStatusReceipt> => {
      const route = this.getRoute('auth');
      const res = await this.fetch(`${this.baseUrl}${route}/change-email`, {
        method: 'POST',
        body: JSON.stringify(req),
      });
      return res.json();
    },

    /**
     * Re-send the email-verification link to the current user (or any
     * address when called as an admin). better-auth: POST /send-verification-email.
     */
    sendVerificationEmail: async (req: { email: string; callbackURL?: string }): Promise<AuthStatusReceipt> => {
      const route = this.getRoute('auth');
      const res = await this.fetch(`${this.baseUrl}${route}/send-verification-email`, {
        method: 'POST',
        body: JSON.stringify(req),
      });
      return res.json();
    },

    /**
     * Verify an email-verification token (the link target).
     *
     * better-auth: GET /verify-email?token=…&callbackURL=…
     *
     * The declared result is what the route answers WITHOUT `callbackURL`.
     * With one, the route answers a 302 to that URL with an empty body
     * (measured); `fetch` follows it and `res.json()` then parses whatever
     * the callback target serves. Omit `callbackURL` to receive the receipt.
     */
    verifyEmail: async (params: { token: string; callbackURL?: string }): Promise<AuthEmailVerificationResult> => {
      const route = this.getRoute('auth');
      const url = new URL(`${this.baseUrl}${route}/verify-email`);
      url.searchParams.set('token', params.token);
      if (params.callbackURL) url.searchParams.set('callbackURL', params.callbackURL);
      const res = await this.fetch(url.toString());
      return res.json();
    },

    /**
     * Permanently delete the current user. better-auth supports two flows:
     *
     *   1. With a fresh-session password challenge: POST `{ password }`.
     *   2. With an emailed deletion-confirmation token: POST `{ token }`,
     *      typically following an out-of-band confirmation step.
     *
     * Server policy decides which is required; pass whichever you have.
     *
     * ⚠️ NOT BOUND, and deliberately so — the one member of the `auth.*`
     * family commit b1b978c8d left at `Promise<any>`, with its
     * `exported-any-returns.json` entry still open.
     *
     * The maintainer's ruling of 2026-08-12 on #7735 keeps better-auth's
     * `user.deleteUser` deliberately unconfigured (self-service deletion in a
     * B2B tenancy needs a design first), and `auth-route-ledger.ts` books the
     * route `disabled`. Measured against a real server: the vendor's handler
     * refuses with **HTTP 404 and a ZERO-BYTE body** (once the
     * last-local-credential guard is satisfied; before it, 409
     * `LAST_LOCAL_CREDENTIAL`), so `this.fetch` throws before the
     * `res.json()` below ever runs — this method has no success path a
     * caller can observe. No declared return type can be honest for a value
     * the runtime never delivers; the vendor's success shape
     * (`{ success: true, message }`) becomes bindable the day the route is
     * switched on, and binding it before then would declare a capability the
     * runtime does not have.
     */
    deleteUser: async (req: { password?: string; token?: string; callbackURL?: string }) => {
      const route = this.getRoute('auth');
      const res = await this.fetch(`${this.baseUrl}${route}/delete-user`, {
        method: 'POST',
        body: JSON.stringify(req),
      });
      // Local cleanup mirrors logout(): drop cached bearer token so the next
      // call doesn't try to use a credential for a now-deleted user.
      this.token = undefined;
      return res.json();
    },

    /**
     * Active-session management. Wraps better-auth's session endpoints so
     * the Account portal's `/account/sessions` page can list every device
     * the user is signed in from and revoke them individually or in bulk.
     */
    sessions: {
      /** better-auth: GET /list-sessions — returns the current user's sessions. */
      list: async () => {
        const route = this.getRoute('auth');
        const res = await this.fetch(`${this.baseUrl}${route}/list-sessions`);
        const data = await res.json();
        const sessions = Array.isArray(data) ? data : (data?.data ?? data?.sessions ?? []);
        return { sessions: sessions as Array<{
          id: string;
          token: string;
          userId: string;
          userAgent?: string;
          ipAddress?: string;
          createdAt: string;
          expiresAt: string;
        }> };
      },

      /** better-auth: POST /revoke-session — revoke a single session by token. */
      revoke: async (token: string): Promise<AuthStatusReceipt> => {
        const route = this.getRoute('auth');
        const res = await this.fetch(`${this.baseUrl}${route}/revoke-session`, {
          method: 'POST',
          body: JSON.stringify({ token }),
        });
        return res.json();
      },

      /** better-auth: POST /revoke-other-sessions — keep current, kill the rest. */
      revokeOthers: async (): Promise<AuthStatusReceipt> => {
        const route = this.getRoute('auth');
        const res = await this.fetch(`${this.baseUrl}${route}/revoke-other-sessions`, {
          method: 'POST',
          body: '{}',
        });
        return res.json();
      },

      /** better-auth: POST /revoke-sessions — kill every session for this user. */
      revokeAll: async (): Promise<AuthStatusReceipt> => {
        const route = this.getRoute('auth');
        const res = await this.fetch(`${this.baseUrl}${route}/revoke-sessions`, {
          method: 'POST',
          body: '{}',
        });
        // Local cleanup — current session is gone too.
        this.token = undefined;
        return res.json();
      },
    },

    /**
     * Two-factor authentication (TOTP + backup codes). Requires the
     * `twoFactor` plugin to be enabled on the server (see
     * `plugin-auth` config). Endpoints live under `/two-factor/*`.
     */
    twoFactor: {
      /**
       * Start enrolment. Server returns a TOTP URI (`otpauth://...`) which
       * the UI renders as a QR code; the user then calls `verifyTotp` to
       * confirm and finish enabling.
       */
      enable: async (req: { password: string }): Promise<{ totpURI?: string; backupCodes?: string[] }> => {
        const route = this.getRoute('auth');
        const res = await this.fetch(`${this.baseUrl}${route}/two-factor/enable`, {
          method: 'POST',
          body: JSON.stringify(req),
        });
        const data = await res.json();
        return (data?.data ?? data) as { totpURI?: string; backupCodes?: string[] };
      },

      /**
       * Confirm a TOTP code — used to finalise enrolment after `enable()`
       * or to step up an existing 2FA-enabled session. `trustDevice` (when
       * supported by the server config) suppresses the 2FA challenge on
       * this browser for the configured trust period.
       *
       * On the enrolment lane the server rotates the session and answers the
       * LIVE token in `token`; this SDK ADOPTS it (#16534), so a bearer-mode
       * caller stays signed in through enrolment instead of meeting a 401 on
       * its next call. On the sign-in-challenge lane the same field carries
       * the session the challenge just completed, and adopting it is how the
       * SDK finishes signing in.
       */
      verifyTotp: async (req: { code: string; trustDevice?: boolean }): Promise<AuthTwoFactorVerificationResult> => {
        const route = this.getRoute('auth');
        const res = await this.fetch(`${this.baseUrl}${route}/two-factor/verify-totp`, {
          method: 'POST',
          body: JSON.stringify(req),
        });
        const result = (await res.json()) as AuthTwoFactorVerificationResult;
        this.adoptRotatedSessionToken(result?.token);
        return result;
      },

      /**
       * Disable 2FA for the current user. Requires the password again.
       *
       * ⚠️ The server ROTATES the caller's session on success and echoes only
       * the receipt — the new token rides the `Set-Cookie` and the bearer
       * plugin's `set-auth-token` header. This SDK READS that header (#16534)
       * and adopts the rotated session, which is the only route in the family
       * where the credential is not in the body at all. A cookie-only
       * deployment sends no such header; there is then nothing to adopt and
       * the stored credential is left as it was.
       */
      disable: async (req: { password: string }): Promise<AuthStatusReceipt> => {
        const route = this.getRoute('auth');
        const res = await this.fetch(`${this.baseUrl}${route}/two-factor/disable`, {
          method: 'POST',
          body: JSON.stringify(req),
        });
        this.adoptRotatedSessionToken(res.headers.get(SET_AUTH_TOKEN_HEADER));
        return res.json();
      },

      /**
       * Issue a fresh set of backup codes (invalidating any previous set).
       * Display them once — the server only stores hashes.
       */
      generateBackupCodes: async (req: { password: string }): Promise<{ backupCodes: string[] }> => {
        const route = this.getRoute('auth');
        const res = await this.fetch(`${this.baseUrl}${route}/two-factor/generate-backup-codes`, {
          method: 'POST',
          body: JSON.stringify(req),
        });
        const data = await res.json();
        return (data?.data ?? data) as { backupCodes: string[] };
      },

      /**
       * Verify a 2FA backup code in lieu of a TOTP. Useful as a recovery
       * affordance when the user has lost their authenticator app.
       */
      verifyBackupCode: async (req: { code: string }): Promise<AuthTwoFactorVerificationResult> => {
        const route = this.getRoute('auth');
        const res = await this.fetch(`${this.baseUrl}${route}/two-factor/verify-backup-code`, {
          method: 'POST',
          body: JSON.stringify(req),
        });
        return res.json();
      },
    },

    /**
     * Linked credentials — i.e. the rows in better-auth's `account` table
     * (one per provider × user). Lets the user see and unlink their social
     * / OIDC connections from the Account portal.
     */
    accounts: {
      /** better-auth: GET /list-accounts */
      list: async () => {
        const route = this.getRoute('auth');
        const res = await this.fetch(`${this.baseUrl}${route}/list-accounts`);
        const data = await res.json();
        const accounts = Array.isArray(data) ? data : (data?.data ?? data?.accounts ?? []);
        return { accounts: accounts as Array<{
          id: string;
          providerId: string;
          /**
           * The user's id at the provider. With `providerId` it is the WHOLE
           * account identity: better-auth 1.7.3 rolled the issuer-scoped key
           * back, so the `issuer` this route used to return is gone (#17440).
           *
           * `1.7.0-rc.2` briefly published this field as `providerAccountId`;
           * stable 1.7 answers with `accountId` again (#3002), which is what
           * this route returns today.
           */
          accountId: string;
          createdAt?: string;
          updatedAt?: string;
        }> };
      },

      /**
       * Unlink a provider connection.
       * better-auth: POST /unlink-account — `{ accountId }`, where `accountId`
       * is the account ROW id (the `id` from `accounts.list()`), NOT the user's
       * id at the provider. 1.7 narrowed the body from the old
       * `{ providerId, accountId? }` pair; the row id implies the provider.
       */
      unlink: async (req: { accountId: string }): Promise<AuthStatusReceipt> => {
        const route = this.getRoute('auth');
        const res = await this.fetch(`${this.baseUrl}${route}/unlink-account`, {
          method: 'POST',
          body: JSON.stringify(req),
        });
        return res.json();
      },

      /**
       * Link an additional social provider to the current user.
       * better-auth: POST /link-social — `{ provider, callbackURL }`. The
       * server returns a redirect URL; the caller should `window.location`
       * to it (mirroring `signInWithProvider`).
       */
      linkSocial: async (req: { provider: string; callbackURL?: string }): Promise<{ url?: string }> => {
        const route = this.getRoute('auth');
        const callbackURL = req.callbackURL
          ?? (typeof window !== 'undefined' ? window.location.href : undefined);
        const res = await this.fetch(`${this.baseUrl}${route}/link-social`, {
          method: 'POST',
          body: JSON.stringify({ provider: req.provider, callbackURL }),
        });
        const data = await res.json();
        return (data?.data ?? data) as { url?: string };
      },
    },
  };

  /**
   * Storage Services
   */
  storage = {
    upload: async (file: any, scope: UploadScope = 'user'): Promise<FileUploadResponse> => {
        // 1. Get Presigned URL
        // A browser `File` of unknown type carries `type === ''`, and the
        // presigned door refuses an empty `mimeType` (its published contract,
        // `GetPresignedUrlRequestSchema.mimeType` is `min(1)`). An unknown type
        // is therefore sent as `application/octet-stream`; a typed file keeps
        // its own type.
        const presignedReq: GetPresignedUrlRequest = {
            filename: file.name,
            mimeType: file.type || 'application/octet-stream',
            size: file.size,
            scope
        };
        
        const route = this.getRoute('storage');
        const presignedRes = await this.fetch(`${this.baseUrl}${route}/upload/presigned`, {
            method: 'POST',
            body: JSON.stringify(presignedReq)
        });
        const { data: presigned } = await presignedRes.json() as { data: PresignedUrlResponse['data'] };

        // 2. Upload to Cloud directly (Bypass API Middleware to avoid Auth headers if using S3)
        // Use fetchImpl directly
        const uploadRes = await this.fetchImpl(presigned.uploadUrl, {
            method: presigned.method,
            headers: presigned.headers,
            body: file
        });

        if (!uploadRes.ok) {
            throw new Error(`Storage Upload Failed: ${uploadRes.statusText}`);
        }

        // 3. Complete Upload
        const completeReq: CompleteUploadRequest = {
            fileId: presigned.fileId
        };
        const completeRes = await this.fetch(`${this.baseUrl}${route}/upload/complete`, {
            method: 'POST',
            body: JSON.stringify(completeReq)
        });

        // Surface the opaque sys_file id so the caller can store it in a file
        // field (ADR-0104 D3). The server now returns it; fall back to the
        // presigned id for an older server that does not.
        const completeJson = (await completeRes.json()) as FileUploadResponse;
        if (completeJson?.data && completeJson.data.fileId == null) {
            completeJson.data.fileId = presigned.fileId;
        }
        return completeJson;
    },
    
    /**
     * Resolve a committed file to a short-lived signed download URL.
     *
     * Read through `unwrapResponse` rather than off the raw body: the route
     * answers the declared `{ success: true, data: { url } }` envelope as of
     * #3689, and this SDK ships as its own npm package against servers it was
     * not built with. `unwrapResponse` strips the envelope when it is there
     * and hands back the body untouched when it is not, so a client on either
     * side of that server upgrade resolves the same URL. That is the SDK's one
     * standard envelope seam — every other enveloped method already goes
     * through it — not a fallback grown for this route.
     */
    getDownloadUrl: async (fileId: string): Promise<string> => {
        const route = this.getRoute('storage');
        const res = await this.fetch(`${this.baseUrl}${route}/files/${fileId}/url`);
        const { url } = await this.unwrapResponse<{ url: string }>(res);
        return url;
    },

    /**
     * Get the PDF preview of an Office file (Word, Excel, PowerPoint,
     * OpenDocument, RTF or WPS Office).
     * Gated exactly as {@link getDownloadUrl}. The server converts the file in
     * the background and never holds the request, so the answer is one of two:
     *
     *  - `{ status: 'ready', url }` — the PDF copy's short-lived URL, with
     *    `truncation` when it holds only a workbook's first rows;
     *  - `{ status: 'generating', retryAfterSeconds, giveUpAfterSeconds }` —
     *    call again after `retryAfterSeconds`, and stop `giveUpAfterSeconds`
     *    after the first call.
     *
     * A deployment with no preview converter answers `PREVIEW_NOT_CONFIGURED`
     * (404) — the file is then download-only — and other `PREVIEW_*` codes say
     * why a file has no preview.
     */
    getPreviewUrl: async (fileId: string): Promise<FilePreviewUrlResponse['data']> => {
        const route = this.getRoute('storage');
        const res = await this.fetch(`${this.baseUrl}${route}/files/${encodeURIComponent(fileId)}/preview/url`);
        return this.unwrapResponse<FilePreviewUrlResponse['data']>(res);
    },

    /**
     * Get a presigned URL for direct-to-cloud upload
     */
    getPresignedUrl: async (req: GetPresignedUrlRequest): Promise<PresignedUrlResponse> => {
        const route = this.getRoute('storage');
        const res = await this.fetch(`${this.baseUrl}${route}/upload/presigned`, {
            method: 'POST',
            body: JSON.stringify(req)
        });
        return res.json();
    },

    /**
     * Initiate a chunked (multipart) upload session
     */
    initChunkedUpload: async (req: InitiateChunkedUploadRequest): Promise<InitiateChunkedUploadResponse> => {
        const route = this.getRoute('storage');
        const res = await this.fetch(`${this.baseUrl}${route}/upload/chunked`, {
            method: 'POST',
            body: JSON.stringify(req)
        });
        return res.json();
    },

    /**
     * Upload a single chunk/part of a multipart upload
     */
    uploadPart: async (uploadId: string, chunkIndex: number, resumeToken: string, data: Blob | Buffer): Promise<UploadChunkResponse> => {
        const route = this.getRoute('storage');
        const res = await this.fetch(`${this.baseUrl}${route}/upload/chunked/${uploadId}/chunk/${chunkIndex}`, {
            method: 'PUT',
            headers: { 'x-resume-token': resumeToken },
            body: data as any
        });
        return res.json();
    },

    /**
     * Complete a chunked upload by assembling all parts
     */
    completeChunkedUpload: async (req: CompleteChunkedUploadRequest): Promise<CompleteChunkedUploadResponse> => {
        const route = this.getRoute('storage');
        const res = await this.fetch(`${this.baseUrl}${route}/upload/chunked/${req.uploadId}/complete`, {
            method: 'POST',
            body: JSON.stringify(req)
        });
        return res.json();
    },

    /**
     * Resume an interrupted chunked upload.
     * Fetches current progress, then uploads remaining chunks and completes.
     *
     * Throws before uploading anything when the progress poll reports the
     * session as `expired` — an `Error` carrying `code`
     * `'UPLOAD_SESSION_EXPIRED'` and `httpStatus` 410, the same pair the server
     * answers a chunk PUT against a dead session with (#7870).
     */
    resumeUpload: async (uploadId: string, file: Blob | ArrayBuffer, chunkSize: number, resumeToken: string): Promise<CompleteChunkedUploadResponse> => {
        const route = this.getRoute('storage');

        // 1. Get current progress
        const progressRes = await this.fetch(`${this.baseUrl}${route}/upload/chunked/${uploadId}/progress`);
        const progress = await progressRes.json() as UploadProgress;

        const { totalChunks, uploadedChunks, status, expiresAt } = progress.data;

        // [#7870] A session past its own `expires_at` is durably stamped
        // `expired` by the server (#7667), and THIS poll is where it says so —
        // `status` is a declared member of `UploadProgressSchema`, populated on
        // every progress read. Before this check the value was fetched and
        // dropped: resume walked straight into the chunk loop and learned the
        // session was dead from the 410 `UPLOAD_SESSION_EXPIRED` its first
        // chunk PUT came back with. Honest, but it spent a whole chunk upload
        // to rediscover something the response already in hand had told it.
        //
        // The code and status deliberately MIRROR that 410 rather than naming a
        // new condition: `UPLOAD_SESSION_EXPIRED` is the registered code the
        // server answers this exact case with (error-code-ledger.zod.ts), so a
        // caller's existing `err.code === 'UPLOAD_SESSION_EXPIRED'` branch
        // fires identically whether the expiry was caught here or by the
        // server. Same error shape as the `fetch` wrapper builds for a real
        // non-2xx (message + `code`/`httpStatus`/`details`) — this is an
        // earlier detection of one condition, not a second one.
        //
        // Compared with `=== 'expired'`, never truthiness: the other declared
        // statuses (`in_progress`, `completing`, `completed`, `failed`) all
        // proceed exactly as before — `failed` and wider status handling are
        // deliberately out of scope — and an absent `status` from a server or
        // fixture that omits it cannot misfire the short-circuit.
        if (status === 'expired') {
            const expiredError = new Error(
                `Upload session ${uploadId} expired${expiresAt ? ` at ${expiresAt}` : ''}`
                + '; start a new chunked upload',
            ) as Error & { code: string; httpStatus: number; details: Record<string, any> };
            expiredError.code = 'UPLOAD_SESSION_EXPIRED';
            expiredError.httpStatus = 410;
            expiredError.details = { uploadId, expiresAt };
            throw expiredError;
        }

        const parts: Array<{ chunkIndex: number; eTag: string }> = [];

        // 2. Upload remaining chunks
        const fileBuffer = file instanceof ArrayBuffer ? file : await file.arrayBuffer();
        for (let i = uploadedChunks; i < totalChunks; i++) {
            const start = i * chunkSize;
            const end = Math.min(start + chunkSize, fileBuffer.byteLength);
            const chunk = new Blob([fileBuffer.slice(start, end)]);

            const chunkRes = await this.storage.uploadPart(uploadId, i, resumeToken, chunk);
            parts.push({ chunkIndex: i, eTag: chunkRes.data.eTag });
        }

        // 3. Complete
        return this.storage.completeChunkedUpload({ uploadId, parts });
    },
  };

  /**
   * Automation Services
   *
   * [ADR-0150 D5] Every method here that names a flow takes an optional
   * trailing `address` (`{ namespace }`; on `runs.list` and `listRuns`, the
   * `namespace` member of their options): the manifest namespace of the
   * package that ships the flow, or `'_env'` for a flow authored in the
   * environment. It calls the qualified door (`/automation/:ns/:name/…`;
   * `/automation/trigger/:ns/:name` for `trigger`). Without it every call is
   * the bare one, byte for byte.
   *
   * A flow name two packages hold is refused at the bare door with
   * `409 RESOURCE_CONFLICT`, and so is an address whose namespace holds no
   * such flow while another package does: the promise rejects, and
   * `err.details.candidates` lists every holder (`{ kind: 'package',
   * packageId }` or `{ kind: 'environment' }`). The door never picks one.
   * A (namespace, name) pair the router cannot read as an address (a
   * malformed namespace, a namespace spelling one of the door's literals, or
   * a flow named like a sub-resource: `runs`, `trigger`, `toggle`, `clone`
   * under a namespace) is refused before any request with
   * `400 VALIDATION_ERROR`.
   */
  automation = {
      /**
       * Trigger a named automation flow (legacy endpoint)
       *
       * **BREAKING since #9378 — a failed run REJECTS instead of resolving.**
       * A flow that ran and then failed used to come back as a resolved
       * `{ success: false, error }` riding HTTP 200, so a caller that did not
       * open the inner envelope read a failed run as a successful one. The
       * route answers **400** `FLOW_FAILED` now (inheriting #3962's ruling for
       * `/actions`, applied to the resume route by #8684), and every non-2xx
       * throws out of this SDK's fetch layer — so this promise **rejects**:
       *
       * ```ts
       * try { await client.automation.trigger(flow, payload); }
       * catch (err: any) {
       *   err.code;                    // 'FLOW_FAILED'
       *   err.httpStatus;              // 400
       *   err.message;                 // the node failure, verbatim
       *   err.details?.errorMessage;   // the flow author's `errorMessage`
       *   err.details?.summary;        // per-node accounting of the failed run
       * }
       * ```
       *
       * A flow name the deployment does not hold rejects with **404** instead.
       * A run that PAUSED at a screen node is not a failure and still resolves.
       *
       * **Since #9415 the never-dispatched refusals are distinguishable**,
       * completing the #9378 status table. None ran a single node, so
       * none carries a run summary and none is `FLOW_FAILED`:
       *
       * | `err.httpStatus` | `err.code` | what happened | the caller's remedy |
       * |:---|:---|:---|:---|
       * | `409` | `FLOW_DISABLED` | the flow is switched off | enable it — the identical request then succeeds |
       * | `400` | `FLOW_FAILED` | the flow RAN and was rejected | read `err.details.summary` for the failing node |
       * | `404` | — | no flow by that name is held in this deployment; a flow stored with no `start` node is never armed, so it answers here | check the name |
       *
       * [#13079] **Resolves to the `AutomationResult` alone — the SAME value
       * its sibling `automation.execute` resolves to**, because both reach one
       * handler through `unwrapResponse`. **BREAKING since #13079**: read
       * `result.status` / `result.runId` / `result.screen`, not
       * `result.data.…` — until then this method ended `return res.json()`,
       * which strips nothing, and handed the dispatcher's `{ success, data }`
       * envelope back whole while `execute` unwrapped it (#12104 stated that
       * split in the declarations; the 2026-08-31 ruling closed it). The
       * rejection table above is untouched: every non-2xx throws out of the
       * fetch layer BEFORE either reader runs, and a 2xx body without `data`
       * (nothing on this door sends one) passes through `unwrapResponse`
       * unchanged, as on every other unwrapped method.
       *
       * Deliberately bound to the CONTRACT, not to `TriggerFlowResponse['data']`
       * (`@objectstack/spec/api`). When #12104 wrote this annotation the
       * schema was a stale projection — its `data` declared
       * `{ success, output?, error?, durationMs? }` while the door also
       * serves `status` / `runId` / `screen` (a paused run — see the row
       * above), `code`, `successMessage` / `errorMessage` and `summary`
       * (measured against the real `AutomationEngine` in
       * `analytics-automation-json-erasure.test.ts`), so binding it would
       * have refused the very reads this docblock tells callers to make.
       * #13078 has since brought the schema to parity (pinned
       * schema ≡ contract in `spec/api/automation-api.zod.test.ts`), but the
       * binding stays on the producer's contract on purpose: the contract is
       * what the route relays, and the schema is its transcription —
       * annotating the source rather than the copy is what keeps this method
       * immune to the transcription drifting again.
       */
      trigger: async (triggerName: string, payload: any, address?: QualifiedAddressOptions): Promise<AutomationResult> => {
          const route = this.getRoute('automation');
          const qualifier = automationTriggerQualifier(address);
          const res = await this.fetch(`${this.baseUrl}${route}/trigger${qualifier}/${triggerName}`, {
              method: 'POST',
              body: JSON.stringify(payload)
          });
          return this.unwrapResponse<AutomationResult>(res);
      },

      // [#19543, door ④] No `list` here: `GET /api/v1/automation` is
      // retired. Flows are metadata (ADR-0106) — list them with
      // `client.meta.getItems('flow')`, which answers the definitions rather
      // than bare names; per-flow enablement is `getRuntimeStatus`. The method
      // was removed rather than re-pointed so a caller learns at compile time,
      // not from a 404.

      /**
       * Get a flow definition by name
       */
      get: async (name: string, address?: QualifiedAddressOptions): Promise<FlowParsed> => {
          const route = this.getRoute('automation');
          const qualifier = automationFlowQualifier(name, address);
          const res = await this.fetch(`${this.baseUrl}${route}${qualifier}/${name}`);
          return this.unwrapResponse(res);
      },

      // [#38174] No `create`: `POST /api/v1/automation` is retired (ruling
      // 7234518908). A new flow belongs to a package (ADR-0070 D1) and is
      // created with `client.meta.saveItem('flow', name, definition, { packageId })`
      // (the `PUT /api/v1/meta/flow/:name?package=` door), which registers and
      // arms it in the same boot. Removed rather than re-pointed so a caller
      // learns at compile time, not from a 404.

      /**
       * Update an existing flow
       *
       * [#12206, Option A] Answers the canonicalized parsed flow the engine
       * stored — always carrying `name`, which the old echo could omit on PUT.
       * The engine requires a COMPLETE definition (`UpdateFlowRequestSchema`);
       * partial update is not implemented. [#38174] A flow that exists only:
       * a new name answers 422 `WRITABLE_PACKAGE_REQUIRED`.
       */
      update: async (name: string, definition: any, address?: QualifiedAddressOptions): Promise<FlowParsed> => {
          const route = this.getRoute('automation');
          const qualifier = automationFlowQualifier(name, address);
          const res = await this.fetch(`${this.baseUrl}${route}${qualifier}/${name}`, {
              method: 'PUT',
              body: JSON.stringify({ definition }),
          });
          return this.unwrapResponse(res);
      },

      /**
       * Delete (unregister) a flow
       */
      delete: async (name: string, address?: QualifiedAddressOptions): Promise<{ name: string; deleted: boolean }> => {
          const route = this.getRoute('automation');
          const qualifier = automationFlowQualifier(name, address);
          const res = await this.fetch(`${this.baseUrl}${route}${qualifier}/${name}`, {
              method: 'DELETE',
          });
          return this.unwrapResponse(res);
      },

      /* [#3563 PR-5] The three descriptor/status routes that had no SDK
       * expression — they back the Studio designer's pickers and badges. */

      /**
       * ADR-0018: registered action-node descriptors, optionally filtered by
       * `paradigm` / `source` / `category`. Empty registry → `{ actions: [], total: 0 }`.
       */
      listActions: async (opts?: { paradigm?: string; source?: string; category?: string }): Promise<{ actions: ActionDescriptor[]; total: number }> => {
          const route = this.getRoute('automation');
          const params = new URLSearchParams();
          if (opts?.paradigm) params.set('paradigm', opts.paradigm);
          if (opts?.source) params.set('source', opts.source);
          if (opts?.category) params.set('category', opts.category);
          const qs = params.toString();
          const res = await this.fetch(`${this.baseUrl}${route}/actions${qs ? `?${qs}` : ''}`);
          return this.unwrapResponse(res);
      },

      /**
       * ADR-0022: registered connector descriptors (populated by connector
       * plugins), optionally filtered by `type`.
       */
      listConnectors: async (opts?: { type?: string }): Promise<{ connectors: ConnectorDescriptor[]; total: number }> => {
          const route = this.getRoute('automation');
          const qs = opts?.type ? `?type=${encodeURIComponent(opts.type)}` : '';
          const res = await this.fetch(`${this.baseUrl}${route}/connectors${qs}`);
          return this.unwrapResponse(res);
      },

      /**
       * Runtime enable/bound state for every flow — engine state, not
       * persisted metadata (backs the Studio's Automations status badges).
       *
       * [#23859] Each row is the declared contract `FlowRuntimeState`: the
       * route serves `getFlowRuntimeStates()` rows unchanged, so the optional
       * `status` / `triggerType` / `object` / `reason` / `unboundCause` reach
       * the caller. A hand-typed `{ name, enabled, bound }` hid them.
       *
       * `scheduledWork` says whether this deployment runs package-authored work
       * on a schedule at all; absent from a server that cannot say. Its
       * `hostDisabled` says the host turned that off, and then
       * `automation.runPullJob` is refused too.
       */
      getRuntimeStatus: async (): Promise<{ flows: FlowRuntimeState[]; total: number; scheduledWork?: ScheduledWorkState }> => {
          const route = this.getRoute('automation');
          const res = await this.fetch(`${this.baseUrl}${route}/_status`);
          return this.unwrapResponse(res);
      },

      /**
       * [#35928] Which flows a proposed update of one record would start —
       * `POST /automation/_record-starts`, the preview a stage-change confirm
       * shows before the reader confirms the save. Answered to a caller who
       * can read the record (an unreadable or absent record is 404
       * `RECORD_NOT_FOUND`); each flow is its name, authored label and
       * whether it starts an approval. Nothing runs and nothing is written.
       */
      listRecordUpdateStarts: async (request: RecordUpdateStartsRequest): Promise<RecordUpdateStartsResponse['data']> => {
          const route = this.getRoute('automation');
          const res = await this.fetch(`${this.baseUrl}${route}/_record-starts`, {
              method: 'POST',
              body: JSON.stringify(request),
          });
          return this.unwrapResponse(res);
      },

      /**
       * [ADR-0153 D7] Start one pull job now, outside its schedule, in your
       * current organization — `POST /automation/_sync-run`. Needs
       * `setup.write`. Answers once the pull has started; the `sys_sync_run`
       * record `runId` says how it goes. `scheduled: false` says that nothing
       * runs on a schedule in this deployment.
       */
      runPullJob: async (request: RunPullJobRequest): Promise<RunPullJobResponse['data']> => {
          const route = this.getRoute('automation');
          const res = await this.fetch(`${this.baseUrl}${route}/_sync-run`, {
              method: 'POST',
              body: JSON.stringify(request),
          });
          return this.unwrapResponse(res);
      },

      /**
       * Test one read of a connector source before a mapping is saved, in your
       * current organization — `POST /automation/_source-trial`. Needs
       * `manage_metadata` and `setup.write`. The source is sent reads only, at
       * most three, and nothing is written. Resolves whenever the source was
       * asked: `outcome` says how it answered, and `paging.state` whether a
       * sync could read every page. Throws only when it was not asked.
       */
      trialConnectorSource: async (request: ConnectorSourceTrialRequest): Promise<ConnectorSourceTrialResponse['data']> => {
          const route = this.getRoute('automation');
          const res = await this.fetch(`${this.baseUrl}${route}/_source-trial`, {
              method: 'POST',
              body: JSON.stringify(request),
          });
          return this.unwrapResponse(res);
      },

      /**
       * [ADR-0153 D4] Remove the rows one mapping wrote into a `synced`
       * object, in your current organization — `POST /automation/_sync-purge`.
       * Needs `setup.write`. The rows are removed for good: nothing undoes a
       * purge. Answers once it has started; the `sys_sync_run` record `runId`
       * says how it goes. `left` counts the rows that stay because they name
       * the mapping with no package; `withoutPackage: true` removes those.
       * `withoutSource` counts the ones that name no mapping at all, and
       * `{ object, withoutSource: true }` removes them.
       */
      purgeSyncedRows: async (request: PurgeSyncedRowsRequest): Promise<PurgeSyncedRowsResponse['data']> => {
          const route = this.getRoute('automation');
          const res = await this.fetch(`${this.baseUrl}${route}/_sync-purge`, {
              method: 'POST',
              body: JSON.stringify(request),
          });
          return this.unwrapResponse(res);
      },

      /**
       * Enable or disable a PACKAGED flow — one a code package ships.
       *
       * [#20726, ADR-0126 §7.2] `POST /automation/:name/toggle` records the
       * installation's choice in the packaged-metadata activation ledger, so
       * it switches packaged flows only. A flow authored in the deployment is
       * refused with 409 `RESOURCE_CONFLICT` and nothing changes. Its switch
       * is its own `status`: send its complete definition through
       * `automation.update(name, definition)` (`PUT /automation/:name`) with
       * `status: 'obsolete'` to disarm it, or `status: 'active'` to arm it.
       */
      toggle: async (name: string, enabled: boolean, address?: QualifiedAddressOptions): Promise<{ name: string; enabled: boolean }> => {
          const route = this.getRoute('automation');
          const qualifier = automationFlowQualifier(name, address);
          const res = await this.fetch(`${this.baseUrl}${route}${qualifier}/${name}/toggle`, {
              method: 'POST',
              body: JSON.stringify({ enabled }),
          });
          return this.unwrapResponse(res);
      },

      /**
       * [#28149, ADR-0146 D4] "New similar": copy the flow `name` under a NEW
       * machine name, into a package, switched off.
       *
       * `POST /automation/:name/clone` copies the whole definition, renames
       * and relabels it, and writes it with `status: 'obsolete'`, so the copy
       * never runs beside its original; switch it on by saving its
       * definition with `status: 'active'` into its package and publishing.
       * Its references are not re-pointed, and nothing records what it was
       * copied from (ADR-0126 §9).
       *
       * `body.package` names the package the copy lands in: an installed,
       * writable package whose dependency closure holds the source's
       * package. Omitted, the copy lands in the source's paired
       * customization package `<base>.custom`, created on first use through
       * the ensure door (`packages.ensureCustomization`). The answer names the
       * package in `packageId`.
       *
       * Refused, with nothing written: an unknown source (404); a taken name
       * (409 `RESOURCE_CONFLICT`); a source holding a credential (409); an
       * unknown or read-only `package` (422 `WRITABLE_PACKAGE_REQUIRED`), or
       * one whose closure lacks the source's package (409
       * `RESOURCE_CONFLICT`); `package` omitted for a source no package ships,
       * which has no pair (400). Requires `manage_metadata`.
       */
      clone: async (name: string, body: CloneFlowRequest, address?: QualifiedAddressOptions): Promise<CloneFlowResponse['data']> => {
          const route = this.getRoute('automation');
          const qualifier = automationFlowQualifier(name, address);
          const res = await this.fetch(`${this.baseUrl}${route}${qualifier}/${encodeURIComponent(name)}/clone`, {
              method: 'POST',
              body: JSON.stringify(body),
          });
          return this.unwrapResponse<CloneFlowResponse['data']>(res);
      },

      /**
       * Execution run history
       */
      runs: {
          /**
           * List execution runs for a flow.
           *
           * Returns the newest `limit` runs — a WINDOW, not a page. The
           * `cursor` parameter was removed in `@objectstack/spec` 17.5.0
           * (#19543): it was appended to the query string here, validated at
           * the boundary and read by nothing beyond it, so a caller
           * paginating by it re-read the first window forever.
           *
           * Omit `limit` to take the server's window (20). The declared range
           * is 1..100, and a value this method SENDS that falls outside it is
           * REFUSED with `400 VALIDATION_FAILED`, never clamped — so raise it
           * deliberately to see further back.
           *
           * There is no exception: the SDK does not judge `limit`, it sends
           * whatever it is given and leaves only an ABSENT (`undefined`) value
           * off the wire. `0`, `NaN`, `-5`, `1.5` and `101` all reach the door
           * and are all refused there — none of them is swapped for the
           * default window. An untyped `null` is outside the declared type; it
           * is sent as the text `null` and refused as not a whole number. The
           * two `listRuns` surfaces guard the same way.
           *
           * There is no continuation token — read `hasMore` to learn whether
           * the window was short.
           */
          list: async (flowName: string, options?: { limit?: number } & QualifiedAddressOptions): Promise<{ runs: ExecutionLog[]; hasMore: boolean }> => {
              const route = this.getRoute('automation');
              const qualifier = automationFlowQualifier(flowName, options);
              const params = new URLSearchParams();
              if (options?.limit !== undefined) params.set('limit', String(options.limit));
              const qs = params.toString();
              const res = await this.fetch(`${this.baseUrl}${route}${qualifier}/${flowName}/runs${qs ? `?${qs}` : ''}`);
              return this.unwrapResponse(res);
          },

          /**
           * Get a single execution run
           */
          get: async (flowName: string, runId: string, address?: QualifiedAddressOptions): Promise<ExecutionLog> => {
              const route = this.getRoute('automation');
              const qualifier = automationFlowQualifier(flowName, address);
              const res = await this.fetch(`${this.baseUrl}${route}${qualifier}/${flowName}/runs/${runId}`);
              return this.unwrapResponse(res);
          },
      },

      /**
       * Flat aliases mirroring the ScopedEnvironmentClient.automation surface so
       * Studio (and other consumers) can use the same call shape regardless of
       * whether they hold a scoped or unscoped client.
       *
       * [#8140] These six are FIXED-SHAPE platform methods, so their type
       * parameter is `<T extends X = X>` rather than the `<T = any>` it used
       * to be. Both halves of that spelling are load-bearing:
       *
       *  - the DEFAULT closes the erasure for the ordinary call
       *    (`await getFlow(n)` was `any`, and is now `FlowParsed`);
       *  - the CONSTRAINT closes it for the annotated call. A bare
       *    `<T = FlowParsed>` is only half a fix — TypeScript infers `T` from
       *    the call's contextual type, so `const x: SomethingElse = await
       *    getFlow(n)` still compiled and `T` silently became `SomethingElse`.
       *    Measured on this card's own pin file, which is why the constraint
       *    is here.
       *
       * A caller narrowing to their own known shape keeps working
       * (`getFlow<FlowParsed & { name: 'onboarding' }>(…)`); one naming an
       * unrelated type is now refused, which is the point. The
       * caller-supplied generics on `data.*` and `actions.*` are deliberately
       * NOT constrained — there the payload really is the caller's.
       */
      /** Alias for `automation.get` — fetch a flow definition by name. */
      getFlow: async <T extends FlowParsed = FlowParsed>(name: string, address?: QualifiedAddressOptions): Promise<T> => {
          const route = this.getRoute('automation');
          const qualifier = automationFlowQualifier(name, address);
          const res = await this.fetch(`${this.baseUrl}${route}${qualifier}/${encodeURIComponent(name)}`);
          return this.unwrapResponse(res) as Promise<T>;
      },
      /**
       * Execute (trigger) a flow with an execution context.
       *
       * **BREAKING since #9378**: a run that ran and failed now REJECTS with
       * `400` `FLOW_FAILED` (author text on `err.details.errorMessage`, per-node
       * accounting on `err.details.summary`) instead of resolving with an inner
       * `{ success: false }` under HTTP 200; an unknown flow rejects with `404`.
       * Since #9415, a DISABLED flow rejects with `409` `FLOW_DISABLED`, never
       * dispatched, so not `FLOW_FAILED`. A flow with no `start` node is refused at
       * registration, and a stored one is not armed: its trigger rejects with `404`.
       * See `automation.trigger` for the full table — both call the same door.
       */
      execute: async <T extends AutomationResult = AutomationResult>(name: string, ctx?: Record<string, any>, address?: QualifiedAddressOptions): Promise<T> => {
          const route = this.getRoute('automation');
          const qualifier = automationFlowQualifier(name, address);
          const res = await this.fetch(`${this.baseUrl}${route}${qualifier}/${encodeURIComponent(name)}/trigger`, {
              method: 'POST',
              body: JSON.stringify(ctx ?? {}),
          });
          return this.unwrapResponse(res) as Promise<T>;
      },
      /**
       * Alias for `automation.runs.list`.
       *
       * `cursor` was removed in `@objectstack/spec` 17.5.0 (#19543) — see that
       * method for the reason. A window, not a page: widen `limit`
       * (1..100, default 20) and read `hasMore`.
       */
      listRuns: async <T extends { runs: ExecutionLog[]; hasMore: boolean } = { runs: ExecutionLog[]; hasMore: boolean }>(
          flowName: string,
          opts?: { limit?: number; status?: ExecutionStatus } & QualifiedAddressOptions,
      ): Promise<T> => {
          const route = this.getRoute('automation');
          const qualifier = automationFlowQualifier(flowName, opts);
          const params = new URLSearchParams();
          if (opts?.limit !== undefined) params.set('limit', String(opts.limit));
          // [#7359] The route's declared `status` filter, now that the boundary
          // honours it instead of dropping it. Until this card the typed client
          // could not send it at all — which is why nothing had tripped over the
          // server-side gap.
          if (opts?.status) params.set('status', opts.status);
          const qs = params.toString();
          const res = await this.fetch(
              `${this.baseUrl}${route}${qualifier}/${encodeURIComponent(flowName)}/runs${qs ? `?${qs}` : ''}`,
          );
          return this.unwrapResponse(res) as Promise<T>;
      },
      /** Alias for `automation.runs.get`. */
      getRun: async <T extends ExecutionLog = ExecutionLog>(flowName: string, runId: string, address?: QualifiedAddressOptions): Promise<T> => {
          const route = this.getRoute('automation');
          const qualifier = automationFlowQualifier(flowName, address);
          const res = await this.fetch(
              `${this.baseUrl}${route}${qualifier}/${encodeURIComponent(flowName)}/runs/${encodeURIComponent(runId)}`,
          );
          return this.unwrapResponse(res) as Promise<T>;
      },
      /**
       * Resume a run suspended at a `screen` (or `wait`) node — the
       * screen-flow runtime's second half (ADR-0019 durable pause).
       *
       * `execute()` returns `{ status: 'paused', runId, screen }` when a flow
       * reaches a screen node; the collected values go back through here as
       * `inputs` (applied as bare flow variables). The result is either the
       * NEXT `{ status: 'paused', screen }` of a multi-step wizard or the
       * terminal `AutomationResult`. Without this method a paused run can only
       * be finished by hand-rolling the HTTP call (#3528).
       *
       * **Name the screen you answer:**
       * `{ inputs, screenNodeId: screen.nodeId, screenVisitId: screen.visitId }`.
       * An answer sent twice (a repeated click, a retry after a lost response)
       * is then refused **409** `RESUME_IN_PROGRESS` once the run has moved on.
       * Without it the second one is taken as the answer to the next screen.
       * `visitId` tells one showing of a screen from the next where both have the
       * same node id. This client keeps no screen between calls, so it cannot add
       * the ids itself. A server older than a member refuses it as an unknown key
       * (**400** `VALIDATION_FAILED`) and leaves the run paused.
       *
       * **Not the door for an approval (#3801).** A run parked on an
       * `approval` node — directly, or as the child of a `subflow` pause — is
       * resumable only through the approvals API
       * ({@link ObjectStackClient.approvals}: `approve` / `reject` / `recall`),
       * which authorizes the decision and records it first. This call answers
       * **403** for one and changes nothing.
       *
       * **BREAKING since #8684 — a failed run REJECTS instead of resolving.**
       * A run that resumed and then failed used to come back as a resolved
       * `{ success: false, error, summary }`, riding HTTP 200, so a caller that
       * did not open the inner envelope read a failed run as a successful one.
       * The route now answers **400** `FLOW_FAILED` (inheriting #3962's ruling
       * for `/actions`), and every non-2xx throws out of this SDK's `fetch`
       * layer before any unwrapping — so this promise now **rejects**:
       *
       * ```ts
       * try { await client.automation.resume(flow, runId, { inputs, screenNodeId: screen.nodeId, screenVisitId: screen.visitId }); }
       * catch (err: any) {
       *   err.code;                    // 'FLOW_FAILED'
       *   err.httpStatus;              // 400
       *   err.message;                 // the node failure, verbatim
       *   err.details?.errorMessage;   // the flow author's `errorMessage`
       *   err.details?.summary;        // per-node accounting of the failed run
       *   err.details?.runId;          // the run this resume was addressed to
       *   err.details?.status;         // 'stranded' | 'failed' — the engine's verdict, when it stamped one
       *   err.details?.repairable;     // true exactly when `status` is 'stranded'
       * }
       * ```
       *
       * A resume that succeeds without using what was sent (a restored run goes
       * on with the answers it already had) names it in `unusedAnswer`.
       *
       * **Since #15221 the 400 tells a stranded run from a plain failure.**
       * A resume that consumed the pause and then failed downstream leaves
       * the run *stranded* — terminal like any failure, but the pause a
       * durable decision was waiting on is gone with it and only an explicit
       * operator verb can re-arm it. The engine says so
       * (`AutomationResult.status: 'stranded'`), and the door forwards that
       * verdict in `err.details`: branch on `err.details.repairable`, never
       * on the message text. `repairable` is always present on this 400 —
       * `false` on a plain terminal failure, deliberately, so an absent
       * member reads as an older server rather than as "not repairable".
       * The shape is `ResumeFailureDetailsSchema` (`@objectstack/spec/api`);
       * the code stays `FLOW_FAILED` (no `FLOW_STRANDED` sibling). The
       * trigger door's 400 carries `errorMessage` / `summary` only — it never
       * resumes, so "repairable" has no referent there.
       *
       * A **stale** suspension (the flow deregistered, or the node edited away
       * under a live pause) rejects with **404** rather than 400: nothing ran,
       * and the pause is gone for good. The refusals that leave the suspension
       * intact keep their own codes and stay retryable — `INVALID_SIGNAL` /
       * `INVALID_SCREEN_INPUT` (400), `RESUME_IN_PROGRESS` (409: another
       * resume has the run, or it shows another screen than `screenNodeId`),
       * `RESUME_CHILD_PENDING` (409: the run waits on a `map` item run that is
       * still suspended; the message names that run, resume it instead — or
       * whose suspension is gone without a `cancelled` history entry; the
       * message names the remedy, cancelling the parent run),
       * `STORE_UNAVAILABLE` (503).
       */
      resume: async <T extends AutomationResult = AutomationResult>(
          flowName: string,
          runId: string,
          signal?: {
              /** What the screen asks for, applied as bare flow variables; a step that asks for nothing takes none. */
              inputs?: Record<string, unknown>;
              /** Data for the step, namespaced under the suspended node's id. */
              output?: Record<string, unknown>;
              /** Out-edge to follow, where no out-edge of the step carries a condition. */
              branchLabel?: string;
              /** The screen `inputs` answer (`screen.nodeId`): refused, changing nothing, when the run shows another. */
              screenNodeId?: string;
              /** The one showing of that screen (`screen.visitId`, `undefined` where it has none): refused the same way. */
              screenVisitId?: string;
          },
          address?: QualifiedAddressOptions,
      ): Promise<T> => {
          const route = this.getRoute('automation');
          const qualifier = automationFlowQualifier(flowName, address);
          const res = await this.fetch(
              `${this.baseUrl}${route}${qualifier}/${encodeURIComponent(flowName)}/runs/${encodeURIComponent(runId)}/resume`,
              { method: 'POST', body: JSON.stringify(signal ?? {}) },
          );
          return this.unwrapResponse(res) as Promise<T>;
      },
      /**
       * Fetch the screen a paused run is waiting on — lets a client that did
       * not launch the run (a reload, a different tab, an inbox) render the
       * pending step before calling {@link resume}.
       *
       * Rejects with **404** when the run shows no screen. `err.details.readyToContinue`
       * is `true` when it has every answer it needs: call {@link resume} with no signal.
       */
      getScreen: async <T extends { runId: string; screen: ScreenSpec } = { runId: string; screen: ScreenSpec }>(flowName: string, runId: string, address?: QualifiedAddressOptions): Promise<T> => {
          const route = this.getRoute('automation');
          const qualifier = automationFlowQualifier(flowName, address);
          const res = await this.fetch(
              `${this.baseUrl}${route}${qualifier}/${encodeURIComponent(flowName)}/runs/${encodeURIComponent(runId)}/screen`,
          );
          return this.unwrapResponse(res) as Promise<T>;
      },
  };

  /**
   * Server-registered Actions (#3563 gap closure)
   *
   * Dispatches named action handlers registered server-side via
   * `engine.registerAction(objectName, actionName, handler)`. Until this
   * surface existed, `POST /api/v1/actions/...` was entirely unreachable from
   * the SDK — every console hand-rolled `fetch` for it (the largest functional
   * hole found by the #3563 route audit).
   *
   * The path is fixed (`/api/v1/actions`), not discovery-routed: `actions` is
   * not part of `ApiRoutesSchema`, so `getRoute()` cannot resolve it — same
   * precedent as the `environments` surface's `/api/v1/cloud`.
   *
   * The dispatcher accepts the record id either in the URL or in the body;
   * this client always sends it in the body (`{ recordId, params }`), which
   * both server shapes honor. `opts.browserTimeZone` joins it when given.
   *
   * Result shape is `{ success, data | error }` and this surface does NOT
   * throw — a failed business action is a toast, not a crash.
   *
   * Since #3962 every failure speaks HTTP: 400 rejection (with `code` /
   * `fields` in `error.details`), 404 unregistered, 403 denied, 503
   * unavailable, 500 crash. `fetch` throws on any non-2xx, so `invoke`
   * catches and folds it into this result instead of propagating. On success,
   * `data` is the handler's return value directly (single wrap); the legacy
   * double-wrapped 200s of pre-#3962 servers are still recognised and folded.
   */
  actions = {
      /**
       * Invoke a server-registered action on an object.
       * Falls back to the server's object-less ('global') handler when no
       * object-specific handler is registered.
       *
       * [#8140] `<T = any>` STAYS. The envelope is already precise
       * (`{ success, data?, error? }`); `T` is the return value of the
       * app-author's own handler registered with
       * `engine.registerAction(objectName, actionName, handler)`, so it is
       * caller-supplied in exactly the sense `data.get<T>` is — not the
       * fixed-shape platform erasure this card was about.
       *
       * [ADR-0150 D5] `opts.namespace` names the package that declares the
       * action by its manifest namespace (`'_env'`: the environment's own
       * action), and calls `POST /actions/:ns/:object/:action`; the door then
       * resolves the action among that namespace's packages only. Without it
       * the call is the bare one, byte for byte. A door that refuses the call
       * with `409 RESOURCE_CONFLICT` names its holders in `candidates`. A
       * namespace the router would not read as one (malformed, or `global`)
       * is refused before any request, as `success: false`.
       *
       * [#41475] `opts.browserTimeZone` is the IANA time zone of the person the
       * call is made for (`Asia/Singapore`). An action whose target reads
       * `${ctx.browserTimeZone}` needs it, and the server has no other source
       * for it. In a browser it is
       * `Intl.DateTimeFormat().resolvedOptions().timeZone`. A value not shaped
       * like an IANA name fails the call; omitted, none is sent.
       */
      invoke: async <T = any>(
          objectName: string,
          actionName: string,
          opts?: { recordId?: string; params?: Record<string, unknown>; browserTimeZone?: string } & QualifiedAddressOptions,
      ): Promise<ActionInvokeResult<T>> => {
          try {
              const qualifier = actionsQualifier(opts);
              const res = await this.fetch(
                  `${this.baseUrl}/api/v1/actions${qualifier}/${encodeURIComponent(objectName)}/${encodeURIComponent(actionName)}`,
                  {
                      method: 'POST',
                      body: JSON.stringify({
                          recordId: opts?.recordId,
                          params: opts?.params ?? {},
                          ...(opts?.browserTimeZone ? { browserTimeZone: opts.browserTimeZone } : {}),
                      }),
                  },
              );
              return normalizeActionResult<T>(await this.unwrapResponse<any>(res));
          } catch (err: any) {
              // [#3913] `fetch` throws on every non-2xx, and a DISPATCH
              // failure is a non-2xx now (404 unregistered / 403 denied / 400
              // wrong type / 503 unavailable) — but this surface's contract is
              // to report, not throw, so it must not start propagating on the
              // routes that just gained a status. `fetch` has already lifted
              // the server's human-readable message onto `err.message` (with
              // `err.code` / `err.httpStatus` kept for programmatic use), so
              // the toast text is unchanged.
              //
              // [ADR-0150 D5] A `409 RESOURCE_CONFLICT` whose door named the
              // candidates (`error.details.candidates`) keeps them on the
              // result, so a caller can retry with the holder's namespace.
              const candidates = addressCandidatesOf(err);
              return { success: false, error: actionErrorMessage(err), ...(candidates ? { candidates } : {}) };
          }
      },

      /**
       * Invoke a global (object-less) action — the server's
       * `POST /actions/global/:action` shape, dispatched to the `'global'`
       * handler-registry key. `opts.namespace` calls
       * `POST /actions/:ns/global/:action`, as on {@link invoke}.
       */
      invokeGlobal: async <T = any>(
          actionName: string,
          opts?: { recordId?: string; params?: Record<string, unknown>; browserTimeZone?: string } & QualifiedAddressOptions,
      ): Promise<ActionInvokeResult<T>> => {
          return this.actions.invoke<T>('global', actionName, opts);
      },
  };

  /**
   * API Keys (#3563 gap closure)
   *
   * `POST /api/v1/keys` mints a `sys_api_key` for the CALLER — `user_id` is
   * pinned server-side and never read from the body, and the raw secret is
   * returned exactly once (only its hash is stored; it is never
   * re-displayable). Until this surface existed the SDK had no way to create
   * an API key at all. Fixed path — `keys` is not in `ApiRoutesSchema`
   * (same precedent as `actions` / `environments`).
   */
  keys = {
      /**
       * Mint an API key. Returns `{ id, name, prefix, key, expires_at? }` —
       * `key` is the raw secret, shown ONCE; store it immediately.
       * `expiresAt` accepts an ISO string or epoch (ms or s); the server
       * rejects past dates.
       */
      create: async (opts?: {
          name?: string;
          expiresAt?: string | number;
      }): Promise<{ id: string; name: string; prefix: string; key: string; expires_at?: string }> => {
          const res = await this.fetch(`${this.baseUrl}/api/v1/keys`, {
              method: 'POST',
              body: JSON.stringify({
                  ...(opts?.name != null ? { name: opts.name } : {}),
                  ...(opts?.expiresAt != null ? { expires_at: opts.expiresAt } : {}),
              }),
          });
          return this.unwrapResponse(res);
      },
  };

  /**
   * Share Links (#3563 gap closure)
   *
   * Authenticated management of record share links (`sys_share_link`).
   * The public consumption routes (`GET /share-links/:token/resolve`,
   * `GET /share-links/:token/messages`) are browser-facing token URLs and
   * deliberately stay out of the SDK. Listing is server-constrained to links
   * the CALLER created — a guessed recordId can never enumerate another
   * user's tokens. Fixed path — `share-links` is not in `ApiRoutesSchema`.
   */
  shareLinks = {
      /** Create a share link for a record. Returns the link row (incl. `token`). */
      create: async (
          object: string,
          recordId: string,
          opts?: {
              permission?: string;
              audience?: string;
              expiresAt?: string | null;
              emailAllowlist?: string[];
              password?: string;
              redactFields?: string[];
              label?: string;
          },
      ): Promise<ShareLink> => {
          const res = await this.fetch(`${this.baseUrl}/api/v1/share-links`, {
              method: 'POST',
              body: JSON.stringify({ object, recordId, ...(opts ?? {}) }),
          });
          return this.unwrapResponse(res);
      },

      /** List the caller's own share links, optionally filtered. */
      list: async (opts?: {
          object?: string;
          recordId?: string;
          includeRevoked?: boolean;
      }): Promise<ShareLink[]> => {
          const params = new URLSearchParams();
          if (opts?.object) params.set('object', opts.object);
          if (opts?.recordId) params.set('recordId', opts.recordId);
          if (opts?.includeRevoked) params.set('includeRevoked', 'true');
          const qs = params.toString();
          const res = await this.fetch(`${this.baseUrl}/api/v1/share-links${qs ? `?${qs}` : ''}`);
          return this.unwrapResponse(res);
      },

      /** Revoke a share link by id or token. */
      revoke: async (idOrToken: string): Promise<{ ok: boolean }> => {
          const res = await this.fetch(
              `${this.baseUrl}/api/v1/share-links/${encodeURIComponent(idOrToken)}`,
              { method: 'DELETE' },
          );
          return this.unwrapResponse(res);
      },
  };

  /**
   * Security Admin (#3563 gap closure)
   *
   * ADR-0090 D5/D9 suggested audience bindings: a package's
   * `isDefault: true` permission set is an install-time SUGGESTION to bind
   * it to the `everyone` position; these calls let an admin see and resolve
   * those suggestions. Anonymous callers are denied unconditionally
   * server-side, and confirm/dismiss run under the audience-anchor +
   * delegated-admin gates with the caller's own context. Fixed path —
   * `security` is not in `ApiRoutesSchema`.
   */
  security = {
      /**
       * ADR-0090 D6 access explanation: why a principal can (or cannot)
       * perform `operation` on `object` — the same code paths enforcement
       * runs, so the report is explained by construction. Explaining ANOTHER
       * user requires `manage_users` (403 otherwise); `recordId` narrows to
       * one concrete row (ADR-0095). `recordIds` is the batch form of the
       * same record-grained question (ADR-0095 / #8326): 1–200 ids answered
       * in one round trip, `decision.records[i]` answering `recordIds[i]`;
       * mutually exclusive with `recordId` — the server refuses a request
       * carrying both, or an empty/over-200 array, with a 400
       * (`ExplainRequestSchema` in `@objectstack/spec` is the authority;
       * this method forwards the body verbatim and does not itself
       * validate it). Sent via the POST transport; the GET query form is
       * the same contract. (#3587 gap closure) `operation` is the spec's
       * `ExplainOperation`, `export` included (#41642).
       */
      explain: async (request: {
          object: string;
          operation?: ExplainOperation;
          userId?: string;
          recordId?: string;
          recordIds?: string[];
      }): Promise<ExplainDecision> => {
          const res = await this.fetch(`${this.baseUrl}/api/v1/security/explain`, {
              method: 'POST',
              body: JSON.stringify(request),
          });
          return this.unwrapResponse<ExplainDecision>(res);
      },

      /**
       * ADR-0090 D12 / ADR-0105 D8 — what the CALLER may delegate: the
       * business units they may place people into (`placeableBusinessUnitIds`)
       * and the positions they may assign (`assignablePositions`), which
       * assignments they may take away (`removableAssignments`, absent from a
       * server that does not serve it), plus the `adminScope`s those derive from.
       *
       * Shaped for a picker: a scoped-invitation form narrows its options with
       * this rather than offering the whole tree and letting the user find the
       * boundary by being refused. It NARROWS — the server-side gate still
       * decides. Strictly self-scoped (no target-user parameter), so it
       * discloses nothing beyond the caller's own authority; a tenant admin
       * comes back `isTenantAdmin: true` with everything enumerated.
       */
      describeDelegableScope: async (): Promise<DelegableScope> => {
          const res = await this.fetch(`${this.baseUrl}/api/v1/security/my-delegable-scope`);
          return this.unwrapResponse<DelegableScope>(res);
      },

      /**
       * ADR-0090 D6/D12 — one user's effective permission sets, each with
       * every origin it arrives through: a default binding, a held position,
       * a direct grant, or a name derived from the user's standing. Resolved
       * in the caller's organization by the resolver enforcement uses.
       *
       * Gated as `explain` is: reading someone else needs `manage_users`,
       * organization administration covering them, or a delegated
       * `adminScope` covering them. An unknown id is refused with the same
       * `403` as one the caller may not manage.
       */
      describeEffectiveAccess: async (userId: string): Promise<EffectiveAccess> => {
          const res = await this.fetch(
              `${this.baseUrl}/api/v1/security/users/${encodeURIComponent(userId)}/effective-access`,
          );
          return this.unwrapResponse<EffectiveAccess>(res);
      },

      /**
       * ADR-0117 D6 — which companies the posts of the caller's organization
       * cover: `unitIds` for posts held at a business unit, `userIds` for what
       * a person holds without one (at most 200 of each). `coverage: null` is
       * "not told" (the caller may not read that unit or that person's
       * access), never "covers none". It describes; the server allows and
       * refuses nothing by it.
       */
      describeCompanyCoverage: async (request: CompanyCoverageRequest): Promise<CompanyCoverageAnswer> => {
          const res = await this.fetch(`${this.baseUrl}/api/v1/security/company-coverage`, {
              method: 'POST',
              body: JSON.stringify(request),
          });
          return this.unwrapResponse<CompanyCoverageAnswer>(res);
      },

      /**
       * #41279 — what a holder of one position alone is granted, per object:
       * each verb, the record depth the sets declare and the sets each grant
       * comes from. With `includeEveryone`, also what every member is given
       * (the `everyone` anchor's sets and the member baseline). Computed by
       * the server from the resolver enforcement uses; the client merges
       * nothing.
       */
      describePositionObjectAccess: async (
          position: string,
          opts?: { includeEveryone?: boolean },
      ): Promise<PositionObjectAccess> => {
          const qs = opts?.includeEveryone ? '?includeEveryone=true' : '';
          const res = await this.fetch(
              `${this.baseUrl}/api/v1/security/positions/${encodeURIComponent(position)}/object-access${qs}`,
          );
          return this.unwrapResponse<PositionObjectAccess>(res);
      },

      /**
       * #41282 — the access overview: per object, which positions' holders
       * may read it, and how many other people read it through a grant of
       * their own. Each position's objects are exactly what
       * `describePositionObjectAccess` answers for it; each count is `null`
       * when the caller may not read the rows it counts.
       */
      describeAccessOverview: async (): Promise<AccessOverview> => {
          const res = await this.fetch(`${this.baseUrl}/api/v1/security/access-overview`);
          return this.unwrapResponse<AccessOverview>(res);
      },

      suggestedBindings: {
          /** List suggestions, optionally by `status` / `packageId` (reconciles first). */
          list: async (opts?: { status?: string; packageId?: string }): Promise<{ suggestions: AudienceBindingSuggestion[]; synced: AudienceBindingSuggestionSync }> => {
              const params = new URLSearchParams();
              if (opts?.status) params.set('status', opts.status);
              if (opts?.packageId) params.set('packageId', opts.packageId);
              const qs = params.toString();
              const res = await this.fetch(
                  `${this.baseUrl}/api/v1/security/suggested-bindings${qs ? `?${qs}` : ''}`,
              );
              return this.unwrapResponse(res);
          },

          /** Accept a suggestion for the whole deployment — the `everyone` anchor carries the set (needs `manage_metadata`). */
          confirm: async (id: string): Promise<{ suggestion: AudienceBindingSuggestion; bindingCreated: boolean }> => {
              const res = await this.fetch(
                  `${this.baseUrl}/api/v1/security/suggested-bindings/${encodeURIComponent(id)}/confirm`,
                  { method: 'POST' },
              );
              return this.unwrapResponse(res);
          },

          /** Dismiss (decline) a pending suggestion, or revoke an accepted one. */
          dismiss: async (id: string): Promise<{ suggestion: AudienceBindingSuggestion }> => {
              const res = await this.fetch(
                  `${this.baseUrl}/api/v1/security/suggested-bindings/${encodeURIComponent(id)}/dismiss`,
                  { method: 'POST' },
              );
              return this.unwrapResponse(res);
          },

          /** Re-open a dismissed or revoked suggestion: pending again, nothing granted until `confirm` accepts it. */
          reopen: async (id: string): Promise<{ suggestion: AudienceBindingSuggestion }> => {
              const res = await this.fetch(
                  `${this.baseUrl}/api/v1/security/suggested-bindings/${encodeURIComponent(id)}/reopen`,
                  { method: 'POST' },
              );
              return this.unwrapResponse(res);
          },
      },

      /**
       * [#30205] A user's open work — what an administrator needs when they ban
       * someone. Both calls run as the CALLER: the counts are what the caller
       * can read, and each moved record is an ordinary update under the
       * caller's permissions (sharing, validation and hooks apply). Neither
       * touches the ban, which stays `POST /api/v1/auth/admin/ban-user`.
       */
      assignedWork: {
          /**
           * Per object and user field (the owner field and every app user
           * field), how many records hold `userId`, each with whether
           * `transfer` moves them and, when it does not, why (`reason`): a
           * multi-valued field, or the owner field of an object whose Change
           * Owner switch is off. Objects the caller cannot read are named in
           * `unreadable`; `truncated` says more fields exist than were counted.
           */
          count: async (userId: string): Promise<UserAssignedWorkSummary> => {
              const res = await this.fetch(
                  `${this.baseUrl}/api/v1/security/users/${encodeURIComponent(userId)}/assigned-work`,
              );
              return this.unwrapResponse<UserAssignedWorkSummary>(res);
          },

          /**
           * Hand up to 500 of `userId`'s records to the active user `toUserId`
           * (optionally only on `objects`), and answer what moved, what failed
           * and how many remain. Call again until `remaining` is 0 or a call
           * moves nothing (`updated` is 0): what is refused stays, and needs
           * another `toUserId`. An approval request moves by the approvals
           * service's reassign, under its rules.
           * A banned or unknown `toUserId` is refused before anything moves.
           */
          transfer: async (
              userId: string,
              request: { toUserId: string; objects?: string[] },
          ): Promise<UserWorkTransferReport> => {
              const res = await this.fetch(
                  `${this.baseUrl}/api/v1/security/users/${encodeURIComponent(userId)}/assigned-work/transfer`,
                  { method: 'POST', body: JSON.stringify(request) },
              );
              return this.unwrapResponse<UserWorkTransferReport>(res);
          },
      },
  };

  /**
   * Event Subscription API
   * Provides real-time event subscriptions for metadata and data changes
   */
  get events() {
    return this.realtimeAPI;
  }

  // The former `permissions`, `realtime`, and `workflow` namespaces were
  // removed in #3612: every method targeted a route no server surface mounts
  // (each family was underwritten only by an unconsumed spec DEFAULT_*_ROUTES
  // table), so every call was a guaranteed 404. Server-backed state-machine
  // reads live under `meta.getLegalNextStates`; approval decisions are the
  // `approvals` namespace (ADR-0019); realtime events are the local `events`
  // buffer until a real HTTP/WS session protocol exists.

  /**
   * Approval Services (ADR-0019)
   *
   * Approval is a first-class flow node, not a workflow step: a flow's
   * Approval node opens a request and suspends the run; recording a decision
   * here finalises the request and resumes the owning flow down the matching
   * `approve` / `reject` edge. This namespace drives the "my approvals" inbox
   * and the decision API exposed under `/api/v1/approvals`.
   */
  approvals = {
    /**
     * List approval requests ("my approvals" inbox). Filter by status, target
     * object / record, the user expected to act next, or the submitter.
     */
    listRequests: async (filter?: {
      object?: string;
      recordId?: string;
      status?: ApprovalStatus | ApprovalStatus[];
      approverId?: string | string[];
      submitterId?: string;
    }): Promise<ApprovalRequestRow[]> => {
      const route = this.getRoute('approvals');
      const params = new URLSearchParams();
      if (filter?.object) params.set('object', filter.object);
      if (filter?.recordId) params.set('recordId', filter.recordId);
      if (filter?.status) {
        params.set('status', Array.isArray(filter.status) ? filter.status.join(',') : filter.status);
      }
      if (filter?.approverId) {
        params.set('approverId', Array.isArray(filter.approverId) ? filter.approverId.join(',') : filter.approverId);
      }
      if (filter?.submitterId) params.set('submitterId', filter.submitterId);
      const qs = params.toString();
      const res = await this.fetch(`${this.baseUrl}${route}/requests${qs ? `?${qs}` : ''}`);
      const body = await this.unwrapResponse<{ data?: ApprovalRequestRow[] } | ApprovalRequestRow[]>(res);
      return Array.isArray(body) ? body : (body?.data ?? []);
    },

    /**
     * Get a single approval request by id.
     */
    getRequest: async (requestId: string): Promise<ApprovalRequestRow> => {
      const route = this.getRoute('approvals');
      const res = await this.fetch(`${this.baseUrl}${route}/requests/${encodeURIComponent(requestId)}`);
      return this.unwrapResponse<ApprovalRequestRow>(res);
    },

    /**
     * Whether a record is held by a locking approval — `{ locked }`, plus on a
     * locked record which approval holds it, `lockSource`: `'record'` (its own;
     * deleting it cancels the request) or `'master'` (the record a
     * master-detail line belongs to; the server refuses the line's delete too) —
     * and nothing else, answered to every caller who can read the record, whether
     * or not they take part in the approval (`IApprovalService.getRecordLock`).
     * A record the caller cannot read answers 404, exactly as a record id that
     * does not exist; a deployment without the read answers 501.
     *
     * @deprecated Use `client.data.getRecordLock(object, id)`: it answers for
     * closed states and approvals alike and says which in `lockReason`, where
     * this answers for a pending approval request only. This method answers as
     * published until the next protocol major (20) removes it.
     */
    getRecordLock: async (
      object: string,
      recordId: string,
    ): Promise<{ locked: boolean; lockSource?: 'record' | 'master' }> => {
      const route = this.getRoute('approvals');
      const res = await this.fetch(
        `${this.baseUrl}${route}/records/${encodeURIComponent(object)}/${encodeURIComponent(recordId)}/lock`,
      );
      return this.unwrapResponse<{ locked: boolean; lockSource?: 'record' | 'master' }>(res);
    },

    /**
     * Whether each of a page of records of one object is held by a locking
     * approval, in one request (`IApprovalService.getRecordLocks`): entry `i`
     * answers `recordIds[i]` with what {@link getRecordLock} answers for that
     * id, a record the caller cannot read (or that does not exist) as
     * `locked: null`. At most `APPROVAL_RECORD_LOCKS_MAX_RECORD_IDS` ids per
     * call, else 400; a deployment without the read answers 501.
     *
     * @deprecated Use `client.data.getRecordLocks(object, recordIds)`: each
     * entry answers for closed states and approvals alike and says which in
     * `lockReason`, where this answers for pending approval requests only. This
     * method answers as published until the next protocol major (20) removes it.
     */
    getRecordLocks: async (
      object: string,
      recordIds: readonly string[],
    ): Promise<{ records: Array<{ recordId: string; locked: boolean | null; lockSource?: 'record' | 'master' }> }> => {
      const route = this.getRoute('approvals');
      const res = await this.fetch(`${this.baseUrl}${route}/records/${encodeURIComponent(object)}/locks`, {
        method: 'POST',
        body: JSON.stringify({ recordIds: [...recordIds] }),
      });
      return this.unwrapResponse<{
        records: Array<{ recordId: string; locked: boolean | null; lockSource?: 'record' | 'master' }>;
      }>(res);
    },

    /**
     * Record an approve decision on a request. Finalises the request when the
     * node's behaviour is satisfied and resumes the owning flow run.
     */
    approve: async (requestId: string, decision?: { actorId?: string; comment?: string; attachments?: string[] }): Promise<ApprovalDecisionResult> => {
      const route = this.getRoute('approvals');
      const res = await this.fetch(`${this.baseUrl}${route}/requests/${encodeURIComponent(requestId)}/approve`, {
        method: 'POST',
        body: JSON.stringify({ actorId: decision?.actorId, comment: decision?.comment, attachments: decision?.attachments })
      });
      return this.unwrapResponse<ApprovalDecisionResult>(res);
    },

    /**
     * Record a reject decision on a request. Resumes the owning flow run down
     * the `reject` edge. A reject carries its reason: `comment` is required,
     * and a blank one is refused with `400 VALIDATION_ERROR`.
     */
    reject: async (requestId: string, decision: { actorId?: string; comment: string; attachments?: string[] }): Promise<ApprovalDecisionResult> => {
      const route = this.getRoute('approvals');
      const res = await this.fetch(`${this.baseUrl}${route}/requests/${encodeURIComponent(requestId)}/reject`, {
        method: 'POST',
        body: JSON.stringify({ actorId: decision?.actorId, comment: decision?.comment, attachments: decision?.attachments })
      });
      return this.unwrapResponse<ApprovalDecisionResult>(res);
    },

    /**
     * Hand a pending-approver slot to someone else (#1322 M2 — self-service
     * task delegation). `to` is the new approver; `from` defaults to the
     * caller. Records a `reassign` audit action and notifies the new approver.
     * (Standing out-of-office delegation is CRUD on `sys_approval_delegation`
     * via the generic data API, so it needs no dedicated helper here.)
     */
    reassign: async (
      requestId: string,
      input: { to: string; from?: string; actorId?: string; comment?: string },
    ): Promise<{ request: ApprovalRequestRow }> => {
      const route = this.getRoute('approvals');
      const res = await this.fetch(`${this.baseUrl}${route}/requests/${encodeURIComponent(requestId)}/reassign`, {
        method: 'POST',
        body: JSON.stringify({ to: input.to, from: input.from, actorId: input.actorId, comment: input.comment })
      });
      return this.unwrapResponse<{ request: ApprovalRequestRow }>(res);
    },

    /**
     * Recall (withdraw) a pending request. Submitter-only — the service
     * enforces access. (#3587 gap closure)
     */
    recall: async (requestId: string, opts?: { actorId?: string; comment?: string }): Promise<ApprovalRecallResult> => {
      const route = this.getRoute('approvals');
      const res = await this.fetch(`${this.baseUrl}${route}/requests/${encodeURIComponent(requestId)}/recall`, {
        method: 'POST',
        body: JSON.stringify({ actorId: opts?.actorId, comment: opts?.comment }),
      });
      return this.unwrapResponse<ApprovalRecallResult>(res);
    },

    /**
     * ADR-0044 send-back-for-revision: the request finalizes `returned` and
     * the flow run parks at a wait point. Pending-approver-only.
     */
    revise: async (requestId: string, opts?: { actorId?: string; comment?: string }): Promise<ApprovalSendBackResult> => {
      const route = this.getRoute('approvals');
      const res = await this.fetch(`${this.baseUrl}${route}/requests/${encodeURIComponent(requestId)}/revise`, {
        method: 'POST',
        body: JSON.stringify({ actorId: opts?.actorId, comment: opts?.comment }),
      });
      return this.unwrapResponse<ApprovalSendBackResult>(res);
    },

    /**
     * ADR-0044 resubmit-after-revision: re-enters the approval node.
     * Submitter-only. Returns the flow outcome (`resumed` / `autoRejected`).
     */
    resubmit: async (requestId: string, opts?: { actorId?: string; comment?: string }): Promise<ApprovalResubmitResult> => {
      const route = this.getRoute('approvals');
      const res = await this.fetch(`${this.baseUrl}${route}/requests/${encodeURIComponent(requestId)}/resubmit`, {
        method: 'POST',
        body: JSON.stringify({ actorId: opts?.actorId, comment: opts?.comment }),
      });
      return this.unwrapResponse<ApprovalResubmitResult>(res);
    },

    /** Nudge the pending approver(s); a thread interaction — the flow does not move. */
    remind: async (requestId: string, opts?: { actorId?: string; comment?: string }): Promise<{ request: ApprovalRequestRow; notified: number }> => {
      const route = this.getRoute('approvals');
      const res = await this.fetch(`${this.baseUrl}${route}/requests/${encodeURIComponent(requestId)}/remind`, {
        method: 'POST',
        body: JSON.stringify({ actorId: opts?.actorId, comment: opts?.comment }),
      });
      return this.unwrapResponse<{ request: ApprovalRequestRow; notified: number }>(res);
    },

    /** Ask the submitter for more information (thread interaction). */
    requestInfo: async (requestId: string, opts?: { actorId?: string; comment?: string }): Promise<{ request: ApprovalRequestRow }> => {
      const route = this.getRoute('approvals');
      const res = await this.fetch(`${this.baseUrl}${route}/requests/${encodeURIComponent(requestId)}/request-info`, {
        method: 'POST',
        body: JSON.stringify({ actorId: opts?.actorId, comment: opts?.comment }),
      });
      return this.unwrapResponse<{ request: ApprovalRequestRow }>(res);
    },

    /** Append a comment (optionally with attachments) to the request thread. */
    comment: async (requestId: string, opts: { comment: string; actorId?: string; attachments?: string[] }): Promise<{ request: ApprovalRequestRow }> => {
      const route = this.getRoute('approvals');
      const res = await this.fetch(`${this.baseUrl}${route}/requests/${encodeURIComponent(requestId)}/comment`, {
        method: 'POST',
        body: JSON.stringify({ actorId: opts.actorId, comment: opts.comment, attachments: opts.attachments }),
      });
      return this.unwrapResponse<{ request: ApprovalRequestRow }>(res);
    },

    /**
     * Audit trail (the immutable action log) for an approval request.
     */
    listActions: async (requestId: string): Promise<ApprovalActionRow[]> => {
      const route = this.getRoute('approvals');
      const res = await this.fetch(`${this.baseUrl}${route}/requests/${encodeURIComponent(requestId)}/actions`);
      const body = await this.unwrapResponse<{ data?: ApprovalActionRow[] } | ApprovalActionRow[]>(res);
      return Array.isArray(body) ? body : (body?.data ?? []);
    }
  };

  /**
   * [#30237, ADR-0148] The recycle bin, one object at a time, under the data
   * surface. A delete of a business record keeps it here until its retention
   * ends: `restore` writes an entry back, `purge` and `empty` remove entries
   * for good. Listing, purging and emptying need `manageRecycleBin` on the
   * object; restoring needs `allowRestoreOwnDeleted`, and `manageRecycleBin`
   * for an entry someone else deleted. `overview` (#39474) reads across every
   * object whose bin the caller manages; its acts stay per object.
   */
  recycleBin = {
    /**
     * One page across every object whose bin the caller manages, newest
     * first, with each object's entry count (`limit` 1 to 200, default 50).
     * `object` narrows the entries, never the counts.
     */
    overview: async (opts?: { limit?: number; offset?: number; object?: string }): Promise<RecycleBinOverviewPage> => {
        const route = this.getRoute('data');
        const params = new URLSearchParams();
        if (opts?.limit !== undefined) params.set('limit', String(opts.limit));
        if (opts?.offset !== undefined) params.set('offset', String(opts.offset));
        if (opts?.object !== undefined) params.set('object', opts.object);
        const qs = params.toString();
        const res = await this.fetch(`${this.baseUrl}${route}/recycle-bin${qs ? `?${qs}` : ''}`);
        return this.unwrapResponse<RecycleBinOverviewPage>(res);
    },

    /** One page of the object's entries, newest first (`limit` 1 to 200, default 50). */
    list: async (object: string, opts?: { limit?: number; offset?: number }): Promise<RecycleBinPage> => {
        const route = this.getRoute('data');
        const params = new URLSearchParams();
        if (opts?.limit !== undefined) params.set('limit', String(opts.limit));
        if (opts?.offset !== undefined) params.set('offset', String(opts.offset));
        const qs = params.toString();
        const res = await this.fetch(`${this.baseUrl}${route}/${encodeURIComponent(object)}/recycle-bin${qs ? `?${qs}` : ''}`);
        return this.unwrapResponse<RecycleBinPage>(res);
    },

    /**
     * Restore one entry: its records come back under their original ids. 409
     * names why an entry cannot come back (`RESTORE_UNIQUE_VALUE_TAKEN`,
     * `RESTORE_PARENT_PURGED`, `RESTORE_PARENT_IN_RECYCLE_BIN`,
     * `RESTORE_PACKAGE_UNINSTALLED`, or `RESTORE_APPROVAL_CANCELLED` when the
     * row was deleted mid-approval and the delete ended that approval, by
     * cancelling its pending request or, between two of its steps, marking it
     * abandoned: create the record again and submit it for approval).
     */
    restore: async (object: string, entryId: string): Promise<RecycleBinRestoreReport> => {
        const route = this.getRoute('data');
        const res = await this.fetch(
            `${this.baseUrl}${route}/${encodeURIComponent(object)}/recycle-bin/${encodeURIComponent(entryId)}/restore`,
            { method: 'POST' },
        );
        return this.unwrapResponse<RecycleBinRestoreReport>(res);
    },

    /** Purge one entry: its records can no longer be restored. */
    purge: async (object: string, entryId: string): Promise<{ object: string; entryId: string; purged: true }> => {
        const route = this.getRoute('data');
        const res = await this.fetch(
            `${this.baseUrl}${route}/${encodeURIComponent(object)}/recycle-bin/${encodeURIComponent(entryId)}`,
            { method: 'DELETE' },
        );
        return this.unwrapResponse<{ object: string; entryId: string; purged: true }>(res);
    },

    /** Empty the object's recycle bin: purge every entry the caller's organization holds. */
    empty: async (object: string): Promise<{ object: string; removed: number }> => {
        const route = this.getRoute('data');
        const res = await this.fetch(
            `${this.baseUrl}${route}/${encodeURIComponent(object)}/recycle-bin`,
            { method: 'DELETE' },
        );
        return this.unwrapResponse<{ object: string; removed: number }>(res);
    },
  };

  /**
   * Per-record sharing grants (#3587 gap closure)
   *
   * Manual (and rule-materialised) row-level access grants on a specific
   * record, served under the data surface. Every route 501s
   * [NOT_IMPLEMENTED] on deployments without the sharing service.
   */
  /**
   * [#40996] The owner's delete doors for the platform's tasks and notes:
   * `work.tasks.delete(id)` / `work.notes.delete(id)` remove ONE row the
   * caller owns, with no object `delete` grant (the data door refuses a member
   * that delete). Built in `./work-api`, which states each door's answers.
   */
  work: WorkApi = createWorkApi(this);

  /**
   * Comment threads across records. Served by `@objectstack/plugin-audit`
   * on both server shapes: on a self-hosted kernel from its own HTTP mount,
   * and on a hosted tenant kernel (no HTTP server of its own) through the
   * runtime dispatcher's `/comments` domain, which forwards the request to
   * the same registration. A hosted kernel composed without plugin-audit
   * answers `501 NOT_IMPLEMENTED`.
   */
  comments = {
    /**
     * The comment threads on the records a list filter selects —
     * `POST /api/v1/comments/threads/query`, declared by
     * `CommentThreadsQueryRequestSchema` / `CommentThreadsQueryResponseSchema`
     * (`@objectstack/spec/api`). One page of top-level comments on the records
     * of `request.object` that `request.filter` (the `GET /data/{object}`
     * filter syntax) selects and the caller may read, newest first, each with
     * its record's id and name, its reply count and its latest repliers.
     * Pass the answer's `nextCursor` back as `request.cursor` for the next
     * page. Unresolved threads only unless `showResolved`; only the caller's
     * own threads (started, replied in, mentioned in) when `onlyMine`. A
     * caller with no read on the object rejects with that read's refusal.
     */
    queryThreads: async (request: CommentThreadsQueryRequest): Promise<CommentThreadsQueryResponse> => {
        const res = await this.fetch(`${this.baseUrl}/api/v1/comments/threads/query`, {
            method: 'POST',
            body: JSON.stringify(request),
        });
        return this.unwrapResponse<CommentThreadsQueryResponse>(res);
    },
  };

  shares = {
    /** List the sharing grants on a record. */
    list: async (object: string, recordId: string): Promise<RecordShare[]> => {
        const route = this.getRoute('data');
        const res = await this.fetch(
            `${this.baseUrl}${route}/${encodeURIComponent(object)}/${encodeURIComponent(recordId)}/shares`,
        );
        const body = await this.unwrapResponse<{ data?: RecordShare[] } | RecordShare[]>(res);
        return Array.isArray(body) ? body : (body?.data ?? []);
    },

    /**
     * Grant a principal access to a record. 400 [VALIDATION_FAILED] on a
     * bad recipient/level combination.
     *
     * A share granted here is always a manual share, so `source` is `'manual'`
     * or absent and there is no `sourceId` option. The server refuses anything
     * else with 400 [VALIDATION_FAILED]; to share by rule, use
     * `shares.rules.save`.
     */
    grant: async (
        object: string,
        recordId: string,
        opts: {
            recipientType: string;
            recipientId: string;
            accessLevel: string;
            source?: 'manual';
            reason?: string;
        },
    ): Promise<RecordShare> => {
        const route = this.getRoute('data');
        const res = await this.fetch(
            `${this.baseUrl}${route}/${encodeURIComponent(object)}/${encodeURIComponent(recordId)}/shares`,
            { method: 'POST', body: JSON.stringify(opts) },
        );
        return this.unwrapResponse<RecordShare>(res);
    },

    /** Revoke a share by its id. */
    revoke: async (object: string, recordId: string, shareId: string): Promise<{ deleted: boolean }> => {
        const route = this.getRoute('data');
        const res = await this.fetch(
            `${this.baseUrl}${route}/${encodeURIComponent(object)}/${encodeURIComponent(recordId)}/shares/${encodeURIComponent(shareId)}`,
            { method: 'DELETE' },
        );
        if (res.status === 204) return { deleted: true };
        return this.unwrapResponse<{ deleted: boolean }>(res);
    },

    /**
     * Tenant-wide sharing RULES (M10.17) — criteria-based grants that
     * materialise into per-record shares. Top-of-surface admin routes
     * (`/api/v1/sharing/rules`), distinct from the per-record grants above.
     */
    rules: {
        /** List sharing rules, optionally by object / active-only. */
        list: async (opts?: { object?: string; activeOnly?: boolean }): Promise<SharingRuleRow[]> => {
            const params = new URLSearchParams();
            if (opts?.object) params.set('object', opts.object);
            if (opts?.activeOnly !== undefined) params.set('activeOnly', String(opts.activeOnly));
            const qs = params.toString();
            const res = await this.fetch(`${this.baseUrl}/api/v1/sharing/rules${qs ? `?${qs}` : ''}`);
            const body = await this.unwrapResponse<{ data?: SharingRuleRow[] } | SharingRuleRow[]>(res);
            return Array.isArray(body) ? body : (body?.data ?? []);
        },

        /** Create or upsert a sharing rule. 400 [VALIDATION_FAILED] on a bad definition. */
        save: async (rule: {
            name: string;
            object: string;
            criteria?: any;
            recipientType?: string;
            recipientId?: string;
            /** With `recipientType: 'field'`: the field holds a business unit, and the rule reaches this far below it. */
            expandAs?: SharingRuleExpandAs;
            /** With `recipientType: 'position'` only: share each record within the company it belongs to. */
            withinRecordCompany?: boolean;
            accessLevel?: string;
            label?: string;
            description?: string;
            active?: boolean;
        }): Promise<SharingRuleRow> => {
            const res = await this.fetch(`${this.baseUrl}/api/v1/sharing/rules`, {
                method: 'POST',
                body: JSON.stringify(rule),
            });
            return this.unwrapResponse<SharingRuleRow>(res);
        },

        /** Get a sharing rule by id or name. 404 [RULE_NOT_FOUND] when absent. */
        get: async (idOrName: string): Promise<SharingRuleRow> => {
            const res = await this.fetch(`${this.baseUrl}/api/v1/sharing/rules/${encodeURIComponent(idOrName)}`);
            return this.unwrapResponse<SharingRuleRow>(res);
        },

        /** Delete a sharing rule; its materialised grants cascade. */
        delete: async (idOrName: string): Promise<{ deleted: boolean }> => {
            const res = await this.fetch(`${this.baseUrl}/api/v1/sharing/rules/${encodeURIComponent(idOrName)}`, {
                method: 'DELETE',
            });
            if (res.status === 204) return { deleted: true };
            return this.unwrapResponse<{ deleted: boolean }>(res);
        },

        /** Re-evaluate a rule against current data and reconcile its grants. */
        evaluate: async (idOrName: string): Promise<SharingRuleEvaluationResult> => {
            const res = await this.fetch(`${this.baseUrl}/api/v1/sharing/rules/${encodeURIComponent(idOrName)}/evaluate`, {
                method: 'POST',
                body: JSON.stringify({}),
            });
            return this.unwrapResponse<SharingRuleEvaluationResult>(res);
        },
    },
  };

  /**
   * Global cross-object search (M10.5): one query across every searchable
   * object the caller can read. 501s on kernels without `searchAll`.
   * (#3587 gap closure)
   *
   * [#11924] Bound to `SearchAllResponse` (`@objectstack/spec/api`), the
   * contract #8140 had to leave missing: the route answers the whole body
   * BARE, relaying `searchAll`'s `{ query, hits, pages, totalObjects,
   * totalHits, truncated }` verbatim (#13216 added `pages` — published-page
   * hits on an unscoped sweep), and conformance coverage on both the producer
   * and the mount is what entitles the declaration (#3877).
   * ⚠️ `SearchResult` (`@objectstack/spec/contracts`) is STILL the near-miss
   * trap: it types the per-object `ISearchService.search`, whose `hits` carry
   * `score`/`document`, not this route's `object`/`title`/`snippet`/`record`.
   * `return-type-precision.test.ts` pins the mismatch.
   */
  search = async (
      q: string,
      opts?: { objects?: string[]; limit?: number; perObject?: number },
  ): Promise<SearchAllResponse> => {
      const params = new URLSearchParams();
      params.set('q', q);
      if (opts?.objects?.length) params.set('objects', opts.objects.join(','));
      if (opts?.limit !== undefined) params.set('limit', String(opts.limit));
      if (opts?.perObject !== undefined) params.set('perObject', String(opts.perObject));
      const res = await this.fetch(`${this.baseUrl}/api/v1/search?${params.toString()}`);
      return this.unwrapResponse<SearchAllResponse>(res);
  };

  // The former `reports` namespace (saved-report definitions, runs and
  // e-mail schedules) was retired with its server routes in #20102 — the
  // saved-report stack had no consumer. A report is `report` metadata, read
  // through `meta.*` and run through `analytics.*`; a saved ad-hoc object
  // query is a ListView.

  // The former `views` CRUD namespace was removed in #3612 — no server
  // surface mounts /ui/views (both surfaces serve only /ui/view/:object…).
  // View definitions are metadata: read and save them via `meta.*`.

  /**
   * Notification Services
   *
   * The device methods (`registerDevice` / `unregisterDevice`) returned with
   * the server's device registry (ADR-0012 §6), and their route-ledger rows
   * (`runtime/src/route-ledger.ts`) keep them honest. The preference methods
   * removed in #3612 stay gone: no server route serves
   * `/notifications/preferences`.
   */
  notifications = {
    /**
     * List notifications for the current user.
     *
     * Returns the newest `limit` notifications — a WINDOW, not a page. The
     * `cursor` parameter was removed in protocol 17 (commit 90bbf2510): it was appended to
     * the query string here and read by nothing on the server, so a caller
     * paginating by it re-read the first window forever. Omit `limit` to take
     * the server's window (the platform inbox answers 50, clamped to 1..200);
     * raise it to see further back. There is no continuation token.
     */
    list: async (options?: { read?: boolean; type?: string; limit?: number }): Promise<ListNotificationsResponse> => {
      const route = this.getRoute('notifications');
      const params = new URLSearchParams();
      if (options?.read !== undefined) params.set('read', String(options.read));
      if (options?.type) params.set('type', options.type);
      if (options?.limit !== undefined) params.set('limit', String(options.limit));
      const qs = params.toString();
      const res = await this.fetch(`${this.baseUrl}${route}${qs ? `?${qs}` : ''}`);
      return this.unwrapResponse<ListNotificationsResponse>(res);
    },

    /**
     * Mark specific notifications as read
     */
    markRead: async (ids: string[]): Promise<MarkNotificationsReadResponse> => {
      const route = this.getRoute('notifications');
      const res = await this.fetch(`${this.baseUrl}${route}/read`, {
        method: 'POST',
        body: JSON.stringify({ ids })
      });
      return this.unwrapResponse<MarkNotificationsReadResponse>(res);
    },

    /**
     * Mark all notifications as read
     */
    markAllRead: async (): Promise<MarkAllNotificationsReadResponse> => {
      const route = this.getRoute('notifications');
      const res = await this.fetch(`${this.baseUrl}${route}/read/all`, {
        method: 'POST'
      });
      return this.unwrapResponse<MarkAllNotificationsReadResponse>(res);
    },

    /**
     * Register or refresh this user's push device (`POST /notifications/devices`).
     *
     * Send the `deviceId` the server answered on every later registration:
     * re-registering it refreshes that device (token, vendor, app, locale)
     * instead of adding another. Without one the server mints an id and
     * answers it. `vendor` may be omitted for `ios` (apns) and `android`
     * (fcm); a `web` registration names it.
     */
    registerDevice: async (request: RegisterDeviceRequest): Promise<RegisterDeviceResponse> => {
      const route = this.getRoute('notifications');
      const res = await this.fetch(`${this.baseUrl}${route}/devices`, {
        method: 'POST',
        body: JSON.stringify(request)
      });
      return this.unwrapResponse<RegisterDeviceResponse>(res);
    },

    /**
     * Unregister one of this user's push devices
     * (`DELETE /notifications/devices/:deviceId`), on sign-out or account
     * switch. A device id this user does not hold answers 404 `NOT_FOUND`.
     */
    unregisterDevice: async (deviceId: string): Promise<UnregisterDeviceResponse> => {
      const route = this.getRoute('notifications');
      const res = await this.fetch(`${this.baseUrl}${route}/devices/${encodeURIComponent(deviceId)}`, {
        method: 'DELETE'
      });
      return this.unwrapResponse<UnregisterDeviceResponse>(res);
    }
  };

  /**
   * AI Services — the surface `service-ai` really mounts (#3718).
   *
   * ## What this namespace is, and what it replaced
   *
   * Until v17 `client.ai` held `nlq`, `suggest` and `insights`, building
   * `/api/v1/ai/{nlq,suggest,insights}`. **No repo has ever mounted those
   * paths**; every call 404ed from the first release that shipped them. They
   * were deleted rather than implemented, because the AI service that was
   * actually built serves a different surface entirely — the two sets were
   * disjoint. The methods below are that surface: `POST /ai/chat` (JSON or
   * streaming), `POST /ai/complete`, `GET /ai/models`, and the six
   * `/ai/conversations` routes.
   *
   * ## Where the server lives
   *
   * `service-ai` is a **Cloud/EE package in the `cloud` repo**. This repo's
   * dispatcher only proxies `/api/v1/ai/**` to whatever `buildAIRoutes()`
   * mounted. When the service is absent (the open-source default) those
   * routes are still mounted, so a request reaches a handler with nothing
   * behind it and the answer is **501**, not 404 — 404 would mean the path
   * does not exist, which for `/ai/*` is false.
   *
   * Two arms are narrower than that, and a caller branching on status needs
   * both:
   *
   * - An **anonymous** caller is refused **401** first. The 501 and the
   *   `/ai/agents` courtesy below are both capability disclosures, and
   *   neither is owed to a caller who has not authenticated.
   * - **`GET /ai/agents` answers `200`** with an empty list (`{ agents: [] }`
   *   under the envelope's `data`), not 501. It is a deliberate courtesy: a
   *   console polls it on every navigation to decide whether to show AI
   *   affordances, and an empty catalog conveys "no AI service here" without
   *   looking like a fault.
   *
   * The 501 body is not a local string — it comes from the shared
   * `serviceUnavailableMessage`, the same sentence `discovery.services.ai`
   * reports for the slot, so the two cannot drift into naming different
   * remedies. Treat every method here as plugin-provided and check
   * `discovery.services` first.
   *
   * That split is also why the guard for these URLs lives on the other side of
   * the repo boundary: `cloud`'s `packages/service-ai/src/ai-route-ledger.ts`
   * enumerates the table `buildAIRoutes()` returns and drives this namespace
   * against it, so a method here that stops resolving fails a test there.
   *
   * ## Chat, and `useChat`
   *
   * `useChat()` from `@ai-sdk/react` remains the right client for a React chat
   * UI — it speaks the same UI Message Stream Protocol {@link chatStream}
   * parses, and it owns message state. These methods exist for everything that
   * is not a React component: server-side callers, jobs, CLIs, tests.
   */
  ai = {
    /**
     * Chat completion, returned as JSON.
     *
     * Sends `stream: false` — the endpoint streams by default, so the flag is
     * forced here rather than left to the caller. Tools are resolved
     * server-side before the reply comes back, and the turn is persisted to
     * `conversationId` (auto-created and echoed back when omitted).
     */
    chat: async (request: AiChatRequest): Promise<AiChatResponse> => {
      const route = this.getRoute('ai');
      const res = await this.fetch(`${this.baseUrl}${route}/chat`, {
        method: 'POST',
        body: JSON.stringify({ ...request, stream: false }),
      });
      return this.unwrapResponse<AiChatResponse>(res);
    },

    /**
     * Chat completion as a stream of {@link AiStreamChunk} frames (the Vercel
     * UI Message Stream Protocol).
     *
     * Returns a promise for an async iterable rather than being an async
     * generator itself, so the request is issued — and an HTTP error thrown —
     * when you call it, not when you first iterate.
     *
     * ```ts
     * for await (const frame of await client.ai.chatStream({ messages })) {
     *   if (frame.type === 'text-delta') process.stdout.write(frame.delta);
     * }
     * ```
     */
    chatStream: async (request: AiChatRequest): Promise<AsyncIterable<AiStreamChunk>> => {
      const route = this.getRoute('ai');
      const res = await this.fetch(`${this.baseUrl}${route}/chat`, {
        method: 'POST',
        headers: { 'Accept': 'text/event-stream' },
        body: JSON.stringify({ ...request, stream: true }),
      });
      return parseEventStream(res);
    },

    /** Single-shot text completion. */
    complete: async (request: AiCompleteRequest): Promise<AiChatResponse> => {
      const route = this.getRoute('ai');
      const res = await this.fetch(`${this.baseUrl}${route}/complete`, {
        method: 'POST',
        body: JSON.stringify(request),
      });
      return this.unwrapResponse<AiChatResponse>(res);
    },

    /**
     * Models this system offers in the chat model picker (cloud ADR-0028) —
     * plan-filtered, with the default flagged. Populate a model picker from
     * this rather than hard-coding ids.
     */
    models: async (): Promise<AiModelsResponse> => {
      const route = this.getRoute('ai');
      const res = await this.fetch(`${this.baseUrl}${route}/models`);
      return this.unwrapResponse<AiModelsResponse>(res);
    },

    /**
     * Persistent conversations.
     *
     * Every route is scoped to the authenticated user server-side: `create`
     * binds the conversation to the caller and the rest 403 on someone else's.
     * `userId` in a request body is ignored — it is not a way to act for
     * another user.
     */
    conversations: {
      /**
       * Create a conversation. `packageId` names the app it is started in
       * (`CreateAiConversationRequestSchema.packageId`): the server records it
       * only when it ships an app the caller can see and otherwise drops it
       * without an error, so read the returned row's `packageId` to know.
       */
      create: async (request?: CreateAiConversationRequest): Promise<AiConversation> => {
        const route = this.getRoute('ai');
        const res = await this.fetch(`${this.baseUrl}${route}/conversations`, {
          method: 'POST',
          body: JSON.stringify(request ?? {}),
        });
        return this.unwrapResponse<AiConversation>(res);
      },

      /**
       * List the caller's conversations, newest first. `packageId` lists only
       * those started in that app (`ListAiConversationsRequestSchema.packageId`);
       * each row carries the app it was started in, absent when none.
       */
      list: async (options?: ListAiConversationsRequest): Promise<AiConversation[]> => {
        const route = this.getRoute('ai');
        const params = new URLSearchParams();
        if (options?.agentId) params.set('agentId', options.agentId);
        if (options?.limit !== undefined) params.set('limit', String(options.limit));
        if (options?.cursor) params.set('cursor', options.cursor);
        if (options?.packageId) params.set('packageId', options.packageId);
        const qs = params.toString();
        const res = await this.fetch(`${this.baseUrl}${route}/conversations${qs ? `?${qs}` : ''}`);
        const body = await this.unwrapResponse<ListAiConversationsResponse>(res);
        return body?.conversations ?? [];
      },

      /** Get one conversation with its full message history. */
      get: async (id: string): Promise<AiConversation> => {
        const route = this.getRoute('ai');
        const res = await this.fetch(`${this.baseUrl}${route}/conversations/${encodeURIComponent(id)}`);
        return this.unwrapResponse<AiConversation>(res);
      },

      /** Update mutable fields. At least one of `title` / `metadata` is required. */
      update: async (id: string, patch: UpdateAiConversationRequest): Promise<AiConversation> => {
        const route = this.getRoute('ai');
        const res = await this.fetch(`${this.baseUrl}${route}/conversations/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: JSON.stringify(patch),
        });
        return this.unwrapResponse<AiConversation>(res);
      },

      /** Delete a conversation and its messages. */
      delete: async (id: string): Promise<{ deleted: boolean }> => {
        const route = this.getRoute('ai');
        const res = await this.fetch(`${this.baseUrl}${route}/conversations/${encodeURIComponent(id)}`, {
          method: 'DELETE',
        });
        if (res.status === 204) return { deleted: true };
        return this.unwrapResponse<{ deleted: boolean }>(res);
      },

      /** Append a message; returns the updated conversation. */
      addMessage: async (id: string, message: AiMessage): Promise<AiConversation> => {
        const route = this.getRoute('ai');
        const res = await this.fetch(`${this.baseUrl}${route}/conversations/${encodeURIComponent(id)}/messages`, {
          method: 'POST',
          body: JSON.stringify(message),
        });
        return this.unwrapResponse<AiConversation>(res);
      },
    },

    /**
     * Named agents.
     *
     * These are the only SDK methods that reach an agent. `POST /ai/chat`
     * (`ai.chat` / `ai.chatStream`) is a raw chat plane that resolves no agent
     * at all — it loads none, so nothing about that call is scoped by an
     * agent's skills. Read it as agent-less, never as "the environment's
     * default agent". Both routes have been mounted since long before this
     * namespace existed — `objectui` hand-built their URLs in five places
     * because the SDK offered nothing to call (#3718).
     */
    agents: {
      /**
       * Agents the CALLER may chat with — the route filters by the caller's
       * permissions (ADR-0049), so an empty list is a legitimate answer for a
       * seat-less user rather than an error to retry.
       *
       * The `.agents` read below survived #4053 unchanged, and that is the
       * conclusion rather than an oversight. `AiAgentsResponseSchema` moved
       * under the envelope's `data` as a RELOCATION (#3843's precedent), so
       * `unwrapResponse` hands back `{ agents }` from an enveloped producer and
       * the same object from a pre-conversion one. Had the route flattened to
       * `data: [...]` (#3983's precedent) this line would read `undefined` and
       * answer `[]` — an empty catalog, which is what the console reads as "this
       * caller has no AI", so the regression would have been invisible.
       * `ai-agents-envelope.test.ts` pins both readings.
       */
      list: async (): Promise<AiAgentSummary[]> => {
        const route = this.getRoute('ai');
        const res = await this.fetch(`${this.baseUrl}${route}/agents`);
        const body = await this.unwrapResponse<AiAgentsResponse>(res);
        return body?.agents ?? [];
      },

      /**
       * Chat with a named agent, returned as JSON.
       *
       * Sends `stream: false` for the same reason `ai.chat` does — the route
       * streams by default, so the flag is forced here rather than left to the
       * caller to remember.
       */
      chat: async (agentName: string, request: AiAgentChatRequest): Promise<AiChatResponse> => {
        const route = this.getRoute('ai');
        const res = await this.fetch(`${this.baseUrl}${route}/agents/${encodeURIComponent(agentName)}/chat`, {
          method: 'POST',
          body: JSON.stringify({ ...request, stream: false }),
        });
        return this.unwrapResponse<AiChatResponse>(res);
      },

      /**
       * The streaming twin of {@link chat} — same route, streaming mode, the
       * Vercel UI Message Stream frames. Mirrors `ai.chat` / `ai.chatStream`
       * rather than introducing a third shape for the same endpoint.
       */
      chatStream: async (agentName: string, request: AiAgentChatRequest): Promise<AsyncIterable<AiStreamChunk>> => {
        const route = this.getRoute('ai');
        const res = await this.fetch(`${this.baseUrl}${route}/agents/${encodeURIComponent(agentName)}/chat`, {
          method: 'POST',
          headers: { 'Accept': 'text/event-stream' },
          body: JSON.stringify({ ...request, stream: true }),
        });
        return parseEventStream(res);
      },
    },

    /**
     * The human-in-the-loop approval queue.
     *
     * When a tool call needs a human decision the turn parks an action here
     * instead of executing it. An app embedding the chat has to render and
     * resolve that queue; until now it had to hand-build these four URLs.
     *
     * Reads and decisions are separately permissioned server-side (`ai:read`
     * vs `ai:approve`), so a caller that can list the queue may still be
     * refused on approve — handle the 403, do not assume one implies the other.
     *
     * Deciding (approve or reject) is the person's own act: only the person
     * the call ran as decides their item, and only on their signed-in session
     * to the app. Another user's `ai:approve` does not decide it; a client on
     * an API key or token (even the person's own) can list and get, never
     * decide; an AI identity is refused too.
     */
    pendingActions: {
      /** Queued actions, newest first. */
      list: async (options?: ListAiPendingActionsRequest): Promise<AiPendingAction[]> => {
        const route = this.getRoute('ai');
        const params = new URLSearchParams();
        if (options?.status) params.set('status', options.status);
        if (options?.conversationId) params.set('conversationId', options.conversationId);
        if (options?.limit !== undefined) params.set('limit', String(options.limit));
        const qs = params.toString();
        const res = await this.fetch(`${this.baseUrl}${route}/pending-actions${qs ? `?${qs}` : ''}`);
        const body = await this.unwrapResponse<ListAiPendingActionsResponse>(res);
        return body?.items ?? [];
      },

      /** One queued action. 404s when the id is unknown. */
      get: async (id: string): Promise<AiPendingAction> => {
        const route = this.getRoute('ai');
        const res = await this.fetch(`${this.baseUrl}${route}/pending-actions/${encodeURIComponent(id)}`);
        return this.unwrapResponse<AiPendingAction>(res);
      },

      /**
       * Approve AND execute.
       *
       * Resolves with `executed` or `held`; CHECK THE RETURNED `status`, because
       * `held` means nothing was written yet (a host policy holds the write for
       * an approval outside the conversation).
       *
       * A call that fails after approval REJECTS, like any failed request: the
       * error carries the execution's own `code`, `httpStatus` (a refused write
       * `4xx`, a crash `5xx`) and message, and `err.details.pendingAction`
       * (`{ id, status: 'failed', … }`) says the approval is spent: the item is
       * `failed` and approving it again does not run it again. A refusal that
       * decided nothing (another person, an API key, a lapsed item) carries no
       * `pendingAction`.
       *
       * Only the person the call ran as approves, on their own signed-in
       * session; an API key, a token or an AI identity is refused.
       */
      approve: async (id: string): Promise<ApproveAiPendingActionResponse> => {
        const route = this.getRoute('ai');
        const res = await this.fetch(`${this.baseUrl}${route}/pending-actions/${encodeURIComponent(id)}/approve`, {
          method: 'POST',
          body: JSON.stringify({}),
        });
        return this.unwrapResponse<ApproveAiPendingActionResponse>(res);
      },

      /**
       * Reject with an optional reason. Executes nothing. Only the person the
       * call ran as rejects, on their own signed-in session; an API key, a
       * token or an AI identity is refused.
       */
      reject: async (id: string, reason?: string): Promise<RejectAiPendingActionResponse> => {
        const route = this.getRoute('ai');
        const res = await this.fetch(`${this.baseUrl}${route}/pending-actions/${encodeURIComponent(id)}/reject`, {
          method: 'POST',
          body: JSON.stringify(reason === undefined ? {} : { reason }),
        });
        return this.unwrapResponse<RejectAiPendingActionResponse>(res);
      },
    },

    /**
     * Saved questions: a question the caller keeps to run again later, typed
     * in or saved from one of their answers.
     *
     * Every type here is a `@objectstack/spec/api` shape from `ai-answer.zod.ts`,
     * and each method resolves to the route's `data` payload once
     * `unwrapResponse` strips the `{ success: true, data }` envelope. A failure
     * throws the shared transport error: `err.code` is the route's
     * `AiSavedQuestionErrorCode`, `err.httpStatus` the status.
     *
     * Every route is the caller's own: a saved question that is not the
     * caller's answers 404 RESOURCE_NOT_FOUND.
     */
    savedQuestions: {
      /** The caller's saved questions in the session's organization, newest first, at most 200. */
      list: async (): Promise<ListAiSavedQuestionsResponse> => {
        const route = this.getRoute('ai');
        const res = await this.fetch(`${this.baseUrl}${route}/saved-questions`);
        return this.unwrapResponse<ListAiSavedQuestionsResponse>(res);
      },

      /**
       * Save a typed question (`question`), or one of the caller's answers
       * (`conversationId` with `turnId`, and optionally `toolCallId`). Saved
       * from an answer, the server reads the query off the stored turn.
       */
      create: async (request: CreateAiSavedQuestionRequest): Promise<CreateAiSavedQuestionResponse> => {
        const route = this.getRoute('ai');
        const res = await this.fetch(`${this.baseUrl}${route}/saved-questions`, {
          method: 'POST',
          body: JSON.stringify(request),
        });
        return this.unwrapResponse<CreateAiSavedQuestionResponse>(res);
      },

      /** Delete a saved question. The route answers 204 with no body. */
      delete: async (id: string): Promise<void> => {
        const route = this.getRoute('ai');
        await this.fetch(`${this.baseUrl}${route}/saved-questions/${encodeURIComponent(id)}`, {
          method: 'DELETE',
        });
      },

      /**
       * Run a saved question's stored query again, as the caller and under
       * their current permissions. Nothing is stored. A question saved without
       * a query answers 409 RESOURCE_CONFLICT (`saved_question_has_no_query`).
       */
      run: async (id: string): Promise<RunAiSavedQuestionResponse> => {
        const route = this.getRoute('ai');
        const res = await this.fetch(`${this.baseUrl}${route}/saved-questions/${encodeURIComponent(id)}/run`, {
          method: 'POST',
        });
        return this.unwrapResponse<RunAiSavedQuestionResponse>(res);
      },
    },

    /**
     * One answer of a conversation, addressed by the conversation id and the
     * turn id: turn it into an artifact, or rate it.
     *
     * Typed from the same `ai-answer.zod.ts` shapes as {@link savedQuestions},
     * and resolving to the `data` payload the same way. A conversation that is
     * not the caller's answers 403 PERMISSION_DENIED.
     */
    answers: {
      /**
       * Turn an answer into a list view, a report draft or a one-widget
       * dashboard draft. The server builds it from the stored turn's query,
       * never from the request body; `report` and `widget` need the
       * manage_metadata capability and publish nothing. Narrow the answer on
       * its `kind`.
       */
      createArtifact: async (
        conversationId: string,
        turnId: string,
        request: CreateAiAnswerArtifactRequest,
      ): Promise<CreateAiAnswerArtifactResponse> => {
        const route = this.getRoute('ai');
        const res = await this.fetch(
          `${this.baseUrl}${route}/conversations/${encodeURIComponent(conversationId)}/turns/${encodeURIComponent(turnId)}/artifact`,
          { method: 'POST', body: JSON.stringify(request) },
        );
        return this.unwrapResponse<CreateAiAnswerArtifactResponse>(res);
      },

      /** The caller's rating of an answer; `feedback` is null when unrated. */
      getFeedback: async (conversationId: string, turnId: string): Promise<GetAiAnswerFeedbackResponse> => {
        const route = this.getRoute('ai');
        const res = await this.fetch(
          `${this.baseUrl}${route}/conversations/${encodeURIComponent(conversationId)}/turns/${encodeURIComponent(turnId)}/feedback`,
        );
        return this.unwrapResponse<GetAiAnswerFeedbackResponse>(res);
      },

      /** Rate an answer, or change its rating. */
      setFeedback: async (
        conversationId: string,
        turnId: string,
        request: SetAiAnswerFeedbackRequest,
      ): Promise<SetAiAnswerFeedbackResponse> => {
        const route = this.getRoute('ai');
        const res = await this.fetch(
          `${this.baseUrl}${route}/conversations/${encodeURIComponent(conversationId)}/turns/${encodeURIComponent(turnId)}/feedback`,
          { method: 'POST', body: JSON.stringify(request) },
        );
        return this.unwrapResponse<SetAiAnswerFeedbackResponse>(res);
      },

      /** Clear the caller's rating. The route answers 204 with no body, also when there was no rating. */
      deleteFeedback: async (conversationId: string, turnId: string): Promise<void> => {
        const route = this.getRoute('ai');
        await this.fetch(
          `${this.baseUrl}${route}/conversations/${encodeURIComponent(conversationId)}/turns/${encodeURIComponent(turnId)}/feedback`,
          { method: 'DELETE' },
        );
      },
    },
  };

  /**
   * Internationalization Services
   */
  i18n = {
    /**
     * Get available locales
     */
    getLocales: async (): Promise<GetLocalesResponse> => {
      const route = this.getRoute('i18n');
      const res = await this.fetch(`${this.baseUrl}${route}/locales`);
      return this.unwrapResponse<GetLocalesResponse>(res);
    },

    /**
     * Get translations for a locale.
     *
     * Speaks the path-param dialect (`/translations/:locale`) — the shape
     * `plugin-rest-api.zod.ts` declares and the ONLY shape any serving surface
     * mounts (the runtime HTTP dispatcher's `/i18n` domain; service-i18n's own
     * routes were retired by #23347).
     * The `?locale=` query form this used to send matched no route anywhere
     * and 404'd on the wire; the dispatcher's domain body accepts it, but
     * nothing ever routes a bare `/translations` to that body (#3636).
     *
     * Returns the locale's full bundle. The `options.namespace` / `options.keys`
     * this used to accept rode the query string to a server that read neither,
     * so the filter silently did nothing — trimmed with the request schema's
     * fields in #3676.
     */
    getTranslations: async (locale: string): Promise<GetTranslationsResponse> => {
      const route = this.getRoute('i18n');
      const res = await this.fetch(
        `${this.baseUrl}${route}/translations/${encodeURIComponent(locale)}`,
      );
      return this.unwrapResponse<GetTranslationsResponse>(res);
    },

    /**
     * Get translated field labels for an object.
     *
     * Both the object and the locale ride the path (`/labels/:object/:locale`)
     * — same reason as `getTranslations` above: the `?locale=` form could
     * never match the two-path-param mount (#3636).
     */
    getFieldLabels: async (object: string, locale: string): Promise<GetFieldLabelsResponse> => {
      const route = this.getRoute('i18n');
      const res = await this.fetch(
        `${this.baseUrl}${route}/labels/${encodeURIComponent(object)}/${encodeURIComponent(locale)}`,
      );
      return this.unwrapResponse<GetFieldLabelsResponse>(res);
    }
  };

  /**
   * Data Operations
   */
  data = {
    /**
     * Advanced Query using ObjectStack Query Protocol
     * Supports both simplified options and full AST
     */
    query: async <T = any>(object: string, query: Partial<QueryAST>): Promise<PaginatedResult<T>> => {
      const route = this.getRoute('data');
      // POST for complex query to avoid URL length limits and allow clean JSON AST
      // Convention: POST /api/v1/data/:object/query
      const res = await this.fetch(`${this.baseUrl}${route}/${object}/query`, {
        method: 'POST',
        body: JSON.stringify(query)
      });
      return this.unwrapResponse<PaginatedResult<T>>(res);
    },

    /**
     * @deprecated Use `data.query()` with standard QueryAST parameters instead.
     * This method uses legacy parameter names. Internally adapts to HTTP GET params.
     */
    find: async <T = any>(object: string, options: QueryOptions | QueryOptionsV2 = {}): Promise<PaginatedResult<T>> => {
        const route = this.getRoute('data');
        const queryParams = new URLSearchParams();

        // ── Normalize V2 canonical options → HTTP transport params ───
        // Detect V2 options by presence of canonical-only keys. The predicate
        // is derived from QueryOptionsV2 itself and SHARED with the copy of
        // this method on ScopedEnvironmentClient — see QUERY_OPTIONS_V2_ONLY_KEYS
        // for why an inline hand-written key list is not allowed here (#6322).
        const v2 = options as QueryOptionsV2;
        const normalizedOptions: QueryOptions = {} as QueryOptions;
        let expandParam: string | undefined;
        if (isCanonicalQueryOptions(options)) {
            // V2 canonical options detected — map to legacy HTTP transport keys
            if (v2.where) normalizedOptions.filter = v2.where as any;
            if (v2.fields) normalizedOptions.select = v2.fields;
            if (v2.orderBy) normalizedOptions.sort = v2.orderBy as any;
            if (v2.limit != null) normalizedOptions.top = v2.limit;
            if (v2.offset != null) normalizedOptions.skip = v2.offset;
            // `expand` has no legacy QueryOptions counterpart to normalize INTO
            // (QueryOptions never had `populate`), so it goes straight to its
            // own transport param below.
            expandParam = canonicalExpandParam(v2.expand);
            if (v2.aggregations) normalizedOptions.aggregations = v2.aggregations;
            if (v2.groupBy) normalizedOptions.groupBy = v2.groupBy;
        } else {
            // Legacy QueryOptions — pass through as-is
            Object.assign(normalizedOptions, options);
        }

        // 1. Handle Pagination
        //
        // [#6485] PRESENCE, not truthiness — the same test the canonical
        // normalizer directly above already applies (`if (v2.limit != null)`).
        // Emitting on truthiness made `0` survive the normalizer and then be
        // discarded here, so `find('task', { limit: 0 })` reached the server
        // with no `top` param. The GET list route has no default page size, so
        // an absent `top` returns the ENTIRE match set: the caller who asked
        // for no records got every record, under a 200 with no warning.
        // `top=0` is honoured end to end — the protocol normalizer folds it to
        // `limit: 0` and forwards it, and `SqlDriver.find` paginates on
        // presence too, so the statement carries `LIMIT 0` and answers empty.
        // `skip=0` is a consistency change only: it already equals the
        // server's default, so the request means the same either way — but one
        // emitter must not hold two rules for one pair.
        // Mirrored verbatim in `ScopedEnvironmentClient.data.find`.
        if (normalizedOptions.top != null) queryParams.set('top', normalizedOptions.top.toString());
        if (normalizedOptions.skip != null) queryParams.set('skip', normalizedOptions.skip.toString());

        // 2. Handle Sort
        if (normalizedOptions.sort) {
            // Check if it's AST 
            if (Array.isArray(normalizedOptions.sort) && typeof normalizedOptions.sort[0] === 'object') {
                 queryParams.set('sort', JSON.stringify(normalizedOptions.sort));
            } else {
                 const sortVal = Array.isArray(normalizedOptions.sort) ? normalizedOptions.sort.join(',') : normalizedOptions.sort;
                 queryParams.set('sort', sortVal as string);
            }
        }
        
        // 3. Handle Select — a projection naming no field is refused here,
        // never dropped (see projectionSelectParam).
        if (normalizedOptions.select) {
            queryParams.set('select', projectionSelectParam(normalizedOptions.select));
        }

        // 4. Handle Filters (Simple vs AST)
        // Canonical HTTP param name: `filter` (singular). `filters` (plural) is accepted
        // for backward compatibility but `filter` is the standard going forward.
        const filterValue = normalizedOptions.filter ?? normalizedOptions.filters;
        if (filterValue) {
             // Detect AST filter format vs simple key-value map. AST filters use an array structure
             // with [field, operator, value] or [logicOp, ...nodes] shape (see isFilterAST from spec).
             // For complex filter expressions, use .query() which builds a proper QueryAST.
             if (this.isFilterAST(filterValue) || Array.isArray(filterValue)) {
                 // AST or any array → serialize as JSON in `filter` param
                 queryParams.set('filter', JSON.stringify(filterValue));
             } else if (typeof filterValue === 'object' && filterValue !== null) {
                 // Plain key-value map → append each as individual query params
                 Object.entries(filterValue as Record<string, unknown>).forEach(([k, v]) => {
                     if (v !== undefined && v !== null) {
                        queryParams.append(k, String(v));
                     }
                 });
             }
        }
        
        // 5. Handle Aggregations & GroupBy (Pass through as JSON if present)
        if (normalizedOptions.aggregations) {
            queryParams.set('aggregations', JSON.stringify(normalizedOptions.aggregations));
        }
        if (normalizedOptions.groupBy) {
             queryParams.set('groupBy', normalizedOptions.groupBy.join(','));
        }

        // 6. Handle Expand (canonical-only — see canonicalExpandParam)
        if (expandParam) {
            queryParams.set('expand', expandParam);
        }

        const res = await this.fetch(`${this.baseUrl}${route}/${object}?${queryParams.toString()}`);
        return this.unwrapResponse<PaginatedResult<T>>(res);
    },

    get: async <T = any>(object: string, id: string): Promise<GetDataResult<T>> => {
        const route = this.getRoute('data');
        const res = await this.fetch(`${this.baseUrl}${route}/${object}/${id}`);
        return this.unwrapResponse<GetDataResult<T>>(res);
    },

    create: async <T = any>(object: string, data: Partial<T>): Promise<CreateDataResult<T>> => {
        const route = this.getRoute('data');
        const res = await this.fetch(`${this.baseUrl}${route}/${object}`, {
            method: 'POST',
            body: JSON.stringify(data)
        });
        return this.unwrapResponse<CreateDataResult<T>>(res);
    },

    createMany: async <T = any>(object: string, data: Partial<T>[]): Promise<T[]> => {
        const route = this.getRoute('data');
        const res = await this.fetch(`${this.baseUrl}${route}/${object}/createMany`, {
            method: 'POST',
            body: JSON.stringify(data)
        });
        return this.unwrapResponse<T[]>(res);
    },

    /**
     * Bulk-import rows (CSV text or JSON row objects) into an object.
     *
     * The server coerces each cell to its storage value using the object's field
     * metadata (booleans, numbers, dates→ISO, select label→code, lookup name→id),
     * so callers send raw spreadsheet values plus an optional column `mapping`.
     * `writeMode` selects insert / update / upsert (the latter two need
     * `matchFields`); `dryRun` validates + previews without persisting. The
     * response carries per-row outcomes for an import report.
     */
    import: async (object: string, request: ImportRequest): Promise<ImportResponse> => {
        const route = this.getRoute('data');
        const res = await this.fetch(`${this.baseUrl}${route}/${object}/import`, {
            method: 'POST',
            body: JSON.stringify(request),
        });
        return this.unwrapResponse<ImportResponse>(res);
    },

    /**
     * Import-job namespace — the asynchronous counterpart to {@link import} for
     * large files (up to 50,000 rows). `createImportJob` posts the whole payload
     * once and returns immediately with a `jobId`; a server worker processes the
     * batch in the background. Poll {@link getImportJobProgress} for live
     * counters, {@link getImportJobResults} for the capped per-row report, and
     * {@link listImportJobs} for history. {@link cancelImportJob} stops a
     * pending/running job cooperatively.
     *
     * These routes require a server new enough to expose them — older servers
     * return 404, which surfaces here as a rejected promise. Callers that want
     * graceful degradation should feature-detect (e.g. try the job, fall back
     * to the synchronous {@link import} on 404).
     */
    createImportJob: async (object: string, request: CreateImportJobRequest): Promise<CreateImportJobResponse> => {
        const route = this.getRoute('data');
        const res = await this.fetch(`${this.baseUrl}${route}/${object}/import/jobs`, {
            method: 'POST',
            body: JSON.stringify(request),
        });
        return this.unwrapResponse<CreateImportJobResponse>(res);
    },

    getImportJobProgress: async (jobId: string): Promise<ImportJobProgress> => {
        const route = this.getRoute('data');
        const res = await this.fetch(`${this.baseUrl}${route}/import/jobs/${encodeURIComponent(jobId)}`);
        return this.unwrapResponse<ImportJobProgress>(res);
    },

    getImportJobResults: async (jobId: string): Promise<ImportJobResults> => {
        const route = this.getRoute('data');
        const res = await this.fetch(`${this.baseUrl}${route}/import/jobs/${encodeURIComponent(jobId)}/results`);
        return this.unwrapResponse<ImportJobResults>(res);
    },

    listImportJobs: async (query: Partial<ListImportJobsRequest> = {}): Promise<ImportJobSummary[]> => {
        const route = this.getRoute('data');
        const qs = new URLSearchParams();
        if (query.object) qs.set('object', query.object);
        if (query.status) qs.set('status', query.status);
        if (query.limit !== undefined) qs.set('limit', String(query.limit));
        if (query.offset != null) qs.set('offset', String(query.offset));
        const suffix = qs.toString() ? `?${qs.toString()}` : '';
        const res = await this.fetch(`${this.baseUrl}${route}/import/jobs${suffix}`);
        const body = await this.unwrapResponse<ListImportJobsResponse>(res);
        return body.jobs;
    },

    cancelImportJob: async (jobId: string): Promise<{ success: boolean }> => {
        const route = this.getRoute('data');
        const res = await this.fetch(`${this.baseUrl}${route}/import/jobs/${encodeURIComponent(jobId)}/cancel`, {
            method: 'POST',
        });
        return this.unwrapResponse<{ success: boolean }>(res);
    },

    /**
     * Logically roll back a finished import: delete the records it created and
     * restore the fields it updated to their pre-import values. Only jobs that
     * captured an undo log (small, non-dry-run, not yet reverted) are undoable —
     * others return 422. See {@link ImportJobProgress.undoable}.
     *
     * An undo that takes longer than about three seconds answers
     * `success: false, running: true` and goes on in the background: poll
     * `getImportJobProgress` until `undo.state` is not `running`.
     */
    undoImportJob: async (jobId: string): Promise<UndoImportJobResponse> => {
        const route = this.getRoute('data');
        const res = await this.fetch(`${this.baseUrl}${route}/import/jobs/${encodeURIComponent(jobId)}/undo`, {
            method: 'POST',
        });
        return this.unwrapResponse<UndoImportJobResponse>(res);
    },

    update: async <T = any>(
        object: string,
        id: string,
        data: Partial<T>,
        opts?: { ifMatch?: string },
    ): Promise<UpdateDataResult<T>> => {
        const route = this.getRoute('data');
        const headers: Record<string, string> = {};
        // Optimistic Concurrency Control: when the caller passes
        // `opts.ifMatch` (typically the `updated_at` value they read), we
        // forward it as a standard `If-Match` header. The server returns
        // `409 CONCURRENT_UPDATE` if the record has been modified since.
        // See packages/objectql/src/protocol.ts ConcurrentUpdateError.
        if (opts?.ifMatch) headers['If-Match'] = String(opts.ifMatch);
        const res = await this.fetch(`${this.baseUrl}${route}/${object}/${id}`, {
            method: 'PATCH',
            body: JSON.stringify(data),
            ...(Object.keys(headers).length ? { headers } : {}),
        });
        return this.unwrapResponse<UpdateDataResult<T>>(res);
    },

    /**
     * Batch update multiple records
     * Uses the new BatchUpdateRequest schema with full control over options
     */
    batch: async (object: string, request: BatchUpdateRequest): Promise<BatchUpdateResponse> => {
        const route = this.getRoute('data');
        const res = await this.fetch(`${this.baseUrl}${route}/${object}/batch`, {
            method: 'POST',
            body: JSON.stringify(request)
        });
        return this.unwrapResponse<BatchUpdateResponse>(res);
    },

    /**
     * Atomic cross-object batch — the canonical master-detail save path
     * (issue #1604 / ADR-0034 item 4).
     *
     * Executes heterogeneous create/update/delete operations across MULTIPLE
     * objects in ONE server-side engine transaction: commit all or roll back
     * all. A field value of `{ $ref: <earlier op index> }` resolves to the id
     * created by that earlier operation, so a child row can reference a
     * parent created in the same request:
     *
     * ```ts
     * const { results } = await client.data.batchTransaction([
     *   { object: 'project', action: 'create', data: { name: 'Apollo' } },
     *   { object: 'task', action: 'create', data: { title: 'Kickoff', project: { $ref: 0 } } },
     * ]);
     * ```
     *
     * This method is always atomic and deliberately exposes no `atomic`
     * flag — the endpoint rejects `atomic: false` with `400 BATCH_NOT_ATOMIC`.
     * Non-atomic, partial-success bulk writes stay on the per-object
     * {@link batch} / {@link createMany} / {@link updateMany} surface;
     * callers that need a best-effort fallback (e.g. against servers
     * predating this route, which respond 404 — check `error.httpStatus`)
     * must isolate it in their own adapter rather than here.
     *
     * `options.idempotencyKey` (8 to 128 visible ASCII characters) names the
     * save, so that a repeat under the same key, after an answer that was
     * lost, is not stored twice. It answers `results` of `{ id }`, in order;
     * the same key with other operations is refused with `422
     * ERR_IDEMPOTENCY_KEY_REUSED`. ⛔ Repeat a save by yourself only when
     * `client.capabilities.idempotentBatch` is `true`: any other server
     * ignores the key and stores the records again.
     *
     * URL note: the server mounts this route at the PARENT of the data
     * prefix (`POST {basePath}/batch` vs `{basePath}/data/...`, see
     * rest-server `registerBatchEndpoints`), so the path is derived by
     * dropping the last segment of the resolved data route.
     */
    batchTransaction: async (
      operations: CrossObjectBatchOperation[],
      options?: { idempotencyKey?: string },
    ): Promise<CrossObjectBatchResponse> => {
        const dataRoute = this.getRoute('data');
        const base = dataRoute.replace(/\/[^/]+\/?$/, '') || '/api/v1';
        const request: CrossObjectBatchRequest = { operations, atomic: true };
        const res = await this.fetch(`${this.baseUrl}${base}/batch`, {
            method: 'POST',
            ...(options?.idempotencyKey ? { headers: { 'Idempotency-Key': options.idempotencyKey } } : {}),
            body: JSON.stringify(request),
        });
        return this.unwrapResponse<CrossObjectBatchResponse>(res);
    },

    /**
     * Update multiple records (simplified batch update)
     * Convenience method for batch updates without full BatchUpdateRequest
     */
    updateMany: async <T = any>(
      object: string, 
      records: Array<{ id: string; data: Partial<T>; expectedVersion?: string }>,
      options?: BatchOptions
    ): Promise<BatchUpdateResponse> => {
        const route = this.getRoute('data');
        const request: UpdateManyRequest = {
          records,
          options
        };
        const res = await this.fetch(`${this.baseUrl}${route}/${object}/updateMany`, {
            method: 'POST',
            body: JSON.stringify(request)
        });
        return this.unwrapResponse<BatchUpdateResponse>(res);
    },

    delete: async (
        object: string,
        id: string,
        opts?: { ifMatch?: string },
    ): Promise<DeleteDataResult> => {
        const route = this.getRoute('data');
        const headers: Record<string, string> = {};
        // OCC: same opt-in protocol as `update`. See note there.
        if (opts?.ifMatch) headers['If-Match'] = String(opts.ifMatch);
        const res = await this.fetch(`${this.baseUrl}${route}/${object}/${id}`, {
            method: 'DELETE',
            ...(Object.keys(headers).length ? { headers } : {}),
        });
        return this.unwrapResponse<DeleteDataResult>(res);
    },

    /**
     * Delete multiple records by IDs
     */
    deleteMany: async(object: string, ids: string[], options?: BatchOptions): Promise<BatchUpdateResponse> => {
        const route = this.getRoute('data');
        const request: DeleteManyRequest = {
          ids,
          options
        };
        const res = await this.fetch(`${this.baseUrl}${route}/${object}/deleteMany`, {
             method: 'POST',
             body: JSON.stringify(request)
        });
        return this.unwrapResponse<BatchUpdateResponse>(res);
    },

    /**
     * Duplicate a record (gated by the object's `enable.clone` capability).
     * `overrides` are applied on top of the copied values — e.g. a new name
     * or a cleared unique field. (#3587 gap closure)
     *
     * [#11924] Bound to `CloneDataResult<T>`, the declared mirror of
     * `CloneDataResponseSchema` (`@objectstack/spec/api`) — the contract #8140
     * had to leave missing. The route answers `{ object, id, sourceId,
     * record }` BARE with 201, relaying `cloneData` verbatim; `id` is the NEW
     * record's, `sourceId` the copied record's. The caller-supplied generic
     * follows its `data.*` siblings (`T = any` — the payload is the caller's
     * object shape); conformance coverage on both the producer and the mount
     * is what entitles the declaration (#3877).
     */
    clone: async <T = any>(object: string, id: string, overrides?: Record<string, any>): Promise<CloneDataResult<T>> => {
        const route = this.getRoute('data');
        const res = await this.fetch(
            `${this.baseUrl}${route}/${encodeURIComponent(object)}/${encodeURIComponent(id)}/clone`,
            { method: 'POST', body: JSON.stringify(overrides ? { overrides } : {}) },
        );
        return this.unwrapResponse<CloneDataResult<T>>(res);
    },

    /**
     * [#35402] Change Owner on ONE record — `POST /data/:object/:id/change-owner`:
     * hand it to a person (`ownerId`) or move it to an ownership queue
     * (`queue`), as the caller. Refused `403 CHANGE_OWNER_DISABLED` on an object
     * that does not offer the action (`userActions.transfer`); a caller without
     * the transfer grant on the record gets the `/data` write door's own `403`,
     * and a record out of reach its `404`.
     */
    changeOwner: async (object: string, id: string, request: ChangeOwnerRequest): Promise<ChangeOwnerResult> => {
        const route = this.getRoute('data');
        const res = await this.fetch(
            `${this.baseUrl}${route}/${encodeURIComponent(object)}/${encodeURIComponent(id)}/change-owner`,
            { method: 'POST', body: JSON.stringify(request) },
        );
        return this.unwrapResponse<ChangeOwnerResult>(res);
    },

    /**
     * [#35402] Change Owner on a list of up to 500 records —
     * `POST /data/:object/change-owner`: each moves by its own update as the
     * caller, and the answer lists every row that did not move with its code
     * and sentence. The whole call is refused before any write on an object
     * that does not offer the action, a repeated or empty id list, a list past
     * the cap, and an unknown or banned person.
     */
    changeOwnerMany: async (object: string, ids: string[], request: ChangeOwnerRequest): Promise<ChangeOwnerReport> => {
        const route = this.getRoute('data');
        const res = await this.fetch(
            `${this.baseUrl}${route}/${encodeURIComponent(object)}/change-owner`,
            { method: 'POST', body: JSON.stringify({ ...request, ids }) },
        );
        return this.unwrapResponse<ChangeOwnerReport>(res);
    },

    /**
     * [#35315 phase 2] The relationships a Change Owner of `object` may cascade
     * to — `GET /data/:object/change-owner/cascades`: each child reference
     * field to `object` that declares `transferBehavior: 'cascade'`, on a child
     * that offers Change Owner itself. Whether the caller may transfer on each
     * child is the explain engine's `transfer` operation, asked separately; the
     * write path judges every cascaded row again. Refused `403
     * CHANGE_OWNER_DISABLED` on an object that does not offer the action.
     */
    changeOwnerCascades: async (object: string): Promise<{ object: string; cascades: ChangeOwnerCascadeCandidate[] }> => {
        const route = this.getRoute('data');
        const res = await this.fetch(
            `${this.baseUrl}${route}/${encodeURIComponent(object)}/change-owner/cascades`,
            { method: 'GET' },
        );
        return this.unwrapResponse<{ object: string; cascades: ChangeOwnerCascadeCandidate[] }>(res);
    },

    /**
     * [#44086] Move up to 500 records to another company of the organization:
     * `POST /data/:object/move-company`. Each moves by its own update as the
     * caller, which needs the transfer grant on it and both companies in the
     * caller's reach, and the answer lists every record that did not move with
     * its code and sentence. `details` names the
     * detail objects whose records of the same company go along; the others keep
     * their company. Where `details[].remaining` is not zero, ask again for the
     * moved records of one former company with `from` set to it. A move keeps
     * the owner. The record scope `company`, a default visibility that says own
     * company, a sharing rule with `withinRecordCompany`, and a row rule or a
     * sharing rule whose condition names the column then go by the new company.
     * An approval addressed to a position that starts after the move does too.
     */
    moveToCompany: async (object: string, ids: string[], request: MoveToCompanyRequest): Promise<MoveToCompanyReport> => {
        const route = this.getRoute('data');
        const res = await this.fetch(
            `${this.baseUrl}${route}/${encodeURIComponent(object)}/move-company`,
            { method: 'POST', body: JSON.stringify({ ...request, ids }) },
        );
        return this.unwrapResponse<MoveToCompanyReport>(res);
    },

    /**
     * [#44086] What moving these records would change, and the companies on
     * offer: `POST /data/:object/move-company/preview`. Writes nothing. Every
     * count is of what the caller can read. With `companyId`, the company the
     * records would go to, the answer also names the ones it cannot take because
     * it holds their value of a field that is unique inside a company
     * (`duplicates`, #44085).
     */
    previewMoveToCompany: async (object: string, ids: string[], options: { companyId?: string } = {}): Promise<MoveToCompanyPreview> => {
        const route = this.getRoute('data');
        const res = await this.fetch(
            `${this.baseUrl}${route}/${encodeURIComponent(object)}/move-company/preview`,
            { method: 'POST', body: JSON.stringify({ ids, ...(options.companyId !== undefined ? { companyId: options.companyId } : {}) }) },
        );
        return this.unwrapResponse<MoveToCompanyPreview>(res);
    },

    /**
     * [#44086] The company a new record would be given if the create named none
     * (`null` for none), and the companies the caller may choose from:
     * `POST /data/:object/move-company/default`. `record` holds the values the
     * form has so far. Writes nothing; the create takes the choice as
     * `owning_company_id`.
     */
    defaultCompany: async (object: string, record: Record<string, unknown>): Promise<DefaultCompany> => {
        const route = this.getRoute('data');
        const res = await this.fetch(
            `${this.baseUrl}${route}/${encodeURIComponent(object)}/move-company/default`,
            { method: 'POST', body: JSON.stringify({ record }) },
        );
        return this.unwrapResponse<DefaultCompany>(res);
    },

    /**
     * [#44086] What saving another kind or another parent of business units
     * would do to the company of people and of records:
     * `POST /data/sys_business_unit/company-change/preview`. Writes nothing.
     * Every count is of what the caller can read. The records keep their company
     * until somebody moves them with `moveToCompany`.
     */
    previewUnitCompanyChange: async (changes: UnitCompanyChange[]): Promise<UnitCompanyPreview> => {
        const route = this.getRoute('data');
        const res = await this.fetch(
            `${this.baseUrl}${route}/sys_business_unit/company-change/preview`,
            { method: 'POST', body: JSON.stringify({ changes }) },
        );
        return this.unwrapResponse<UnitCompanyPreview>(res);
    },

    /**
     * [#26594] The field projection of ONE record —
     * `GET /data/:object/:id/field-access`, declared by
     * `GetRecordFieldAccessResponseSchema` (`@objectstack/spec/api`): the
     * fields the caller may read on `object`, and the fields the write gate
     * admits on an update of THIS stored row. A record's edit form reads it, so
     * a field permission whose `when` names only some rows disables the field
     * only on those rows; the row-less `/auth/me/permissions` read keeps
     * reporting such an entry as its lock. A row that is absent or that the
     * caller cannot read rejects with the record read's 404.
     */
    fieldAccess: async (object: string, id: string): Promise<GetRecordFieldAccessResponse> => {
        const route = this.getRoute('data');
        const res = await this.fetch(
            `${this.baseUrl}${route}/${encodeURIComponent(object)}/${encodeURIComponent(id)}/field-access`,
        );
        return this.unwrapResponse<GetRecordFieldAccessResponse>(res);
    },

    /**
     * [ADR-0162 D9] One record's lock — `GET /data/:object/:id/lock`, declared
     * by `RecordLockSchema` (`@objectstack/spec/api`): `{ locked, lockSource?,
     * lockReason? }`, the data layer's one lock read. `lockReason` is
     * `closed_state` (a declared closed state) or `approval` (an approval holds
     * it); `lockSource` is `record` or `master` (the master of a
     * `master_detail` line). Both are present exactly when `locked` is true.
     * Answered to every caller who can read the record; a record that is absent
     * or that the caller cannot read rejects with the record read's 404.
     */
    getRecordLock: async (object: string, id: string): Promise<RecordLock> => {
        const route = this.getRoute('data');
        const res = await this.fetch(
            `${this.baseUrl}${route}/${encodeURIComponent(object)}/${encodeURIComponent(id)}/lock`,
        );
        return this.unwrapResponse<RecordLock>(res);
    },

    /**
     * [#48394] One page of a record's history — `GET /data/:object/:id/history`,
     * declared by `RecordHistoryResponseSchema` (`@objectstack/spec/api`): who
     * created, changed, deleted or restored the record and when, newest first,
     * with the old and new value of each field the caller may read. Pass the
     * previous page's `nextCursor` for the next one; `null` ends the history.
     * Rejects with 405 when the object does not declare
     * `enable.trackHistory: true`, and with the record read's 404 for a record
     * that is absent or that the caller cannot read.
     */
    getRecordHistory: async (
        object: string,
        id: string,
        options: { limit?: number; cursor?: string } = {},
    ): Promise<RecordHistoryResponse> => {
        const route = this.getRoute('data');
        const params = new URLSearchParams();
        if (options.limit !== undefined) params.set('limit', String(options.limit));
        if (options.cursor !== undefined) params.set('cursor', options.cursor);
        const qs = params.toString();
        const res = await this.fetch(
            `${this.baseUrl}${route}/${encodeURIComponent(object)}/${encodeURIComponent(id)}/history${qs ? `?${qs}` : ''}`,
        );
        return this.unwrapResponse<RecordHistoryResponse>(res);
    },

    /**
     * [ADR-0162 D9] A page of records' locks — `POST /data/:object/locks`,
     * declared by `GetRecordLocksRequestSchema` / `GetRecordLocksResponseSchema`:
     * entry `i` answers `recordIds[i]`, `locked: null` for a record the caller
     * cannot read or that does not exist. At most `RECORD_LOCKS_MAX_RECORD_IDS`
     * (200) ids per call; a longer list is refused whole with a 400.
     */
    getRecordLocks: async (object: string, recordIds: string[]): Promise<GetRecordLocksResponse> => {
        const route = this.getRoute('data');
        const res = await this.fetch(
            `${this.baseUrl}${route}/${encodeURIComponent(object)}/locks`,
            { method: 'POST', body: JSON.stringify({ recordIds }) },
        );
        return this.unwrapResponse<GetRecordLocksResponse>(res);
    },

    /**
     * [#27627] The record page payload — `POST /data/:object/:id/page`,
     * declared by `RecordPageRequestSchema` / `RecordPageResponseSchema`
     * (`@objectstack/spec/api`): the record, the count and first rows of each
     * related list `request.related` names, and — when asked — the record's
     * field projection, its record-grained access decisions, its approval
     * state and its data lock (`request.dataLock`, the answer of
     * `data.getRecordLock`, #38995), in one round trip. Each part is the answer of the read it replaces
     * for the same caller; a part whose read refused carries `error` instead.
     * `request.readBasis` asks what lets the caller read the record at all: a
     * right of their own, or only a pending approval step that waits on them.
     * A record that is absent or that the caller cannot read rejects with the
     * record read's 404.
     */
    recordPage: async (object: string, id: string, request: RecordPageRequest = {}): Promise<RecordPageResponse> => {
        const route = this.getRoute('data');
        const res = await this.fetch(
            `${this.baseUrl}${route}/${encodeURIComponent(object)}/${encodeURIComponent(id)}/page`,
            { method: 'POST', body: JSON.stringify(request) },
        );
        return this.unwrapResponse<RecordPageResponse>(res);
    },

    /**
     * Streaming export (M10.9): CSV / JSON / XLSX file download. Returns the
     * raw `Response` — the body is a file stream (`Content-Disposition`
     * attachment), not a JSON envelope; call `.blob()` / `.text()` yourself.
     * `filter` is JSON-encoded into the query; `orderby` accepts the
     * `field:dir,field2:dir` shorthand or an object. (#3587 gap closure)
     *
     * `fileNamePrefix` is the first part of the file's name, in the place of
     * the object's label; the time stamp and the ending stay. (#46199)
     *
     * A query longer than {@link MAX_EXPORT_QUERY_LENGTH} characters goes to
     * `POST /data/:object/export` instead, the same parameters in its body: a
     * server or a proxy refuses an address that long. (#44103)
     */
    export: async (
        object: string,
        opts?: {
            format?: 'csv' | 'json' | 'xlsx';
            limit?: number;
            filter?: any;
            orderby?: string | Record<string, 'asc' | 'desc'>;
            header?: boolean;
            fileNamePrefix?: string;
        },
    ): Promise<Response> => {
        const route = this.getRoute('data');
        const params = new URLSearchParams();
        if (opts?.format) params.set('format', opts.format);
        if (opts?.limit !== undefined) params.set('limit', String(opts.limit));
        if (opts?.filter !== undefined) {
            params.set('filter', typeof opts.filter === 'string' ? opts.filter : JSON.stringify(opts.filter));
        }
        if (opts?.orderby !== undefined) {
            params.set('orderby', typeof opts.orderby === 'string' ? opts.orderby : JSON.stringify(opts.orderby));
        }
        if (opts?.header !== undefined) params.set('header', String(opts.header));
        if (opts?.fileNamePrefix !== undefined) params.set('fileNamePrefix', opts.fileNamePrefix);
        const qs = params.toString();
        if (qs.length > MAX_EXPORT_QUERY_LENGTH) {
            return this.fetch(`${this.baseUrl}${route}/${encodeURIComponent(object)}/export`, {
                method: 'POST',
                body: JSON.stringify(Object.fromEntries(params)),
            });
        }
        return this.fetch(`${this.baseUrl}${route}/${encodeURIComponent(object)}/export${qs ? `?${qs}` : ''}`);
    }
  };



  /**
   * Private Helpers
   */

  private isFilterAST(filter: any): boolean {
    // Delegate to the spec-exported structural validator instead of naive Array.isArray.
    // This checks for valid AST shapes: [field, op, val], [logic, ...nodes], or [[cond], ...].
    return isFilterAST(filter);
  }

  /**
   * Unwrap the standard REST API response envelope.
   * The HTTP layer wraps responses as `{ success: boolean, data: T, meta? }`
   * (see BaseResponseSchema in contract.zod.ts).
   * This method strips the envelope and returns the inner `data` payload
   * so callers receive the spec-level type (e.g. GetMetaTypesResponse).
   */
  private async unwrapResponse<T>(res: Response): Promise<T> {
    const body = await res.json();
    // If the body has a `success` flag it's a BaseResponse envelope
    if (body && typeof body.success === 'boolean' && 'data' in body) {
      return body.data as T;
    }
    // Already unwrapped or non-standard
    return body as T;
  }

  /**
   * Adopt a session token the server rotated this client onto mid-request.
   *
   * Three better-auth routes ROTATE the caller's session on success: they mint
   * a new session, install it in `Set-Cookie` (and, through `bearer()`, in the
   * `set-auth-token` response header), and DELETE the row the caller was
   * presenting — `changePassword({ revokeOtherSessions: true })`, the enrolment
   * lane of `twoFactor.verifyTotp`, and `twoFactor.disable`. A browser carries
   * the cookie across on its own; a bearer caller — this SDK's own mode — kept
   * presenting the DELETED session's token, so its very next call answered
   * `401 UNAUTHORIZED` (#16534).
   *
   * ⚠️ Called from those three routes ONLY, never from the shared `fetch`
   * wrapper, and the narrowness is the design rather than an implementation
   * detail. `set-auth-token` rides EVERY response that stages a session cookie,
   * rotation or not — `POST /update-user` stages one to carry the updated user
   * — and it carries the SIGNED `<token>.<sig>` spelling while every JSON
   * `token` echo carries the UNSIGNED one. A wrapper-level read would therefore
   * rewrite `this.token` into a different spelling of the SAME session on
   * ordinary traffic: a stored credential that churns on writes that rotated
   * nothing. Storing only where the server actually rotated keeps the stored
   * value equal to the credential the caller was last granted.
   *
   * For the same reason `verifyBackupCode` does not call this: its lane never
   * rotates, so its `token` echo is the session the caller already holds.
   *
   * `login()` / `register()` / `refreshToken()` keep their own assignments:
   * those read a normalized `{ data: { token } }` envelope this SDK builds, and
   * they establish a session rather than follow a rotation.
   */
  private adoptRotatedSessionToken(token: string | null | undefined): void {
    if (typeof token !== 'string' || token.length === 0) return;
    this.token = token;
  }

  /**
   * `transport.admitNotModified` — [#27627] a conditional read's `304` is its
   * answer, not a failure: returned to the caller instead of thrown.
   */
  private async fetch(url: string, options: RequestInit = {}, transport: { admitNotModified?: boolean } = {}): Promise<Response> {
    this.logger.debug('HTTP request', { 
      method: options.method || 'GET',
      url,
      hasBody: !!options.body
    });
    
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(options.headers as Record<string, string> || {}),
    };

    if (this.token) {
        headers['Authorization'] = `Bearer ${this.token}`;
    }

    if (this.environmentId) {
        headers['X-Environment-Id'] = this.environmentId;
    }

    // Carry the in-app locale so the server resolves metadata translations
    // for the chosen UI language. Don't clobber a caller-supplied header
    // (case-insensitive check — `headers` is spread from options above).
    if (this.locale && !Object.keys(headers).some((h) => h.toLowerCase() === 'accept-language')) {
        headers['Accept-Language'] = this.locale;
    }

    const res = await this.fetchImpl(url, { ...options, headers });
    
    this.logger.debug('HTTP response', { 
      method: options.method || 'GET',
      url,
      status: res.status,
      ok: res.ok
    });
    
    if (!res.ok && !(transport.admitNotModified && res.status === 304)) {
        let errorBody: any;
        try {
            errorBody = await res.json();
        } catch {
            errorBody = { message: res.statusText };
        }
        
        this.logger.error('HTTP request failed', undefined, { 
          method: options.method || 'GET',
          url,
          status: res.status,
          error: errorBody
        });
        
        // Create a standardized error if the response includes error details.
        //
        // Server may shape the body as any of:
        //   { message: '...' }
        //   { error: { code, message } }
        //   { error: 'CODE: human readable' }       ← plain-string variant (e.g. RECORD_LOCKED)
        //   { error: '...' , code: '...' }
        // Without the plain-string branch we'd silently fall back to
        // `res.statusText` ("Bad Request") and hide the actual reason from
        // callers — which made debugging things like the approval lock
        // ("RECORD_LOCKED: …") needlessly painful.
        const errorMessage =
          errorBody?.message
          ?? errorBody?.error?.message
          ?? (typeof errorBody?.error === 'string' ? errorBody.error : undefined)
          ?? res.statusText;
        // Two server envelopes are in play, and they disagree about where the
        // SEMANTIC code and the per-field list live:
        //
        //   @objectstack/rest, flat:
        //     { error, code: 'VALIDATION_FAILED', fields: [...] }
        //   runtime dispatcher, wrapped:
        //     { success: false, error: { code: 'VALIDATION_FAILED', message,
        //         httpStatus: 400, details: { fields: [...] } } }
        //
        // `error.code` in the WRAPPED form used to be the HTTP STATUS, with the
        // real code parked in `error.details.code`. Reading it straight into
        // `err.code` handed callers the number 400 where the flat form handed
        // them 'VALIDATION_FAILED', so the branch our own docs teach —
        //   `if (err.code === 'VALIDATION_FAILED') err.fields.forEach(…)`
        // — simply never matched on a dispatcher-served surface. #3842 fixed
        // that at the producer (Prime Directive #12): `error.code` is the
        // semantic string on both surfaces now, and the number has its own
        // `error.httpStatus`.
        //
        // Between #3842 and #4007 a third read sat in this chain, digging the
        // pre-#3842 parking spot (`error.details.code`) for "newer SDK, older
        // server" pairings. #4007 retired it: SDK and server ship on one
        // release train (a changesets fixed group), so that pairing is not a
        // supported deployment — and ADR-0112 batches 1–2 renamed the code
        // VALUES anyway, so a code dug out of an old server's parking spot
        // would no longer match any branch written against the current
        // catalog. Location-compat without value-compat protects nothing.
        //
        // So: `err.code` is always the semantic STRING (the numeric status is on
        // `err.httpStatus`, where it always was), and `err.fields` is always the
        // per-field list when the server sent one. The two reads below are the
        // two LIVE envelopes' declared spots, not a fallback chain — the flat
        // shape's retirement belongs to the envelope-convergence line (#3843).
        const asSemanticCode = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
        const errorCode =
          asSemanticCode(errorBody?.code)
          ?? asSemanticCode(errorBody?.error?.code);
        const fieldErrors =
          Array.isArray(errorBody?.fields) ? errorBody.fields
          : Array.isArray(errorBody?.error?.details?.fields) ? errorBody.error.details.fields
          : undefined;
        // `.message` is what UIs (e.g. the console's error toast) show to end
        // users verbatim, so keep it to the server's human-readable message —
        // no `[ObjectStack]` branding and no `CODE:` prefix. The code stays
        // available programmatically via `error.code`, and the full response
        // body was already logged above for debugging.
        const error = new Error(errorMessage) as any;

        // Attach error details for programmatic access
        error.code = errorCode;
        // `category` is declared INSIDE `error` (ApiErrorSchema); no server
        // emits it at the body's top level (ADR-0112 D9b).
        error.category = errorBody?.error?.category;
        error.httpStatus = res.status;
        // The retry fields sit at the flat envelope's top level or inside the
        // wrapped one's `error`, the same two spots as `code` above. On a 503
        // with both, the environment is still starting and the request was not
        // executed, so it may be sent again after that many seconds.
        const retryable = errorBody?.retryable ?? errorBody?.error?.retryable;
        const retryAfterSeconds = errorBody?.retryAfterSeconds ?? errorBody?.error?.retryAfterSeconds;
        error.retryable = typeof retryable === 'boolean' ? retryable : undefined;
        if (typeof retryAfterSeconds === 'number') error.retryAfterSeconds = retryAfterSeconds;
        // Prefer the wrapped envelope's own `details` over the whole body. The
        // flat envelope has no top-level `details`, so it keeps falling through
        // to `errorBody` exactly as before — only the wrapped shape changes,
        // and only from "the entire response" to the structured object it
        // actually carries.
        error.details = errorBody?.details ?? errorBody?.error?.details ?? errorBody;
        if (fieldErrors) error.fields = fieldErrors;
        // [commit 79c46da90] The producer-marked user-facing refusal text
        // (`ApiErrorSchema.userMessage`) — read from both live envelopes'
        // declared spots, same two-dialect rule as `code`/`fields` above: the
        // flat body carries it at the top level, the wrapped one inside
        // `error`. Presence means the PRODUCER opted in at throw time; a UI
        // renders `err.userMessage` verbatim and keeps its generic
        // substitution (#3821) whenever it is absent — never promote
        // `err.message` into the marked channel client-side.
        const asUserMessage = (v: unknown) => (typeof v === 'string' && v.trim() ? v : undefined);
        const userMessage =
          asUserMessage(errorBody?.userMessage)
          ?? asUserMessage(errorBody?.error?.userMessage);
        if (userMessage) error.userMessage = userMessage;

        throw error;
    }
    
    return res;
  }

  /**
   * Get the conventional route path for a given API endpoint type
   * ObjectStack uses standard conventions: /api/v1/data, /api/v1/meta, /api/v1/ui
   */
  private getRoute(type: ApiRouteType): string {
    // 1. Use discovered routes if available (only for ApiRoutes keys, not client-specific keys)
    const routes = this.discoveryInfo?.routes;
    if (routes) {
        const key = type as keyof ApiRoutes;
        const discovered = routes[key];
        if (discovered) return discovered;
    }

    // 2. Fallback to conventions (covers all ApiRoutes keys + client-specific virtual routes)
    const routeMap: Record<ApiRouteType, string> = {
      data: '/api/v1/data',
      metadata: '/api/v1/meta',
      discovery: '/api/v1/discovery',
      ui: '/api/v1/ui',
      auth: '/api/v1/auth',
      analytics: '/api/v1/analytics',
      storage: '/api/v1/storage',
      automation: '/api/v1/automation',
      packages: '/api/v1/packages',
      realtime: '/api/v1/realtime',
      // `workflow` removed (#4451, v17): the slot retired with the ApiRoutes
      // field — there was never a surface behind the convention.
      approvals: '/api/v1/approvals',
      notifications: '/api/v1/notifications',
      ai: '/api/v1/ai',
      i18n: '/api/v1/i18n',
      // [#5679] `mcp` became a declared `ApiRoutes` key, and this map is
      // TOTAL over them by design — a new declared route owes a convention.
      // `/api/v1/mcp` is not a guess: it is what both discovery producers
      // actually emit, so the fallback agrees with the discovered value
      // rather than competing with it.
      //
      // Note this table is the UNSCOPED convention (every row is `/api/v1/…`),
      // which suits `mcp` exactly: `/mcp` is mounted bare, so even a
      // project-scoped discovery response advertises the unscoped path.
      mcp: '/api/v1/mcp',
      // [#6633] `datasources` became a declared `ApiRoutes` key (the base of
      // the `datasources/:name/external/*` federation-admin family), and this
      // map is TOTAL over declared keys by design. `/api/v1/datasources` is
      // not a guess: it is where `@objectstack/rest` mounts the family today,
      // so an unconnected client builds byte-identical URLs to the pre-#6633
      // hardcode — the fallback agrees with the mount instead of competing
      // with it.
      datasources: '/api/v1/datasources',
      // [#6714] `email` became a declared `ApiRoutes` key (the base under
      // which `POST {email}/send` is mounted), and this map is TOTAL over
      // declared keys by design. `/api/v1/email` is not a guess: it is where
      // `@objectstack/rest` mounts the surface on a default-base boot, so an
      // unconnected client builds byte-identical URLs to the pre-#6714
      // hardcode — the fallback agrees with the mount instead of competing
      // with it.
      email: '/api/v1/email',
    };

    return routeMap[type] || `/api/v1/${type}`;
  }
}

/**
 * Project-scoped sub-client.
 *
 * Wraps an {@link ObjectStackClient} and prefixes every request with
 * `/api/v1/environments/:environmentId/...` so a single client instance can talk to
 * multiple environments without mutating global state.
 *
 * The scoped client exposes the same shape as the `data`, `meta`, `batch`,
 * and `packages` namespaces on `ObjectStackClient` — only the URL prefix
 * differs. The server-side dual-mode route registration (see
 * `packages/rest/src/rest-server.ts`) accepts both shapes when
 * `projectResolution` is `'auto'` or `'optional'`. That config key keeps its
 * old spelling on purpose: it is a real key on the REST API's surface, not
 * this client's, so renaming it is a separate breaking change on a separate
 * package — naming it as it is spelled is what keeps this sentence true.
 */
export class ScopedEnvironmentClient {
  private readonly parent: ObjectStackClient;
  private readonly environmentId: string;

  constructor(parent: ObjectStackClient, environmentId: string) {
    this.parent = parent;
    this.environmentId = environmentId;
  }

  /** The environmentId this client is scoped to. */
  getProjectId(): string { return this.environmentId; }

  /**
   * Prefix segment inserted between the baseUrl and the resource path.
   *
   * [#6714 face 3] The API base comes from the parent's discovery-derived
   * `_apiBase()` rather than a hard-coded `/api/v1`: the server's scoped
   * mount point is `getScopedBasePath(getApiBasePath())`, which follows
   * `apiPath`, so a scoped client talking to an `apiPath` deployment built
   * 404 URLs for every `meta` / `data` / `batch` / `packages` / `automation`
   * call. An unconnected parent — or one whose advertised routes the base
   * cannot be derived from — keeps building byte-identical
   * `/api/v1/environments/...` URLs.
   */
  private scope(): string { return `${this.parent._apiBase()}/environments/${encodeURIComponent(this.environmentId)}`; }

  private url(suffix: string): string {
    return `${this.parent._baseUrl()}${this.scope()}${suffix}`;
  }

  /**
   * URL for a route mounted under the deployment's CRUD data prefix (commit cf74a1128).
   *
   * Every route reached through here is mounted by REST as
   * `${dataPath}/...` with `dataPath = ${basePath}${crud.dataPrefix}`, so the
   * prefix is deployment state, not a constant. The unscoped twin of each of
   * these methods already reads it — it builds `${baseUrl}${getRoute('data')}`
   * and `routes.data` IS `{realBase}{dataPrefix}`. This surface restated
   * `/data` as a literal instead, so on a deployment that moved
   * `crud.dataPrefix` the scoped half of one SDK called paths the server does
   * not mount while the unscoped half of the same SDK called the right ones.
   *
   * The scoped form cannot consume `routes.data` verbatim the way the
   * unscoped form does: the environment segment goes BETWEEN the API base and
   * the prefix (`{base}/environments/{id}{dataPrefix}`), and the id is this
   * client's, which need not be the one discovery resolved. So the two halves
   * are taken separately — `_apiBase()` for the base, `_dataPrefix()` for the
   * prefix — and both decline to today's conventions when the advertised
   * document does not determine them.
   */
  private dataUrl(suffix: string): string {
    return `${this.parent._baseUrl()}${this.scope()}${this.parent._dataPrefix()}${suffix}`;
  }

  /**
   * URL for a route mounted under the deployment's metadata prefix (#16675).
   *
   * The exact sibling of {@link ScopedEnvironmentClient.dataUrl}, for the
   * other half of the same defect. Every route reached through here is
   * mounted by REST as `${metaPath}/...` with
   * `metaPath = ${basePath}${metadata.prefix}`, so the prefix is deployment
   * state, not a constant. The unscoped twin of each of these methods already
   * reads it — it builds `${baseUrl}${getRoute('metadata')}` and
   * `routes.metadata` IS `{realBase}{metadata.prefix}`. This surface restated
   * `/meta` as a literal instead, so on a deployment that moved
   * `metadata.prefix` the scoped half of one SDK called paths the server does
   * not mount while the unscoped half of the same SDK called the right ones.
   *
   * The scoped form cannot consume `routes.metadata` verbatim the way the
   * unscoped form does: the environment segment goes BETWEEN the API base and
   * the prefix (`{base}/environments/{id}{metadata.prefix}`), and the id is
   * this client's, which need not be the one discovery resolved. So the two
   * halves are taken separately — `_apiBase()` for the base, `_metaPrefix()`
   * for the prefix — and both decline to today's conventions when the
   * advertised document does not determine them.
   */
  private metaUrl(suffix: string): string {
    return `${this.parent._baseUrl()}${this.scope()}${this.parent._metaPrefix()}${suffix}`;
  }

  /**
   * Metadata operations scoped to this project.
   */
  meta = {
    getTypes: async (): Promise<GetMetaTypesResponse> => {
      const res = await this.parent._fetch(this.metaUrl(''));
      return this.parent._unwrap<GetMetaTypesResponse>(res);
    },
    /** The unscoped surface's `getItems`, `names` and `include` included (one `?names=a,b,c` request). */
    getItems: async (type: string, options?: MetaItemsListOptions): Promise<GetMetaItemsResponse> => {
      const params = new URLSearchParams();
      if (options?.packageId) params.set('package', options.packageId);
      if (options?.names !== undefined) params.set('names', options.names.join(','));
      if (options?.include) params.set('include', options.include);
      const qs = params.toString();
      const res = await this.parent._fetch(this.metaUrl(`/${type}${qs ? `?${qs}` : ''}`));
      return this.parent._unwrap<GetMetaItemsResponse>(res);
    },
    /**
     * Same `{ type, name, item }` envelope as the unscoped surface (#5563),
     * and the same qualifiers: `packageId` or `namespace` (ADR-0150 D5), and
     * the same caller arm, `callerPackage` (ADR-0150 D3), and the same draft
     * read, `state: 'draft'` (`?state=draft`, #34777).
     */
    getItem: async (
      type: string,
      name: string,
      options?: { packageId?: string; callerPackage?: string; state?: 'active' | 'draft' } & QualifiedAddressOptions,
    ): Promise<GetMetaItemResponse> => {
      const qualifier = metaItemQualifier(type, name, options);
      const params = new URLSearchParams();
      if (options?.packageId) params.set('package', options.packageId);
      if (options?.callerPackage) params.set('callerPackage', options.callerPackage);
      if (options?.state === 'draft') params.set('state', 'draft');
      const qs = params.toString();
      const res = await this.parent._fetch(this.metaUrl(`/${encodeURIComponent(type)}${qualifier}/${encodeURIComponent(name)}${qs ? `?${qs}` : ''}`));
      return this.parent._unwrap<GetMetaItemResponse>(res);
    },
    /**
     * Carries the ADR-0008 OCC token in `version` — see the unscoped twin,
     * and send it back here as `options.ifMatch`.
     *
     * `options` is the SAME {@link SaveMetaItemOptions} bag the unscoped twin
     * takes, and reaches the SAME handler: the scoped mount is not a second
     * implementation, it is one `registerForBase` call replayed against
     * `/environments/:environmentId` (see `RestServer`), so this door reads
     * `?force` / `?package` / `?mode` — and the `If-Match` header —
     * byte-identically. A bag on only one of
     * the two clients would be a fresh divergence of the kind #7019 rules
     * against, not half a fix.
     */
    saveItem: async (
      type: string,
      name: string,
      item: any,
      options?: SaveMetaItemOptions,
    ): Promise<SaveMetaItemResponse> => {
      // `query`, not `qs` — it carries its own `?`; see the unscoped twin.
      const query = metaSaveQuery(options);
      // Header half of the same bag, through the same one builder the twin
      // calls — see {@link metaSaveHeaders}.
      const headers = metaSaveHeaders(options);
      const res = await this.parent._fetch(this.metaUrl(`/${encodeURIComponent(type)}/${encodeURIComponent(name)}${query}`), {
        method: 'PUT',
        body: JSON.stringify(item),
        ...(headers ? { headers } : {}),
      });
      return this.parent._unwrap<SaveMetaItemResponse>(res);
    },
    /**
     * Reset a metadata item to its artifact default, scoped to this
     * environment.
     *
     * `options` is the SAME {@link DeleteMetaItemOptions} bag the unscoped
     * twin takes, and reaches the SAME handler: the scoped mount is not a
     * second implementation, it is one `registerForBase` call replayed
     * against `/environments/:environmentId` (see `RestServer`), so this door
     * reads `?state=` and `?package=` — and the `If-Match` header —
     * byte-identically. A bag
     * on only one of the two clients would be a fresh divergence of the kind
     * #7019 rules against, not half a fix.
     *
     * [#13023] Returns {@link DeleteMetaItemResponse} — read `reset`, never
     * `deleted`. The phantom `{ type, name, deleted }` declaration was
     * TEXTUALLY IDENTICAL on both twins, so correcting one and not the other
     * would have been half a fix in the same #11713 direction the bag above
     * records. See the unscoped twin for the full account.
     */
    deleteItem: async (
      type: string,
      name: string,
      options?: DeleteMetaItemOptions,
    ): Promise<DeleteMetaItemResponse> => {
      // `query`, not `qs` — it carries its own `?`; see the unscoped twin.
      const query = metaDeleteQuery(options);
      // Header half of the same bag, through the same one builder the twin
      // calls — see {@link metaDeleteHeaders}.
      const headers = metaDeleteHeaders(options);
      const res = await this.parent._fetch(this.metaUrl(`/${encodeURIComponent(type)}/${encodeURIComponent(name)}${query}`), {
        method: 'DELETE',
        ...(headers ? { headers } : {}),
      });
      // Bare body, same as the unscoped twin — `_unwrap` is `unwrapResponse`.
      return this.parent._unwrap<DeleteMetaItemResponse>(res);
    },
    /**
     * The durable change-log for a metadata item, scoped to this
     * environment. Reaches the SAME handler as the unscoped twin — one
     * `registerForBase` replay against `/environments/:environmentId` — so
     * the body is byte-identical and the declaration must be too.
     *
     * [#13523] Returns {@link HistoryMetaItemResponse}. This exit declared
     * NOTHING before: no return annotation, and `_unwrap` called with no type
     * argument, so `T` had no inference site and the published method
     * answered `Promise<unknown>` — every caller forced to narrow by hand,
     * against no contract. The unscoped twin meanwhile declared a DIFFERENT,
     * inline shape. Binding one exit and not the other would have relocated
     * that divergence rather than removed it (the #7019 direction), so both
     * exits name this one type.
     */
    getHistory: async (
      type: string,
      name: string,
      options?: { sinceSeq?: number; limit?: number },
    ): Promise<HistoryMetaItemResponse> => {
      const params = new URLSearchParams();
      if (options?.sinceSeq !== undefined) params.set('sinceSeq', String(options.sinceSeq));
      if (options?.limit !== undefined) params.set('limit', String(options.limit));
      const qs = params.toString();
      const res = await this.parent._fetch(
        this.metaUrl(`/${encodeURIComponent(type)}/${encodeURIComponent(name)}/history${qs ? `?${qs}` : ''}`),
      );
      return this.parent._unwrap<HistoryMetaItemResponse>(res);
    },
  };

  /**
   * Data operations scoped to this project.
   *
   * Mirrors the query / find / get / create / update / delete / batch
   * surface on {@link ObjectStackClient}. URL construction differs only
   * in the prefix — query parameter serialization is identical.
   */
  data = {
    query: async <T = any>(object: string, query: Partial<QueryAST>): Promise<PaginatedResult<T>> => {
      const res = await this.parent._fetch(this.dataUrl(`/${object}/query`), {
        method: 'POST',
        body: JSON.stringify(query),
      });
      return this.parent._unwrap<PaginatedResult<T>>(res);
    },
    find: async <T = any>(object: string, options: QueryOptions | QueryOptionsV2 = {}): Promise<PaginatedResult<T>> => {
      const queryParams = new URLSearchParams();

      // Same normalization as ObjectStackClient.data.find — one shared
      // predicate and one shared expand mapping, so the two copies cannot
      // diverge on which vocabulary a bag speaks (#6322).
      const v2 = options as QueryOptionsV2;
      const normalizedOptions: QueryOptions = {} as QueryOptions;
      let expandParam: string | undefined;
      if (isCanonicalQueryOptions(options)) {
        if (v2.where) normalizedOptions.filter = v2.where as any;
        if (v2.fields) normalizedOptions.select = v2.fields;
        if (v2.orderBy) normalizedOptions.sort = v2.orderBy as any;
        if (v2.limit != null) normalizedOptions.top = v2.limit;
        if (v2.offset != null) normalizedOptions.skip = v2.offset;
        expandParam = canonicalExpandParam(v2.expand);
        if (v2.aggregations) normalizedOptions.aggregations = v2.aggregations;
        if (v2.groupBy) normalizedOptions.groupBy = v2.groupBy;
      } else {
        Object.assign(normalizedOptions, options);
      }

      // [#6485] Presence, not truthiness — see the twin in
      // `ObjectStackClient.data.find` for why `0` must reach the wire.
      if (normalizedOptions.top != null) queryParams.set('top', normalizedOptions.top.toString());
      if (normalizedOptions.skip != null) queryParams.set('skip', normalizedOptions.skip.toString());
      if (normalizedOptions.sort) {
        if (Array.isArray(normalizedOptions.sort) && typeof normalizedOptions.sort[0] === 'object') {
          queryParams.set('sort', JSON.stringify(normalizedOptions.sort));
        } else {
          const sortVal = Array.isArray(normalizedOptions.sort) ? normalizedOptions.sort.join(',') : normalizedOptions.sort;
          queryParams.set('sort', sortVal as string);
        }
      }
      if (normalizedOptions.select) {
        queryParams.set('select', projectionSelectParam(normalizedOptions.select));
      }
      const filterValue = normalizedOptions.filter ?? normalizedOptions.filters;
      if (filterValue) {
        if (this.parent._isFilterAST(filterValue) || Array.isArray(filterValue)) {
          queryParams.set('filter', JSON.stringify(filterValue));
        } else if (typeof filterValue === 'object' && filterValue !== null) {
          Object.entries(filterValue as Record<string, unknown>).forEach(([k, v]) => {
            if (v !== undefined && v !== null) {
              queryParams.append(k, String(v));
            }
          });
        }
      }
      if (normalizedOptions.aggregations) {
        queryParams.set('aggregations', JSON.stringify(normalizedOptions.aggregations));
      }
      if (normalizedOptions.groupBy) {
        queryParams.set('groupBy', normalizedOptions.groupBy.join(','));
      }
      if (expandParam) {
        queryParams.set('expand', expandParam);
      }

      const qs = queryParams.toString();
      const res = await this.parent._fetch(this.dataUrl(`/${object}${qs ? `?${qs}` : ''}`));
      return this.parent._unwrap<PaginatedResult<T>>(res);
    },
    get: async <T = any>(object: string, id: string): Promise<GetDataResult<T>> => {
      const res = await this.parent._fetch(this.dataUrl(`/${object}/${id}`));
      return this.parent._unwrap<GetDataResult<T>>(res);
    },
    create: async <T = any>(object: string, data: Partial<T>): Promise<CreateDataResult<T>> => {
      const res = await this.parent._fetch(this.dataUrl(`/${object}`), {
        method: 'POST',
        body: JSON.stringify(data),
      });
      return this.parent._unwrap<CreateDataResult<T>>(res);
    },
    createMany: async <T = any>(object: string, data: Partial<T>[]): Promise<T[]> => {
      const res = await this.parent._fetch(this.dataUrl(`/${object}/createMany`), {
        method: 'POST',
        body: JSON.stringify(data),
      });
      return this.parent._unwrap<T[]>(res);
    },
    /**
     * Bulk-import rows (CSV text or JSON row objects) into an object. The server
     * coerces each cell to its storage value from field metadata (booleans,
     * numbers, dates→ISO, select label→code, lookup name→id); callers send raw
     * values plus an optional column `mapping`. `writeMode` selects
     * insert/update/upsert (update/upsert need `matchFields`); `dryRun`
     * validates + previews without persisting.
     */
    import: async (object: string, request: ImportRequest): Promise<ImportResponse> => {
      const res = await this.parent._fetch(this.dataUrl(`/${object}/import`), {
        method: 'POST',
        body: JSON.stringify(request),
      });
      return this.parent._unwrap<ImportResponse>(res);
    },
    /**
     * Asynchronous import jobs (scoped) — see the top-level `data.createImportJob`
     * for semantics. Large payloads are posted once; a server worker processes
     * them in the background while callers poll progress / results / history.
     */
    createImportJob: async (object: string, request: CreateImportJobRequest): Promise<CreateImportJobResponse> => {
      const res = await this.parent._fetch(this.dataUrl(`/${object}/import/jobs`), {
        method: 'POST',
        body: JSON.stringify(request),
      });
      return this.parent._unwrap<CreateImportJobResponse>(res);
    },
    getImportJobProgress: async (jobId: string): Promise<ImportJobProgress> => {
      const res = await this.parent._fetch(this.dataUrl(`/import/jobs/${encodeURIComponent(jobId)}`));
      return this.parent._unwrap<ImportJobProgress>(res);
    },
    getImportJobResults: async (jobId: string): Promise<ImportJobResults> => {
      const res = await this.parent._fetch(this.dataUrl(`/import/jobs/${encodeURIComponent(jobId)}/results`));
      return this.parent._unwrap<ImportJobResults>(res);
    },
    listImportJobs: async (query: Partial<ListImportJobsRequest> = {}): Promise<ImportJobSummary[]> => {
      const qs = new URLSearchParams();
      if (query.object) qs.set('object', query.object);
      if (query.status) qs.set('status', query.status);
      if (query.limit !== undefined) qs.set('limit', String(query.limit));
      if (query.offset != null) qs.set('offset', String(query.offset));
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      const res = await this.parent._fetch(this.dataUrl(`/import/jobs${suffix}`));
      const body = await this.parent._unwrap<ListImportJobsResponse>(res);
      return body.jobs;
    },
    cancelImportJob: async (jobId: string): Promise<{ success: boolean }> => {
      const res = await this.parent._fetch(this.dataUrl(`/import/jobs/${encodeURIComponent(jobId)}/cancel`), {
        method: 'POST',
      });
      return this.parent._unwrap<{ success: boolean }>(res);
    },
    undoImportJob: async (jobId: string): Promise<UndoImportJobResponse> => {
      const res = await this.parent._fetch(this.dataUrl(`/import/jobs/${encodeURIComponent(jobId)}/undo`), {
        method: 'POST',
      });
      return this.parent._unwrap<UndoImportJobResponse>(res);
    },
    update: async <T = any>(object: string, id: string, data: Partial<T>): Promise<UpdateDataResult<T>> => {
      const res = await this.parent._fetch(this.dataUrl(`/${object}/${id}`), {
        method: 'PATCH',
        body: JSON.stringify(data),
      });
      return this.parent._unwrap<UpdateDataResult<T>>(res);
    },
    batch: async (object: string, request: BatchUpdateRequest): Promise<BatchUpdateResponse> => {
      const res = await this.parent._fetch(this.dataUrl(`/${object}/batch`), {
        method: 'POST',
        body: JSON.stringify(request),
      });
      return this.parent._unwrap<BatchUpdateResponse>(res);
    },
    /**
     * Atomic cross-object batch, environment-scoped
     * (`POST /api/v1/environments/:id/batch`).
     * See {@link ObjectStackClient} `data.batchTransaction` for semantics.
     * For `idempotencyKey`, the `idempotentBatch` that counts is the one in
     * the environment's own discovery document.
     */
    batchTransaction: async (
      operations: CrossObjectBatchOperation[],
      options?: { idempotencyKey?: string },
    ): Promise<CrossObjectBatchResponse> => {
      const request: CrossObjectBatchRequest = { operations, atomic: true };
      const res = await this.parent._fetch(this.url('/batch'), {
        method: 'POST',
        ...(options?.idempotencyKey ? { headers: { 'Idempotency-Key': options.idempotencyKey } } : {}),
        body: JSON.stringify(request),
      });
      return this.parent._unwrap<CrossObjectBatchResponse>(res);
    },
    updateMany: async <T = any>(
      object: string,
      records: Array<{ id: string; data: Partial<T>; expectedVersion?: string }>,
      options?: BatchOptions,
    ): Promise<BatchUpdateResponse> => {
      const request: UpdateManyRequest = { records, options };
      const res = await this.parent._fetch(this.dataUrl(`/${object}/updateMany`), {
        method: 'POST',
        body: JSON.stringify(request),
      });
      return this.parent._unwrap<BatchUpdateResponse>(res);
    },
    delete: async (object: string, id: string): Promise<DeleteDataResult> => {
      const res = await this.parent._fetch(this.dataUrl(`/${object}/${id}`), {
        method: 'DELETE',
      });
      return this.parent._unwrap<DeleteDataResult>(res);
    },
    deleteMany: async (object: string, ids: string[], options?: BatchOptions): Promise<BatchUpdateResponse> => {
      const request: DeleteManyRequest = { ids, options };
      const res = await this.parent._fetch(this.dataUrl(`/${object}/deleteMany`), {
        method: 'POST',
        body: JSON.stringify(request),
      });
      return this.parent._unwrap<BatchUpdateResponse>(res);
    },
  };

  /**
   * Package management scoped to this project.
   * Only the read-path is exposed here — publish / delete remain on the
   * global `client.packages` namespace for now, pending dedicated per-project
   * package tests.
   */
  packages = {
    /**
     * ⚠️ [#17536] Clause-② widening, in step with the global twin
     * `client.packages.list`. This path and that one reach the SAME door: the
     * `@objectstack/hono` catch-all hands `dispatch()` the still-scoped path,
     * `dispatch()` strips the `/environments/:environmentId` prefix, and the
     * `/packages` domain answers. One door cannot be declared at two different
     * element types by two SDK members, so both move together — see
     * `ObjectStackClient.packages.list` for the door reading, the Prime
     * Directive #12 argument and what the union costs a caller.
     */
    list: async (): Promise<{ packages: InstalledPackageAtEitherStage[]; total: number }> => {
      const res = await this.parent._fetch(this.url('/packages'));
      return this.parent._unwrap<{ packages: InstalledPackageAtEitherStage[]; total: number }>(res);
    },
    /**
     * [#11925 bound it · #12034 corrected the shape] The BARE row, no
     * envelope — the same type its global twin `client.packages.get` now
     * carries, and for the same reason.
     *
     * ⚠️ The rationale this binding shipped with was FALSIFIED, and it is
     * worth stating what it claimed because the claim is what made the
     * `{ package }` envelope look safe: *"only the REST registrar serves the
     * scoped path — so the `{ package }` envelope declared here is the one
     * that route actually sends."* #16628 deleted the registrar's
     * `GET /packages/:id`. `registerPackageRoutes` is still mounted on BOTH
     * `{base}/packages` and `{base}/environments/:environmentId/packages`
     * (`direct-mount-composition.ts` iterates that list of bases), so the
     * mount the sentence named is still there — it just mounts one route now,
     * `POST /packages/publish`, and no read. ⇒ Between #16628 and this
     * change the declaration here described a body NO surface emitted
     * anywhere, which is strictly worse than the erasure #11925 removed.
     *
     * What serves this path is the dispatcher, reached through the
     * `@objectstack/hono` catch-all the scoped hosts mount: `dispatch()`
     * strips the `/environments/:environmentId` prefix — that catch-all is
     * the ONLY entry that hands `dispatch()` a still-scoped path
     * (`packages/runtime/src/http-dispatcher.ts` says so at the stripping
     * site) — and the `/packages` domain answers
     * `success(withWritableVerdict(qlService, toPackageResponse(pkg)))`. That
     * is the identical projection its `list` neighbour above maps over, which
     * is why `list` carries the identical element type and needed no
     * correction here.
     *
     * ⚠️ Clause-② narrowing (#12034), and the sharper of the two: this member
     * was `InstalledPackage`, not `any`, so `(await scoped.packages.get(id))
     * .package` compiled with a REAL type behind it and was `undefined` at
     * runtime.
     *
     * ⚠️ Clause-② widening (#17536), the later and opposite move: the row is
     * declared at whichever manifest stage it was installed at, because that is
     * what `GetInstalledPackageResponseSchema.data` has been declared as since
     * PR #17517. Same door as the global twin, same element type, same cost to
     * a caller that reaches into `manifest` — written out once on
     * `ObjectStackClient.packages.list`.
     *
     * `version` is unchanged and deliberately not touched by this card — it
     * is a request-side question, and it is a live one: see the acceptance
     * notes on #12034.
     */
    get: async (id: string, version?: string): Promise<InstalledPackageAtEitherStage> => {
      const qs = version ? `?version=${encodeURIComponent(version)}` : '';
      const res = await this.parent._fetch(this.url(`/packages/${encodeURIComponent(id)}${qs}`));
      return this.parent._unwrap<InstalledPackageAtEitherStage>(res);
    },
  };

  /**
   * Automation (Flow) operations scoped to this project.
   *
   * Thin wrapper around the dispatcher's automation routes, mounted under
   * `/api/v1/environments/:environmentId/automation/...`. Surface mirrors the methods
   * needed by Studio's Flow viewer: read flow definition, execute (trigger),
   * list runs, fetch a single run.
   *
   * Each method takes the same optional `namespace` as its unscoped twin
   * (ADR-0150 D5): the scoped mount replays the same handler, so the same
   * qualified paths, refusals and `409` candidates apply.
   */
  automation = {
    /** Fetch a flow definition by name. */
    getFlow: async <T extends FlowParsed = FlowParsed>(name: string, address?: QualifiedAddressOptions): Promise<T> => {
      const qualifier = automationFlowQualifier(name, address);
      const res = await this.parent._fetch(this.url(`/automation${qualifier}/${encodeURIComponent(name)}`));
      return this.parent._unwrap<T>(res);
    },
    /**
     * Execute (trigger) a flow by name. The request body is forwarded as the
     * automation execution context (e.g. `{ params, trigger }`).
     *
     * Mirrors the unscoped `client.automation.execute` — including its
     * **breaking #9378 behaviour**: a run that ran and then failed REJECTS with
     * `400` `FLOW_FAILED` (author text on `err.details.errorMessage`) instead of
     * resolving with an inner `{ success: false }` under HTTP 200, and an
     * unknown flow rejects with `404`, a flow stored with no `start` node (never
     * armed) included. Since #9415 a disabled flow rejects with `409`
     * `FLOW_DISABLED`. See that method for the full table.
     */
    execute: async <T extends AutomationResult = AutomationResult>(name: string, ctx?: Record<string, any>, address?: QualifiedAddressOptions): Promise<T> => {
      const qualifier = automationFlowQualifier(name, address);
      const res = await this.parent._fetch(this.url(`/automation${qualifier}/${encodeURIComponent(name)}/trigger`), {
        method: 'POST',
        body: JSON.stringify(ctx ?? {}),
      });
      return this.parent._unwrap<T>(res);
    },
    /**
     * List recent runs for a flow, optionally narrowed to one status.
     *
     * `cursor` was removed in `@objectstack/spec` 17.5.0 (#19543) — see
     * `automation.runs.list` for the reason. A window, not a page: widen
     * `limit` (1..100, default 20) and read `hasMore`.
     */
    listRuns: async <T extends { runs: ExecutionLog[]; hasMore: boolean } = { runs: ExecutionLog[]; hasMore: boolean }>(
      flowName: string,
      opts?: { limit?: number; status?: ExecutionStatus } & QualifiedAddressOptions,
    ): Promise<T> => {
      const qualifier = automationFlowQualifier(flowName, opts);
      const params = new URLSearchParams();
      if (opts?.limit !== undefined) params.set('limit', String(opts.limit));
      // [#7359] — see the sibling `listRuns` alias above.
      if (opts?.status) params.set('status', opts.status);
      const qs = params.toString();
      const res = await this.parent._fetch(
        this.url(`/automation${qualifier}/${encodeURIComponent(flowName)}/runs${qs ? `?${qs}` : ''}`),
      );
      return this.parent._unwrap<T>(res);
    },
    /** Fetch a single run (with step log) for a flow. */
    getRun: async <T extends ExecutionLog = ExecutionLog>(flowName: string, runId: string, address?: QualifiedAddressOptions): Promise<T> => {
      const qualifier = automationFlowQualifier(flowName, address);
      const res = await this.parent._fetch(
        this.url(`/automation${qualifier}/${encodeURIComponent(flowName)}/runs/${encodeURIComponent(runId)}`),
      );
      return this.parent._unwrap<T>(res);
    },
    /**
     * Resume a run suspended at a `screen` / `wait` node with the collected
     * input (ADR-0019 durable pause). Mirrors the unscoped
     * `client.automation.resume` — including its refusal (403) to resume an
     * `approval` pause, which belongs to the approvals API (#3801), and its
     * **breaking #8684 behaviour**: a run that resumed and then failed now
     * REJECTS with `400` `FLOW_FAILED` (author text on
     * `err.details.errorMessage`) instead of resolving with an inner
     * `{ success: false }` under HTTP 200. See that method for the full shape.
     */
    resume: async <T extends AutomationResult = AutomationResult>(
      flowName: string,
      runId: string,
      signal?: {
        inputs?: Record<string, unknown>;
        output?: Record<string, unknown>;
        branchLabel?: string;
        /** The screen `inputs` answer (`screen.nodeId`), as on the unscoped method. */
        screenNodeId?: string;
        /** The one showing of it (`screen.visitId`), as on the unscoped method. */
        screenVisitId?: string;
      },
      address?: QualifiedAddressOptions,
    ): Promise<T> => {
      const qualifier = automationFlowQualifier(flowName, address);
      const res = await this.parent._fetch(
        this.url(`/automation${qualifier}/${encodeURIComponent(flowName)}/runs/${encodeURIComponent(runId)}/resume`),
        { method: 'POST', body: JSON.stringify(signal ?? {}) },
      );
      return this.parent._unwrap<T>(res);
    },
    /** Fetch the screen a paused run is waiting on. */
    getScreen: async <T extends { runId: string; screen: ScreenSpec } = { runId: string; screen: ScreenSpec }>(flowName: string, runId: string, address?: QualifiedAddressOptions): Promise<T> => {
      const qualifier = automationFlowQualifier(flowName, address);
      const res = await this.parent._fetch(
        this.url(`/automation${qualifier}/${encodeURIComponent(flowName)}/runs/${encodeURIComponent(runId)}/screen`),
      );
      return this.parent._unwrap<T>(res);
    },
  };
}

// Re-export type-safe query builder
export { QueryBuilder, FilterBuilder, createQuery, createFilter } from './query-builder';

// Re-export the task and note owner's delete doors' types (#40996)
export type { WorkApi, WorkOwnRowDoor, WorkRowDeleteResult } from './work-api';

// Re-export realtime API types
export { RealtimeAPI, RealtimeSubscriptionFilter, RealtimeEventHandler } from './realtime-api';

// Re-export commonly used types from @objectstack/spec/api for convenience
export type {
  BatchUpdateRequest,
  BatchUpdateResponse,
  UpdateManyRequest,
  DeleteManyRequest,
  BatchOptions,
  BatchRecord,
  BatchOperationResult,
  MetadataCacheRequest,
  MetadataCacheResponse,
  StandardErrorCode,
  ErrorCategory,
  GetDiscoveryResponse,
  GetMetaTypesResponse,
  GetMetaItemsResponse,
  GetMetaItemResponse,
  SaveMetaItemResponse,
  PublishMetaItemResponse,
  PublishPackageDraftsRequest,
  PublishPackageDraftsResponse,
  CheckPermissionRequest,
  CheckPermissionResponse,
  GetObjectPermissionsResponse,
  GetEffectivePermissionsResponse,
  GetRecordFieldAccessResponse,
  RecordLock,
  RecordHistoryResponse,
  GetRecordLocksRequest,
  GetRecordLocksResponse,
  RecordLockEntry,
  RecordPageRequest,
  RecordPageResponse,
  CommentThreadsQueryRequest,
  CommentThreadsQueryResponse,
  RealtimeConnectRequest,
  RealtimeConnectResponse,
  RealtimeSubscribeRequest,
  RealtimeSubscribeResponse,
  GetPresenceResponse,
  // Workflow re-exports removed (#4451, v17): the types were deleted from
  // @objectstack/spec/api with the retired workflow slot.
  // View-management re-exports removed (commit f549a0d4a, v17): the five viewId-addressed
  // methods and their ten schemas were deleted from @objectstack/spec/api with
  // the retired `ViewProtocol` — no host implemented them and no route reached
  // them. A view's stored definition travels on the metadata types
  // (`GetMetaItemResponse` / `SaveMetaItemResponse` with `type: 'view'`), and
  // the resolved render-time view on `getUiView`.
  RegisterDeviceRequest,
  RegisterDeviceResponse,
  ListNotificationsResponse,
  AiMessage,
  AiChatRequest,
  AiChatResponse,
  AiStreamChunk,
  AiCompleteRequest,
  AiModelsResponse,
  AiConversation,
  CreateAiConversationRequest,
  ListAiConversationsRequest,
  ListAiConversationsResponse,
  UpdateAiConversationRequest,
  AiAgentSummary,
  AiAgentsResponse,
  AiAgentChatRequest,
  AiPendingAction,
  ListAiPendingActionsRequest,
  ListAiPendingActionsResponse,
  ApproveAiPendingActionResponse,
  RejectAiPendingActionResponse,
  // The AI answer follow-up routes (`ai-answer.zod.ts`): saved questions, an
  // answer turned into an artifact, an answer's rating.
  AiSavedQuestion,
  ListAiSavedQuestionsResponse,
  CreateAiSavedQuestionRequest,
  CreateAiSavedQuestionResponse,
  RunAiSavedQuestionResponse,
  AiSavedQuestionErrorCode,
  AiAnswerArtifactKind,
  CreateAiAnswerArtifactRequest,
  CreateAiAnswerArtifactResponse,
  AiAnswerRating,
  AiAnswerFeedback,
  GetAiAnswerFeedbackResponse,
  SetAiAnswerFeedbackRequest,
  SetAiAnswerFeedbackResponse,
  GetLocalesResponse,
  GetTranslationsResponse,
  GetFieldLabelsResponse,
  RegisterRequest,
  RefreshTokenRequest,
  WellKnownCapabilities,
  GetAuthConfigResponse,
  AuthProviderInfo,
  EmailPasswordConfigPublic,
  AuthFeaturesConfig,
  CreateImportJobRequest,
  CreateImportJobResponse,
  ImportJobProgress,
  ImportJobResults,
  ImportJobSummary,
  ListImportJobsRequest,
  ListImportJobsResponse,
  UndoImportJobResponse,
  CrossObjectBatchOperation,
  CrossObjectBatchRequest,
  CrossObjectBatchResponse,
  // [#11924] The global cross-object search body + hit — the RIGHT names to
  // reach for on `client.search` (the same-named `SearchResult` in
  // `@objectstack/spec/contracts` types the per-object `ISearchService.search`
  // and is the wrong shape for this route — the #8140 near-miss trap).
  SearchAllHit,
  SearchAllResponse,
} from '@objectstack/spec/api';

// Approval runtime types (ADR-0019) — surfaced so SDK consumers can type the
// `client.approvals` namespace without reaching into `@objectstack/spec`.
export type {
  ApprovalRequestRow,
  ApprovalActionRow,
  ApprovalStatus,
  ApprovalDecisionInput,
  ApprovalDecisionResult,
} from '@objectstack/spec/contracts';
