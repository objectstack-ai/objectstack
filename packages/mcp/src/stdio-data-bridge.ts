// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * stdio-data-bridge — the principal-bound {@link McpDataBridge} the LONG-LIVED
 * (stdio) MCP server serves its object tools from (#8034).
 *
 * ## Why this exists
 *
 * `McpDataBridge` is an injected seam by design: the tool *shape* and every
 * fail-closed guard live in `mcp-http-tools.ts` (one owner), and each host
 * supplies the *execution + security* half bound to whatever principal that
 * host resolved. The HTTP dispatcher supplies one built from the request's
 * ExecutionContext (`packages/runtime/src/domains/mcp.ts` → `buildMcpBridge`).
 * The stdio transport had none at all — which is the whole of #8034: with no
 * bridge, nothing ever called `registerObjectTools`, so the long-lived server
 * advertised `capabilities.tools` and answered `-32601` to `tools/list`.
 *
 * The runtime's builder cannot be reused here, and not for want of trying: it
 * closes over an `HttpProtocolContext` (the request, its resolved kernel, its
 * per-environment data driver) and runs every verb through `callData`, whose
 * whole signature is request-shaped. A long-lived stdio session has no request
 * — it has ONE identity, resolved from `OS_MCP_STDIO_API_KEY` at boot and
 * re-resolved on every call so a revoked key stops working on the next read
 * (ADR-0101 D1).
 *
 * ## What it runs on
 *
 * {@link IDataEngine} with a per-call `context` — the SAME seam this plugin's
 * ADR-0101 record resource (`getRecord`) has used since #7645, and a contract
 * `packages/spec` actually declares. The security property rides on the engine,
 * not on this file: RBAC / RLS / FLS are the engine's middleware chain, so a
 * tool call here is bounded exactly like the same identity over REST. This file
 * decides no policy — if it ever appears to, that is a bug in this file.
 *
 * ## The ADR-0049 exposure gate (#8083)
 *
 * Every data verb below is gated on the object's declared `apiEnabled` /
 * `apiMethods` before it dispatches, exactly as `callData` gates the HTTP
 * bridge. This is a SURFACE-AREA control, not the authorization boundary (see
 * `api-exposure.ts`'s own ADR note) — CRUD/FLS/RLS ran on this transport before
 * and after. What was leaking was the AUTHOR'S DECLARATION: the same
 * `apiEnabled: false` was honoured on MCP over HTTP and ignored on MCP over
 * stdio. See {@link GATED_ACTIONS} for which verbs are gated and why that set
 * is exactly the HTTP one.
 *
 * ## Where an object's definition is read (#25138)
 *
 * From the protocol, as the HTTP bridge reads it since #25120: discovery
 * (`list_objects` / `describe_object`) from its MERGED listing, the read
 * `GET /api/v1/meta/object` serves, and the exposure gate from its by-name
 * read, the one `RestServer`'s own gate makes. The `metadata` service holds a
 * copy of an object only where something put one there, and on a kernel with
 * an `environmentId` nothing copies an object a package registers in the
 * `SchemaRegistry` during the boot; reading that copy listed none of them,
 * described none of them and gated none of them. See
 * {@link readObjectDeclaration} and {@link readMergedObjects}.
 *
 * ## Known divergences from the HTTP bridge (deliberate, filed, not security)
 *
 * `callData` prefers the `protocol` service (metadata-protocol) and falls back
 * to the engine; this bridge is engine-only. So the HTTP tools additionally get
 * that layer's existence probes, its spec-shaped receipts and `select`
 * (`expand` is served here since #35145, built as that layer builds it:
 * {@link stdioExpandMap}).
 * (That layer's create-side `readonly` strip used to head this list; since the
 * maintainer ruling of 2026-09-03 — option C, #14147 — the static `readonly`
 * strip runs inside `engine.insert` for every non-system caller and the
 * ingress copy is deleted, so on that point the two transports no longer
 * differ. The receipts' `droppedFields` member is answered here too, from the
 * same engine listener that layer wires, on `create` and `update`.) None of
 * those is the authorization boundary
 * — every call here still passes the engine's CRUD/FLS/RLS — but the two
 * transports should not differ at all, and unifying them behind one
 * transport-neutral data seam is filed as follow-up work rather than forked
 * here (route-ownership rule 1: a mirrored copy of `callData` would be a second
 * implementation that drifts).
 *
 * ⚠️ [#8497] ONE limb of that divergence WAS security, and the sentence above
 * used to deny it. #7823 relocated the `internal: true` WRITE-RESPONSE strip
 * from the engine to the protocol ingress — deliberately, and for measured
 * reasons (credential mint reads its own insert result back). The engine
 * therefore returns write results whole, and an engine-only bridge that echoes
 * one hands the caller a field the flag promises is never returned on the
 * generic data path (#7728). Measured on the `create` arm: the flagged column
 * rode the tool response verbatim. The strip is applied below, through the same
 * single helper every other write mouth uses; the read verbs are unaffected
 * (the engine's read path still strips, unchanged).
 *
 * ⚠️ [#21207] A SECOND limb was security too: the stored-metadata-body family
 * (`sys_metadata` / `sys_metadata_history`'s body column, credential material
 * included). The protocol layer serves that body only as its type's read
 * projection and refuses to evaluate it; the engine returns it as stored, so
 * this engine-only reader served it as stored — to an administrator's key, a
 * member being refused by the engine as usual. The family's one projection is
 * now applied here and the evaluate shapes are refused; see
 * {@link storedMetadataBodyRefusal} and {@link serveStoredMetadataRows}.
 *
 * ⚠️ A THIRD limb was security as well: the EVALUATE positions of a field
 * declared `internal: true`. The engine omits such a field from every row, but
 * it would still evaluate one named in a filter or a sort. Those positions are
 * refused by the ENGINE itself now, on its own read path, for every caller but
 * a system context (`QueryEvaluationGate`, `@objectstack/objectql`'s
 * `internal-field-evaluation-guard.ts`) — the one definition the protocol's
 * data door asks too. This transport's principal is never a system context
 * (it is admitted from an API key alone), so `query` and `aggregate` hand the
 * engine the caller's query and a filter, a sort, a group key or an
 * aggregation over such a field answers the door's `400 INVALID_FIELD`, word
 * for word, on this transport as on REST and on the HTTP bridge — whether or
 * not the host registers a `protocol` service. ⛔ Never a copy of that gate
 * here: a second definition is the fork this note exists to close. What
 * remains of the divergence above is genuinely not security.
 */

import { omitInternalFieldsFromWriteResponse, relationConditionSites } from '@objectstack/core';
import {
  resolveEffectiveApiMethods,
  isApiOperationAllowed,
  effectiveOperationsArray,
  DATA_ACTION_TO_API_OPERATION,
  type EnableLike,
} from '@objectstack/spec/data';
import type { DroppedFieldsEvent, EngineDeleteOptions } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
// [#21207] The stored-metadata-body family's ONE projection and its object set,
// from where every other surface of the family takes them (the data door, the
// audit copy, the analytics refusal, the realtime event). This package does not
// depend on `@objectstack/metadata-protocol` and needs nothing from it: the
// projection itself lives in `@objectstack/spec/kernel`.
import {
  isStoredMetadataBodyObject,
  redactStoredMetadataRow,
  STORED_METADATA_BODY_COLUMN,
  STORED_METADATA_TYPE_COLUMN,
  // [ADR-0160 D4] The read path's own decorations, removed from the
  // context-pack listing before the record-context executor parses it.
  stripReadDecorations,
} from '@objectstack/spec/kernel';
import type { DeletePreconditionOptions, IActionConfirmationService, IDataEngine, IMetadataService, ISecurityService } from '@objectstack/spec/contracts';
import { resolveObjectSortability } from '@objectstack/spec/api';
// [#32442] The ONE reading of `enable.aiReadable` (ruling A, #32865).
import { isAiReadExposed } from '@objectstack/spec/data';
// [#35145] What a reference field points at, and whether that object serves
// the read an expansion is (`get`): the spec's one arbiter of each, the pair
// the data door's expand gate asks.
import { REFERENCE_VALUE_TYPES, canServeApiOperation, referenceTargetOf } from '@objectstack/spec/data';
// [commit 4810dd628] The repo's ONE single-record 404 (#4435/#5138/#7867). Imported from
// `@objectstack/core` rather than re-minted here or reached via
// `@objectstack/metadata-protocol`'s re-export: this package already declares
// a direct `@objectstack/core` dependency (`plugin.ts` imports from it too),
// and `@objectstack/core` is the lowest package that carries the factory, so
// there is no reason to add a second import path to the same function.
import { recordNotFoundError, userTextLocalesOf } from '@objectstack/core';
// Managing API keys is a signed-in-session act: the one rule every data door
// asks beside its exposure gate (`RestServer.enforceApiAccess`, the runtime
// dispatcher's `refuseUnexposedDataAction`), asked here by the write arms.
import { apiKeyManagementCredentialRefusal } from '@objectstack/core';
// [#36689] The disabled-package question `callData` asks of every caller, and
// the data plane's one refusal for it: ⛔ never a second copy of either.
import { objectPackageDisabledError, registryObjectPackageDisabled } from '@objectstack/core';
import { assertObjectFieldsJudgeable } from '@objectstack/core';
// [#28715] The engine's own reading of "this field declares options" (its
// `label()` map is built from it), never a second spelling here.
import { declaresOptions } from '@objectstack/formula';
import type { OrganizationCurrency } from './amount-currencies.js';
import type { McpDataBridge, McpFieldVisibility, McpObjectSummary } from './mcp-http-tools.js';
import { callerPrincipalOf } from './delete-caller-gate.js';
import { isRecordChanged } from './delete-confirmation.js';
import { stdioDeleteDoor } from './stdio-delete-door.js';
import type { ListDatasetsOutput, QueryDatasetOutput } from '@objectstack/spec/ai';
import {
  authoredDescription,
  describeServedObject,
  metaItemsArray,
  readObjectWithDeclaration,
  setDeclaredObjectRead,
  type McpObjectView,
  type ServedObjectDef,
} from './mcp-server-runtime.js';
import {
  diagnoseObjectListRead,
  type DiagnosedObjectListing,
} from './metadata-completeness.js';
import { resolveQueryReadPageCap, staleSummaryRefusalOrThrow, withEarnedAnswer, type SummaryRecomputeRefusal } from '@objectstack/types';
// [ADR-0149 D2] The `/meta` list translation and its locale parse, the pair
// the HTTP door's `loadDatasets` runs — imported, never restated, so both
// transports localize a saved dataset with one function.
import { metaRequestLocale, translateMetaList } from '@objectstack/rest';
// [ADR-0106] Metadata-plane field-level security: the posture, its relation to
// the fetched document and the projection every object-schema exit runs — the
// REST `/meta` doors and the runtime dispatcher's included. Imported, never
// restated, so this transport serves a caller the field set they serve.
import {
  ObjectSchemaMaskEvaluationError,
  applyObjectSchemaMask,
  isObjectSchemaMaskingEnabled,
  relateObjectSchemaMaskPosture,
  resolveObjectSchemaMaskPosture,
  type ObjectSchemaMaskPosture,
  type ObjectSchemaMaskSecuritySurface,
  type ObjectSchemaReadDelegateSource,
} from '@objectstack/metadata-core';

/**
 * [#25138] The object reads this transport asks of the `protocol` service,
 * and the data door's internal-field gate beside them. Every member is optional: the slot is filled by name from a host-owned
 * registry, and a host may fill it with a partial object (the same duck-typed
 * probe `plugin.ts` applies to `getMetaItems` for the skill read).
 * `getMetaItemForExecution` is the server-only by-name face the REST exposure
 * gate and the HTTP bridge's gate read: no serving decorations, and the gate
 * reads a decision off it and serves none of it.
 */
export interface StdioProtocolObjectReads {
  /** The merged listing for one metadata type, `GET /api/v1/meta/TYPE`'s read. */
  getMetaItems?(request: { type: string }): Promise<unknown>;
  /** The by-name read, `GET /api/v1/meta/TYPE/NAME`'s. */
  getMetaItem?(request: { type: string; name: string }): Promise<unknown>;
  /** The by-name read without the serving decorations. */
  getMetaItemForExecution?(request: { type: string; name: string }): Promise<unknown>;
}

/** [#25138] Where this transport reads an object's definition from. */
export interface StdioObjectReads {
  /**
   * The metadata service: the copy the gate judges on an outage of the
   * protocol's by-name read, and every read on a host whose protocol has none.
   */
  metadataService: IMetadataService;
  /**
   * The `protocol` service, resolved at each use and `undefined` when this host
   * registers none. Never captured once at start: an absence read there is a
   * verdict the rest of the boot can still contradict.
   */
  protocol?: () => StdioProtocolObjectReads | undefined;
  /**
   * [#36689] Whether `object`'s owning package is disabled: the engine
   * registry's `isObjectPackageDisabled`, read through
   * `registryObjectPackageDisabled` (`@objectstack/core`), the one predicate
   * `callData` asks and the data plane asks before it refuses `404
   * OBJECT_PACKAGE_DISABLED`. Asked of EVERY caller, a system context included,
   * by {@link enforceApiExposure}; build it with {@link engineObjectPackageDisabled}.
   * Absent, or a registry without the member, disables nothing, as on the data
   * route.
   */
  isObjectPackageDisabled?: (object: string) => boolean;
  /**
   * [#36689 S1] An object's definition as the engine registry holds it, the
   * field map `callData`'s relation walk reads first
   * (`resolveWriteResponseSchema`): the registry the engine lowers a
   * nested-relation condition against, so a site the engine would lower is a
   * site this walk finds, where the protocol and the metadata copy hold no
   * definition (a package object registered during the boot of a kernel with
   * an `environmentId`). Build it with {@link engineObjectDefinition}. Absent,
   * or answering nothing, the walk reads {@link readObjectDeclaration}, as
   * before.
   */
  engineObjectDefinition?: (object: string) => ObjectDef | undefined;
}

/**
 * [#36689 S1] The {@link StdioObjectReads.engineObjectDefinition} read over the
 * engine this transport reads through: `registry.getObject`, read at each use,
 * as `callData`'s `resolveWriteResponseSchema` reads it. A registry that cannot
 * answer, or throws, answers nothing.
 */
export function engineObjectDefinition(engine: unknown): (object: string) => ObjectDef | undefined {
  return (object) => {
    try {
      const registry = (engine as { registry?: { getObject?: (name: string) => unknown } } | null | undefined)?.registry;
      const def = typeof registry?.getObject === 'function' ? registry.getObject(object) : undefined;
      return def !== null && typeof def === 'object' ? (def as ObjectDef) : undefined;
    } catch {
      return undefined;
    }
  };
}

/**
 * [#36689] The {@link StdioObjectReads.isObjectPackageDisabled} predicate over
 * the engine this transport reads through: its registry, read at each use (as
 * `callData` reads it once per call), through `registryObjectPackageDisabled`.
 * ⛔ Never a second copy of the predicate. An engine without a registry (a
 * test double, a foreign engine) disables nothing, as on the data route.
 */
export function engineObjectPackageDisabled(engine: unknown): (object: string) => boolean {
  return (object) =>
    registryObjectPackageDisabled((engine as { registry?: unknown } | null | undefined)?.registry)(object);
}

/** What {@link createStdioDataBridge} needs from the host plugin. */
export interface StdioDataBridgeDeps {
  /** The ObjectQL engine — the `objectql` service, where RLS/FLS/permissions run. */
  engine: IDataEngine;
  /**
   * The metadata service: `list_objects` / `describe_object` read it on a host
   * with no merged read, and the exposure gate on an outage of the by-name
   * read ({@link StdioObjectReads}).
   */
  metadataService: IMetadataService;
  /** [#25138] The `protocol` service, resolved at each use ({@link StdioObjectReads}). */
  protocol?: () => StdioProtocolObjectReads | undefined;
  /**
   * Re-resolve the stdio identity for THIS call and throw when it no longer
   * resolves (revoked / expired / owner-less key). Per call, never cached:
   * ADR-0101 D1 requires a revocation to take effect on the next read of a
   * live session, and a bridge built once at boot would outlive it.
   */
  resolvePrincipal: () => Promise<ExecutionContext>;
  /**
   * [ADR-0106] The `security` service the object-schema mask asks for the
   * principal's readable fields ({@link callerObjectView}), resolved at each
   * use and `undefined` when this host registers none — the deployment then
   * has no field-level posture, and the schema is served as declared, as on
   * every other object-schema exit.
   *
   * [ADR-0160 D3, second amendment] The same service answers the fields the
   * principal may query on (`getQueryableFields`, feature-detected), which
   * the record-context door hands its executor.
   */
  security?: () => (ObjectSchemaMaskSecuritySurface & Pick<Partial<ISecurityService>, 'getQueryableFields' | 'explain'>) | undefined;
  /**
   * [#48181] The host's pending-confirmation service, resolved at each use and
   * `undefined` when this host registers none: where a delete that a person
   * confirms is handed off when the client cannot ask them.
   */
  confirmationService?: () => IActionConfirmationService | undefined;
  /**
   * [decision 6840464379] Where the object-schema mask finds an object's
   * declared `schemaReadDelegate` ({@link CallerObjectViewDeps.schemaReadDelegates}).
   */
  schemaReadDelegates?: ObjectSchemaReadDelegateSource;
  /**
   * [#21207] The registered crypto provider's keyed digest
   * (`ICryptoProvider.keyedDigest`, reached through the engine's
   * `getKeyedDigest` accessor), read per call — a host registers the provider
   * after the kernel starts. `undefined`, or a resolver answering `undefined`,
   * means none: the stored content-hash columns are then not served at all.
   */
  keyedDigest?: () => StoredHashDigest | undefined;
  /**
   * [ADR-0149 D2] The `analytics` service when it serves the dataset executor
   * ({@link StdioDatasetToolsService}), resolved by the host once its services
   * are registered. Present ⇒ the bridge carries `listDatasets` /
   * `queryDataset` / `datasetToolDefinitions`; absent ⇒ none of them, and no
   * dataset tool registers.
   */
  datasetTools?: StdioDatasetToolsService;
  /**
   * [#47750] The organization's default currency, as the host resolves it for
   * the principal's `ExecutionContext.currency`: `null` when the organization
   * has set none, `undefined` when the setting could not be read. Absent ⇒ the
   * tools say nothing about the currency of an amount that has none of its own.
   */
  organizationCurrency?: () => Promise<OrganizationCurrency>;
  /**
   * [ADR-0149 D2] The `knowledge` service when it serves the knowledge tool's
   * executor ({@link StdioKnowledgeToolsService}), resolved by the host once
   * its services are registered. Present ⇒ the bridge carries
   * `searchKnowledge` / `knowledgeToolDefinitions`; absent ⇒ neither, and
   * `search_knowledge` does not register.
   */
  knowledgeTools?: StdioKnowledgeToolsService;
  /**
   * [ADR-0160 D4] The `record-context` service when it serves the
   * `get_record_context` executor ({@link StdioRecordContextToolsService}),
   * resolved by the host once its services are registered. Present ⇒ the
   * bridge carries `getRecordContext` / `recordContextToolDefinitions`;
   * absent ⇒ neither, and the tool does not register.
   */
  recordContextTools?: StdioRecordContextToolsService;
  /**
   * [ADR-0149 D2 · #34872] The `i18n` service the saved datasets and the
   * object tools' labels and descriptions are localized with, resolved at each
   * use. `undefined`, or a resolver that throws, means none: they are then
   * served untranslated, as on the HTTP door.
   */
  i18n?: () => unknown;
}

/**
 * [ADR-0149 D2] The face of the `analytics` service the dataset tools call:
 * `datasetTools(deps)` binds the service-analytics executor to the service
 * itself. Named structurally so this package stays free of analytics code
 * (ADR-0149 D2: "the MCP tool layer stays free of analytics code"). Every
 * method refuses by throwing an ADR-0112 coded error.
 */
export interface StdioDatasetToolsService {
  datasetTools(deps: {
    loadDatasets: (context: unknown) => Promise<readonly unknown[] | { items: readonly unknown[]; warning?: string; translationWarning?: string }>;
    /** The same rows before their translation, read only to tell a refused translation from a refused dataset. */
    loadDatasetsAsWritten?: (context: unknown) => Promise<readonly unknown[]>;
    translationLocale?: (context: unknown) => Promise<string | undefined>;
    diagnoseDelegation?: (object: string, context: unknown) => Promise<{ narrowed: boolean; statement?: string } | undefined>;
    /** [ADR-0149 D3, note of 2026-12-01] One field's authored label and its bundle label for the answer's locale, [#45539] with its select options in it. */
    readFieldLabel?: (object: string, field: string, context: unknown) => Promise<{ authored?: unknown; translated?: unknown; options?: ReadonlyArray<{ value?: unknown; label?: unknown }> } | undefined>;
    maxQueryLimit?: number;
    /** [#47750] The organization's default currency: `null` when none is set, `undefined` when not known. */
    organizationCurrency?: (context: unknown) => Promise<string | null | undefined>;
  }): {
    readonly definitions: ReadonlyArray<{ name: string; description: string }>;
    listDatasets(input: unknown, context?: unknown): Promise<ListDatasetsOutput>;
    queryDataset(input: unknown, context?: unknown): Promise<QueryDatasetOutput>;
  };
}

/**
 * [ADR-0149 D2] The face of the `knowledge` service `search_knowledge` calls:
 * `knowledgeTools()` binds the service-knowledge executor to the service
 * itself. Named structurally so this package stays free of knowledge code.
 * The executor refuses by throwing an ADR-0112 coded error.
 */
export interface StdioKnowledgeToolsService {
  knowledgeTools(): {
    readonly definitions: ReadonlyArray<{ name: string; description: string; parameters: Record<string, unknown> }>;
    searchKnowledge(input: unknown, context?: unknown): Promise<unknown>;
  };
}

/**
 * [ADR-0160 D4] The face of the `record-context` service `get_record_context`
 * calls: `recordContextTools()` hands the one executor, which reads through
 * the door the bridge builds for the principal. Named structurally so this
 * package stays free of the service's code. The executor refuses by throwing
 * an ADR-0112 coded error.
 */
export interface StdioRecordContextToolsService {
  recordContextTools(): {
    readonly definitions: ReadonlyArray<{ name: string; description: string }>;
    getRecordContext(input: unknown, door: unknown): Promise<unknown>;
  };
}

/** The keyed-digest primitive the stored content-hash columns are served through. */
export type StoredHashDigest = (plain: string) => Promise<string>;

/** An object definition, as the protocol's object reads or `IMetadataService.getObject` hand it back. */
interface ObjectDef {
  name: string;
  label?: string;
  description?: string;
  fields?: Record<string, { type?: string; label?: string; required?: boolean }>;
  enable?: Record<string, unknown>;
}

/**
 * The engine's order-cut-count read option for `aggregate`
 * (`@objectstack/objectql`, `aggregate-order-cut.ts`), spelled `Symbol.for`
 * because this package does not depend on the engine at runtime. A symbol, so
 * no tool argument can carry it.
 */
const STDIO_AGGREGATE_ORDER_CUT: unique symbol = Symbol.for('objectstack.objectql.aggregateOrderCut');
/**
 * The engine's one-row-per-group read option (`@objectstack/objectql`,
 * `latest-per.ts`), spelled `Symbol.for` because this package does not depend
 * on the engine at runtime. A symbol, so no tool argument can carry it.
 */
const STDIO_LATEST_PER: unique symbol = Symbol.for('objectstack.objectql.latestPer');

/**
 * [#35145] `query_records`' `expand` on this transport, as the data door
 * builds it (`assertExpandTargetsExist`, then `servedExpand`): each name is a
 * reference field of the object as the caller is served it (`served`), else
 * the door's `400 INVALID_FIELD`; a target whose declaration does not serve
 * `get` is withheld, and its field answers as the stored id. The map is the
 * engine's own `expand`, which reads each target in one batched `id IN (...)`
 * read under the target's permissions, row and field security.
 */
async function stdioExpandMap(
  reads: StdioObjectReads,
  object: string,
  served: ObjectDef | undefined,
  names: readonly string[],
): Promise<Record<string, { object: string }> | undefined> {
  const out: Record<string, { object: string }> = {};
  for (const name of names) {
    const def = served?.fields && Object.prototype.hasOwnProperty.call(served.fields, name)
      ? served.fields[name]
      : undefined;
    let target: string | undefined;
    try {
      target = def && typeof def.type === 'string' && REFERENCE_VALUE_TYPES.has(def.type) ? referenceTargetOf(def) : undefined;
    } catch {
      target = undefined;
    }
    if (!target) {
      const err = new Error(
        def === undefined
          ? `Unknown field '${name}' on object '${object}'. 'expand' resolves a reference field into the related record.`
          : `Field '${name}' on object '${object}' is not a relationship: only lookup / master_detail / user / tree `
            + 'fields can be expanded.',
      ) as Error & { code: string; status: number; field: string; object: string; param: string };
      err.code = 'INVALID_FIELD';
      err.status = 400;
      err.field = name;
      err.object = object;
      err.param = 'expand';
      throw err;
    }
    // [#36689 M1] A target whose package is disabled serves nothing: withheld,
    // on the engine registry's word, for every caller and on every host — the
    // by-name read below cannot refuse where the host has no protocol service.
    // `callData`'s expansion gate withholds the same target the same way.
    if (reads.isObjectPackageDisabled?.(target) === true) continue;
    let declared: ObjectDef | undefined;
    try {
      declared = await readObjectDeclaration(reads, target);
    } catch (err) {
      // A target whose package is disabled serves nothing: withheld.
      if (isObjectPackageDisabledRefusal(err)) continue;
      throw err;
    }
    if (!canServeApiOperation(declared?.enable as EnableLike | undefined, 'get')) continue;
    out[name] = { object: target };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Unwrap what the engine's read path resolves to.
 *
 * Same shape-tolerance as the ADR-0101 record reader next door: an engine may
 * answer a bare array or an envelope carrying `value`. Tolerating BOTH here is
 * not the consumer-side aliasing Prime Directive #12 forbids — it is the one
 * spelling the existing stdio reader already accepts, kept identical so the two
 * readers on this transport cannot disagree about what a row list is.
 */
function unwrapRows(res: unknown): Array<Record<string, unknown>> {
  const rows =
    res && typeof res === 'object' && 'value' in (res as Record<string, unknown>)
      ? (res as { value: unknown }).value
      : res;
  if (Array.isArray(rows)) return rows as Array<Record<string, unknown>>;
  return rows ? [rows as Record<string, unknown>] : [];
}

/**
 * [ADR-0148 D1] The recycle-bin half of the engine's delete options, as
 * `@objectstack/objectql` declares it (`RecycleBinDeleteObservability`):
 * called with the id of the entry a by-id delete wrote, once the driver
 * reports the row removed, and not called when the delete wrote none. Named
 * structurally because this package does not depend on the engine at run
 * time; the protocol's `deleteData` hands the engine the same member.
 */
interface RecycleBinEntryNotice {
  onRecycleBinEntry?: (entryId: string) => void;
}

/** The one row this id names, or `null`. */
async function findById(
  engine: IDataEngine,
  object: string,
  id: string,
  context: ExecutionContext,
): Promise<Record<string, unknown> | null> {
  const res = await engine.find(object, { where: { id }, limit: 1 }, { context });
  return unwrapRows(res)[0] ?? null;
}

/**
 * The engine precondition of a delete at the `updated_at` its caller read, as
 * the data door makes it (`versionPrecondition`, `@objectstack/metadata-protocol`,
 * which this package does not depend on): the two are compared as instants, and
 * the STORED value is what the delete's own statement is held to.
 */
function versionPrecondition(
  object: string,
  id: string,
  existing: Record<string, unknown>,
  expectedVersion: string,
): DeletePreconditionOptions['expect'] {
  const stored = existing.updated_at;
  const instant = (v: unknown): number => (v instanceof Date ? v.getTime() : typeof v === 'number' ? v : Date.parse(String(v)));
  if (instant(stored) !== instant(expectedVersion)) {
    const currentVersion = stored === null || stored === undefined ? null : Number.isNaN(instant(stored)) ? String(stored) : new Date(instant(stored)).toISOString();
    throw Object.assign(
      new Error(`Record ${object}/${id} was modified by another user (current version ${currentVersion}, expected ${expectedVersion})`),
      { name: 'ConcurrentUpdateError', code: 'CONCURRENT_UPDATE', status: 409, currentVersion },
    );
  }
  return { updated_at: stored instanceof Date ? stored.toISOString() : (stored as string | number) };
}

/**
 * Bridge method → the `callData` action name the HTTP bridge gates it under.
 *
 * This table IS the parity claim, so it is data rather than six literals spread
 * through the verbs below: `buildMcpBridge` (`packages/runtime/src/domains/mcp.ts`)
 * routes exactly these six methods through `callData`, which gates on exactly
 * these six action words — `remove` reaching it as `'delete'`, the only entry
 * whose two names differ. `listObjects` / `describeObject` are deliberately
 * ABSENT: the HTTP bridge answers both from the protocol's merged listing
 * (the metadata service on a host with none) without touching `callData`, so
 * gating them here would be a NEW divergence pointing the other way (a schema
 * read refused on stdio and served on HTTP).
 */
export const GATED_ACTIONS = {
  query: 'query',
  get: 'get',
  create: 'create',
  update: 'update',
  remove: 'delete',
  aggregate: 'aggregate',
} as const;

/**
 * ADR-0112 machine codes for the two exposure refusals — the SAME pair REST's
 * `apiAccessDenialFromEnable` answers with, so one declaration reads as one
 * code on every surface that enforces it.
 */
const OBJECT_API_DISABLED = 'OBJECT_API_DISABLED';
const OBJECT_API_METHOD_NOT_ALLOWED = 'OBJECT_API_METHOD_NOT_ALLOWED';
/** [ADR-0106 D6 tier 3] The REST `/meta` object read's refusal code, for {@link fieldVisibilityRefusal}. */
const FIELD_VISIBILITY_UNRESOLVED = 'FIELD_VISIBILITY_UNRESOLVED';

/** An exposure refusal: an `Error` (so the tool layer reads `.message`) carrying the envelope. */
export interface McpExposureError extends Error {
  /** ADR-0112 machine code. */
  code: string;
  /**
   * 404 (object hidden) or 405 (operation not in the whitelist); 503 for the
   * object-schema reads' field-visibility refusal ({@link fieldVisibilityRefusal}).
   */
  status: number;
  /** The effective operation set — present on a 405, as REST's `allowed` is. */
  allowedOperations?: string[];
}

function exposureError(
  message: string,
  code: string,
  status: number,
  allowedOperations?: string[],
): McpExposureError {
  const err = new Error(message) as McpExposureError;
  err.code = code;
  err.status = status;
  if (allowedOperations) err.allowedOperations = allowedOperations;
  return err;
}

/**
 * [#25138] Whether `err` is the protocol's refusal of an object whose owning
 * package is disabled: the one constructor `@objectstack/metadata-protocol`
 * raises from its by-name object reads and its data plane (`code`
 * `OBJECT_PACKAGE_DISABLED`, `status` 404, `object`). A refusal, not an outage
 * and not an absence: {@link readObjectDeclaration} throws it, where every
 * other read failure falls back to the copy, and {@link enforceApiExposure}
 * answers it.
 */
function isObjectPackageDisabledRefusal(err: unknown): boolean {
  return (err as { code?: unknown } | null)?.code === 'OBJECT_PACKAGE_DISABLED';
}

/** The protocol behind `reads`, or `undefined` when this host registers none. */
function protocolOf(reads: StdioObjectReads): StdioProtocolObjectReads | undefined {
  return reads.protocol?.() ?? undefined;
}

/**
 * [#25138] The definition this transport judges and strips an object by: the
 * object, by name, through the protocol's MERGED read — the read the HTTP
 * bridge's gate makes since #25120 (`readExposureDeclaration`,
 * `packages/runtime/src/action-execution.ts`) and `RestServer`'s own exposure
 * gate makes (`enforceApiAccess`), on the execution face where the protocol has
 * one. The metadata service's copy is read only on a host whose protocol has no
 * by-name read: structural absence, answered as before.
 *
 * ── The defect this closes ────────────────────────────────────────────────
 *
 * The gate read `IMetadataService.getObject(object)`, and an absent copy is "no
 * declaration", i.e. allowed. On a kernel with an `environmentId` nothing
 * copies into that service an object a package registers in the
 * `SchemaRegistry` during the boot, so such an object declared
 * `apiEnabled: false` was served on this transport: measured through the
 * `MCPServerPlugin` stdio session, `query_records` answered on that shape, and
 * the same object was refused `404 OBJECT_API_DISABLED` by REST and by the
 * HTTP bridge.
 *
 * ── Answers, by what the read returns ─────────────────────────────────────
 *
 * - the item under its own name → that definition;
 * - nothing, or an item under another name → `undefined`: no declared
 *   exposure policy, and the engine answers existence, as before;
 * - refused `OBJECT_PACKAGE_DISABLED` → that refusal, THROWN
 *   ({@link isObjectPackageDisabledRefusal}): a refusal, never an outage, so it
 *   never falls back to the copy;
 * - any other throw (the metadata store unreadable) → the metadata service's
 *   copy, the source this gate read before. An outage of the merged read must
 *   not WIDEN exposure: failing open at once would serve an object the copy
 *   still declares off.
 */
async function readObjectDeclaration(reads: StdioObjectReads, object: string): Promise<ObjectDef | undefined> {
  const readCopy = async () =>
    ((await reads.metadataService.getObject(object)) ?? undefined) as ObjectDef | undefined;
  const protocol = protocolOf(reads);
  const byName = typeof protocol?.getMetaItemForExecution === 'function'
    ? protocol.getMetaItemForExecution
    : typeof protocol?.getMetaItem === 'function' ? protocol.getMetaItem : undefined;
  if (!byName) return await readCopy();
  let envelope: unknown;
  try {
    envelope = await byName.call(protocol, { type: 'object', name: object });
  } catch (err) {
    if (isObjectPackageDisabledRefusal(err)) throw err;
    return await readCopy();
  }
  const item = (envelope as { item?: unknown } | null | undefined)?.item;
  return item !== null && typeof item === 'object' && (item as { name?: unknown }).name === object
    ? (item as ObjectDef)
    : undefined;
}

/**
 * [#25138] The objects `list_objects` and `describe_object` answer from: the
 * protocol's MERGED listing, the read `GET /api/v1/meta/object` serves and the
 * HTTP bridge answers both tools from since #25120 — never
 * `IMetadataService.listObjects()` / `getObject()`, which on a kernel with an
 * `environmentId` hold none of the objects a package registered during the
 * boot. Measured through the `MCPServerPlugin` stdio session on that shape:
 * `list_objects` answered `{ objects: [], totalCount: 0 }` and
 * `describe_object` "not found" for the package's objects, while REST listed
 * them.
 *
 * `undefined` = no merged read on this host (structural absence): both tools
 * then read the metadata service, exactly as before. A throw travels to the
 * caller, ⛔ never a fallback to the un-merged read, as on the HTTP bridge.
 */
async function readMergedObjects(reads: StdioObjectReads): Promise<ObjectDef[] | undefined> {
  const protocol = protocolOf(reads);
  if (!protocol || typeof protocol.getMetaItems !== 'function') return undefined;
  return metaItemsArray(await protocol.getMetaItems({ type: 'object' })) as ObjectDef[];
}

/**
 * [#25245] This transport's ONE reading of which objects exist and what each
 * declares: the protocol's merged listing ({@link readMergedObjects}), and a
 * name from that same listing, so a name the listing omits (a disabled
 * package's object among them) is absent on both reads. On a host with no
 * merged read, the metadata service's `listObjects()` / `getObject()`, less
 * a disabled package's objects [#37904].
 *
 * Two consumers, so they cannot disagree: this bridge's `list_objects` /
 * `describe_object`, and the `objectstack://objects` resources, which
 * `plugin.ts` hands this view to `bridgeResources`. Those resources read the
 * metadata service until #25245, so on a kernel with an `environmentId` they
 * listed none of a package's boot-registered objects and answered `404` for
 * each, while the tools listed and described them.
 */
export function stdioObjectView(reads: StdioObjectReads): McpObjectView {
  // [#37904] The metadata service's copy cannot say its package is disabled,
  // so on a host with no merged read the view asks the predicate the data gate
  // asks ({@link StdioObjectReads.isObjectPackageDisabled}): an object every
  // data call refuses `404 OBJECT_PACKAGE_DISABLED` is absent here too, as the
  // merged listing omits it on a host with one. That listing is not filtered
  // again.
  const servedByPackage = (o: ObjectDef | undefined): boolean =>
    typeof o?.name !== 'string' || reads.isObjectPackageDisabled?.(o.name) !== true;
  return {
    async listObjects() {
      const merged = await readMergedObjects(reads);
      if (merged !== undefined) return merged;
      return (((await reads.metadataService.listObjects()) ?? []) as ObjectDef[]).filter(servedByPackage);
    },
    async getObject(name) {
      const merged = await readMergedObjects(reads);
      if (merged !== undefined) return merged.find((o) => o?.name === name);
      if (reads.isObjectPackageDisabled?.(name) === true) return undefined;
      return (((await reads.metadataService.getObject(name)) ?? undefined) as ObjectDef | undefined);
    },
  };
}

/** What {@link callerObjectView} needs: the principal it serves, and the service it asks. */
export interface CallerObjectViewDeps {
  /** This transport's principal, re-resolved per read ({@link StdioDataBridgeDeps.resolvePrincipal}). */
  resolvePrincipal: () => Promise<ExecutionContext>;
  /** The `security` service, resolved at each use ({@link StdioDataBridgeDeps.security}). */
  security?: () => ObjectSchemaMaskSecuritySurface | undefined;
  /**
   * [decision 6840464379] Where the posture finds an object's declared
   * `schemaReadDelegate` and the service it names — the host's engine and
   * kernel, as the `/meta` doors find them, so an object its owner opens to
   * the callers its door admits is served to this principal when the REST and
   * HTTP MCP doors serve it. Absent, no exception applies: the object stays
   * absent for a principal the read check refuses, which fails closed.
   */
  schemaReadDelegates?: ObjectSchemaReadDelegateSource;
}

/**
 * [ADR-0106 D1/D5] The refusal an object-schema read on this transport answers
 * when the principal's field visibility could not be evaluated (D6 tier 3), or
 * the projection would leave the object with no field: the code, status and
 * sentence the REST `/meta` object read answers (`sendFieldVisibilityFault`).
 * Never the unmasked schema, never an object with no fields.
 */
function fieldVisibilityRefusal(objectName: string): McpExposureError {
  return exposureError(
    `Field visibility for object '${objectName}' could not be evaluated; the object schema is not being served.`,
    FIELD_VISIBILITY_UNRESOLVED,
    503,
  );
}

/** The D6 tier-2 notice (field visibility undetermined), said where this transport says its warnings. */
const OBJECT_SCHEMA_MASK_TELEMETRY = {
  warn: (message: string, meta: Record<string, unknown>) => {
    console.warn(message, meta);
  },
};

/**
 * [ADR-0106 D1/D5] `view` as THIS transport's principal is served it: each
 * object definition through the posture and projection every object-schema
 * exit runs (`resolveObjectSchemaMaskPosture` → `relateObjectSchemaMaskPosture`
 * → `applyObjectSchemaMask`, `@objectstack/metadata-core`), so a field the
 * principal cannot read does not exist in `list_objects`, `describe_object`,
 * `validate_expression` or the `objectstack://objects` resources either — the
 * D1 invariant, on this plane as on `/meta`.
 *
 * The D4 exemptions, the D6 tiers and the D8 switch are the shared posture's,
 * decided there and nowhere here — and so [ruling record 6787890900] is
 * whether the object exists for this principal at all: one they may not read
 * is left out of `listObjects` and read as `undefined` by `getObject`, exactly
 * as a name the view does not hold. An unrestricted principal is handed each
 * definition by reference, exactly as before. A posture that throws, or a
 * projection that empties an object, refuses the read
 * ({@link fieldVisibilityRefusal}); in a listing, one such object refuses the
 * listing, as the `/meta` object list does.
 *
 * The principal is resolved once per read, before anything is served, so a
 * key revoked mid-session stops being described objects on its next read
 * (ADR-0101 D1) as it stops being served rows.
 *
 * Only the reads that SERVE a definition go through it. The data verbs' gates
 * keep reading `view` whole: they serve none of it.
 */
export function callerObjectView(view: McpObjectView, deps: CallerObjectViewDeps): McpObjectView {
  const servedToPrincipal = async (): Promise<(def: ObjectDef) => Promise<ObjectDef | undefined>> => {
    const context = await deps.resolvePrincipal();
    const security = deps.security?.();
    const enabled = isObjectSchemaMaskingEnabled();
    return async (def) => {
      const objectName = String(def?.name ?? '');
      let posture: ObjectSchemaMaskPosture;
      try {
        posture = await resolveObjectSchemaMaskPosture({
          objectName,
          context,
          security,
          enabled,
          telemetry: OBJECT_SCHEMA_MASK_TELEMETRY,
          schemaReadDelegates: deps.schemaReadDelegates,
        });
      } catch (error) {
        if (error instanceof ObjectSchemaMaskEvaluationError) throw fieldVisibilityRefusal(objectName);
        throw error;
      }
      const masked = applyObjectSchemaMask(def, await relateObjectSchemaMaskPosture(posture, def));
      // [ruling record 6787890900] An object the principal may not read does
      // not exist for them: `undefined`, the answer for a name the view lacks.
      if (masked.hidden) return undefined;
      if (masked.emptied) throw fieldVisibilityRefusal(objectName);
      return masked.document;
    };
  };
  // One read of the definition, served to the principal, with the declaration
  // it was projected from beside it: `getObject` answers the first half, and
  // the describe readers ask both (`readObjectWithDeclaration`) to judge
  // `readonly` on the declared field, as the HTTP twin does.
  const readWithDeclaration = async (name: string) => {
    const serve = await servedToPrincipal();
    const def = (await view.getObject(name)) as ObjectDef | undefined;
    return { served: def ? await serve(def) : def, declared: def };
  };
  const served: McpObjectView = {
    async listObjects() {
      const serve = await servedToPrincipal();
      const listed: ObjectDef[] = [];
      for (const def of ((await view.listObjects()) ?? []) as ObjectDef[]) {
        const one = await serve(def);
        if (one !== undefined) listed.push(one);
      }
      return listed;
    },
    async getObject(name) {
      return (await readWithDeclaration(name)).served;
    },
  };
  setDeclaredObjectRead(served, readWithDeclaration);
  return served;
}

/** What {@link servedLocaleObjectView} localizes with: the host's `i18n` service and `protocol`. */
export interface ServedLocaleSources {
  /** The `i18n` service, resolved at each use ({@link StdioDataBridgeDeps.i18n}); a resolver that throws is none. */
  i18n?: () => unknown;
  /** The `protocol` service: an object's packaged base and a declared override's pair translations. */
  protocol?: () => StdioProtocolObjectReads | undefined;
  /**
   * [#35707] Told the sentence of a translation fault (the read served the
   * text untranslated), for a tool that says it on its answer. Optional: the
   * server log says it either way.
   */
  reportTranslationFault?: (warning: string) => void;
}

/**
 * [ADR-0149 D2 · #34872] What the HTTP door's `/meta` translation reads, on a
 * transport that carries no request: the i18n service (a resolver that throws
 * is none) and, for the locale, `metaRequestLocale` with no request — the i18n
 * service's default, the workspace default the stdio principal speaks.
 * `resolveProtocol` answers the protocol the read was served from (an object's
 * packaged base, a declared override's pair translations), or none.
 */
function defaultLocaleSources(i18n: (() => unknown) | undefined, resolveProtocol: () => Promise<unknown>) {
  return {
    resolveI18nService: async () => {
      try {
        return i18n?.();
      } catch {
        return undefined;
      }
    },
    resolveProtocol,
    requestLocale: (service?: unknown) => metaRequestLocale(undefined, service),
  };
}

/**
 * [#34872] Served objects in the locale this transport speaks: the HTTP door's
 * `/meta` object translation (`translateMetaList`), ⛔ never a second routine,
 * over the objects AS THE PRINCIPAL IS SERVED THEM ({@link callerObjectView}):
 * the translator rewrites the text of the fields it is given and adds none, so
 * a masked field stays absent, its translated text with it (ADR-0106 D3/D5).
 * No locale, or a key the bundle does not carry, leaves the authored text;
 * names never change.
 */
async function inServedLocale(sources: ServedLocaleSources, served: readonly ObjectDef[]): Promise<ObjectDef[]> {
  if (served.length === 0) return [...served];
  const translated = await translateMetaList(
    {
      ...defaultLocaleSources(sources.i18n, async () => sources.protocol?.()),
      ...(sources.reportTranslationFault ? { reportTranslationFault: sources.reportTranslationFault } : {}),
    },
    'object',
    [...served],
  );
  return Array.isArray(translated) ? (translated as ObjectDef[]) : [...served];
}

/** [ADR-0149 D3, note of 2026-12-01] A field of an object definition: `fields` keyed by name, or a list. */
function datasetFieldOf(def: ObjectDef | undefined, field: string): { label?: unknown; options?: unknown } | undefined {
  const fields = (def as { fields?: unknown } | undefined)?.fields;
  const found = Array.isArray(fields)
    ? fields.find((f) => (f as { name?: unknown } | null)?.name === field)
    : fields && typeof fields === 'object' ? (fields as Record<string, unknown>)[field] : undefined;
  return found && typeof found === 'object' ? found : undefined;
}

/**
 * [#34872 · #34995] `view` in the locale this transport speaks
 * ({@link inServedLocale}): what the object tools (`list_objects`,
 * `describe_object`) and the `objectstack://objects` resources read, so a
 * resource and a tool describe one object with one set of labels. Wrap the
 * view the principal is served ({@link callerObjectView}): the served object
 * is what is translated, never the declaration, so a masked field stays absent
 * (ADR-0106 D3/D5). The declaration that object was projected from is handed
 * on untranslated ({@link readObjectWithDeclaration}): only `readonly` is read
 * off it.
 */
export function servedLocaleObjectView(view: McpObjectView, sources: ServedLocaleSources): McpObjectView {
  const readWithDeclaration = async (name: string) => {
    const { served, declared } = await readObjectWithDeclaration(view, name);
    if (!served) return { served, declared };
    const [def] = await inServedLocale(sources, [served as ObjectDef]);
    return { served: def, declared };
  };
  const localized: McpObjectView = {
    async listObjects() {
      return inServedLocale(sources, ((await view.listObjects()) ?? []) as ObjectDef[]);
    },
    async getObject(name) {
      return (await readWithDeclaration(name)).served;
    },
  };
  setDeclaredObjectRead(localized, readWithDeclaration);
  return localized;
}

/**
 * The ADR-0049 object exposure gate, applied before a data verb dispatches
 * (#8083). Throws {@link McpExposureError} when the object's own declaration
 * does not expose `action`; returns normally when it does.
 *
 * EXPORTED for the ADR-0101 record resource (#8266), which is the one read path
 * on this transport that does NOT go through this bridge: its reader is built
 * inline in `plugin.ts` and handed to `bridgeResources`, so it called `ql.find`
 * with no gate at all and served rows for objects the tool surface refused.
 * That reader now calls this function with {@link GATED_ACTIONS}`.get` — the
 * same action word `bridge.get` gates under — so one declaration yields one
 * verdict on both read paths. Exported within the package only; `index.ts`
 * publishes neither this nor `createStdioDataBridge`.
 *
 * Any FUTURE read path added to this transport belongs here too. The decision
 * is deliberately one function rather than a per-seam re-derivation, because
 * the two defects this file has now paid for (#8083, #8266) were both a seam
 * that skipped the decision, never a seam that got the decision wrong.
 *
 * The DECISION is not re-implemented here — it comes from the spec's single
 * source of truth (`resolveEffectiveApiMethods` / `isApiOperationAllowed`),
 * the same functions `checkApiExposure` (runtime, the HTTP/MCP path) and
 * `apiAccessDenialFromEnable` (rest) delegate to. Each surface owns only its
 * own envelope; the three-state whitelist, the action→operation mapping and
 * the derived verbs resolve identically on all three.
 *
 * Three behaviours are matched to the HTTP path deliberately, not by accident:
 *
 *  - **`isSystem` bypasses the exposure question, never the package one.**
 *    These flags govern API *exposure*, so an internal engine self-write is not
 *    subject to them (`callData`'s `exposureGated`). [#36689] The
 *    disabled-package question is asked FIRST, of every caller, a system
 *    context included (the #35526 ruling, 「系统身份也一律拒绝」, extended to this
 *    door by the #36689 ruling, letter A): the engine registry's
 *    `isObjectPackageDisabled` ({@link StdioObjectReads.isObjectPackageDisabled}),
 *    the predicate `callData` asks, refused with the data plane's own
 *    `objectPackageDisabledError`. Asked of the registry, not of the
 *    protocol's by-name read, so a host with no `protocol` service, whose
 *    copy read below cannot refuse, refuses too.
 *  - **Unresolvable metadata FAILS OPEN.** A definition that cannot be read
 *    ({@link readObjectDeclaration} throwing past its own fallback to the copy)
 *    or that resolves nothing falls back to the schema defaults (`apiEnabled`
 *    true, no whitelist), matching `callData`'s `catch { def = undefined }` and
 *    `checkApiExposure`'s `if (!def) return { allowed: true }`. The fail-open is
 *    safe for the reason ADR/#3545 records: this is surface area, and the
 *    engine's CRUD/FLS/RLS still runs on the call regardless of the outcome
 *    here.
 *  - **The flat shape is still read.** `getObject()` returns the flags nested
 *    under `.enable`, but `checkApiExposure` falls back to a flat top level for
 *    legacy/test doubles. Reading only the nested shape here would let a flat
 *    definition be gated on HTTP and ungated on stdio — the very divergence
 *    this function closes, re-opened one shape down.
 *  - **[#25138] A disabled package's object is REFUSED**, whatever it
 *    declares, with the protocol's own error (`404 OBJECT_PACKAGE_DISABLED`,
 *    thrown by its by-name read), never read as "no declaration". Every verb of
 *    this bridge asks the engine and never the protocol, and the engine serves
 *    a disabled package's objects: this is the posture `callData` takes on all
 *    six of its arms since #25120, for the one of them (`aggregate`) that is
 *    engine-only too. A nested-relation condition's target of such a package is
 *    refused the same way: the engine would read it to lower the condition.
 *
 * [#22777] `condition` is set when `object` is not addressed but is the TARGET
 * of a nested-relation condition at that filter position
 * ({@link enforceRelationTargetExposure}); the refusal then names the position
 * and the way out, as the data door's does for the same condition.
 */
export async function enforceApiExposure(
  reads: StdioObjectReads,
  object: string,
  action: string,
  context: ExecutionContext,
  condition?: string,
): Promise<void> {
  // [#36689] Every caller, before the exposure bypass: `callData`'s order.
  // A relation-condition target carries its position as `param`, as there.
  if (reads.isObjectPackageDisabled?.(object) === true) {
    const refusal = objectPackageDisabledError(object);
    throw condition === undefined ? refusal : Object.assign(refusal, { param: condition });
  }
  if (context?.isSystem) return;

  let def: ObjectDef | null | undefined;
  try {
    def = await readObjectDeclaration(reads, object);
  } catch (err) {
    // [#25138] A refusal, never a read failure to fall open on.
    if (isObjectPackageDisabledRefusal(err)) throw err;
    def = undefined; // fall open to the schema defaults
  }
  if (!def) return;

  const enable = (
    def.enable && typeof def.enable === 'object' ? def.enable : def
  ) as unknown as EnableLike;
  const consequence = condition === undefined
    ? ''
    : `, so the condition on it at '${condition}' was not evaluated and the query was not run. `
      + 'Filter on the lookup\'s stored id instead, or remove the condition.';

  if (enable.apiEnabled === false) {
    throw exposureError(
      `Object '${object}' is not exposed via the API${consequence}`,
      OBJECT_API_DISABLED,
      404,
    );
  }

  const eff = resolveEffectiveApiMethods(enable);
  if (eff.mode === 'unrestricted') return;

  const operation = DATA_ACTION_TO_API_OPERATION[action] ?? action;
  if (isApiOperationAllowed(eff, operation)) return;

  throw exposureError(
    `API operation '${operation}' is not allowed on object '${object}'${consequence}`,
    OBJECT_API_METHOD_NOT_ALLOWED,
    405,
    effectiveOperationsArray(eff),
  );
}

/**
 * [undeclared-field-refusal] The MCP data tools' schema-less-object refusal on
 * this transport, the one {@link enforceApiExposure} already runs as the HTTP
 * twin runs {@link assertObjectFieldsJudgeableBy}: asked AFTER the
 * disabled-package and exposure verdicts above, of an object otherwise served.
 * Judged by the registry definition the engine judges by, read first (as the
 * relation walk below reads it), the protocol's merged read / copy only when
 * the registry answers nothing. An object neither read holds passes (the engine
 * verbs settle existence and answer `404`); one held WITHOUT a resolvable field
 * set is refused, because no query name can be checked against its columns. A
 * system caller and an outage fall open, as the exposure gate does.
 */
async function assertStdioObjectFieldsJudgeable(
  reads: StdioObjectReads,
  object: string,
  action: string,
  context: ExecutionContext,
): Promise<void> {
  if (context?.isSystem) return;
  // [#36689 S1] Judge by the source the engine judges by: the registry
  // definition first (the read the engine and the HTTP gate use, and the
  // read the relation walk below reads), the protocol's merged read / copy
  // only when the registry answers nothing. Reading the merged copy first
  // could pass an object the registry holds with no field set, or whose copy
  // carries fields the registry does not, leaving the engine to judge nothing.
  let def: ObjectDef | null | undefined = reads.engineObjectDefinition?.(object);
  if (!def) {
    try {
      def = await readObjectDeclaration(reads, object);
    } catch (err) {
      if (isObjectPackageDisabledRefusal(err)) throw err;
      def = undefined; // an outage falls open, as the exposure gate does
    }
  }
  assertObjectFieldsJudgeable(object, action, def ?? undefined, context);
}

/**
 * [#22777] A NESTED-RELATION condition in the caller's filter is evaluated on
 * its TARGET object: the engine lowers it by reading the target as the caller
 * (`ObjectQL.lowerRelationConditions`) and keeps the rows whose related record
 * matched. So each condition's target is asked {@link enforceApiExposure}'s
 * decision for {@link GATED_ACTIONS}`.query` — `list`, because a condition is a
 * predicate over the whole target, the read the target's own filtered query
 * performs — and an unserved target REFUSES the call: dropping the condition
 * would widen the result. The data door asks the same of the same sites
 * (`refuseUnservedRelationTarget`), found by the one walk both doors import
 * (`relationConditionSites`).
 *
 * [#36393] EVERY HOP the engine serves, not the first one only: the engine
 * lowers a condition beneath a condition (`{ c_ref: { b_ref: { … } } }`) up to
 * `RELATION_CONDITION_MAX_HOPS` relationships (`@objectstack/objectql`),
 * reading each related object in turn. So each site's own condition is walked
 * against its target's field map, and every target on the way is asked the
 * whole of {@link enforceApiExposure} (disabled package first, then exposure)
 * at its full position (`where.c_ref.b_ref`), the order the data door's walk
 * asks in. [#36689] A system context is asked the disabled-package question
 * at every hop and the exposure question at none: {@link enforceApiExposure}
 * owns both, and this walk only reaches it. `depth` is a backstop against a self-referential
 * in-process `where`, never the hop limit.
 */
async function enforceRelationTargetExposure(
  reads: StdioObjectReads,
  object: string,
  where: unknown,
  context: ExecutionContext,
  prefix = 'where',
  depth = 0,
): Promise<void> {
  if (where == null || depth > RELATION_CONDITION_WALK_DEPTH) return;
  // [#36689 S1] The field map the engine lowers the condition against, first,
  // as `callData`'s walk reads it: a site the engine would lower is a site
  // found here, where neither the protocol nor the metadata copy holds the
  // definition.
  let def: ObjectDef | null | undefined = reads.engineObjectDefinition?.(object);
  if (!def) {
    try {
      // [#25138] The field map from the definition the gate judged, so a
      // package object's relation conditions are found where it has no copy.
      def = await readObjectDeclaration(reads, object);
    } catch {
      def = undefined; // no field map, no site: the gate above falls open the same way
    }
  }
  for (const site of relationConditionSites(def?.fields, where)) {
    const position = `${prefix}.${site.field}`;
    await enforceApiExposure(reads, site.target, GATED_ACTIONS.query, context, position);
    // The engine runs the condition on the target, so a target of the
    // stored-metadata-body family is asked what a filter of the table itself is
    // asked below ({@link storedMetadataBodyRefusal}, {@link storedMetadataHashRefusal}),
    // after its exposure as there. Hoisted declarations: both are defined further down.
    const familyRefusal = storedMetadataBodyRefusal(site.target, { where: site.condition })
      ?? storedMetadataHashRefusal(site.target, { where: site.condition });
    if (familyRefusal) throw familyRefusal;
    await enforceRelationTargetExposure(reads, site.target, site.condition, context, position, depth + 1);
  }
}

/** [#36393] The relation walk's backstop depth, the data door's and the engine evaluate gate's. */
const RELATION_CONDITION_WALK_DEPTH = 8;

// ---------------------------------------------------------------------------
// [#21207] The stored-metadata-body family, at this engine-only reader
// ---------------------------------------------------------------------------

/**
 * Every column a filter READS of the object it is asked of: each condition
 * key's head segment, and the head of every cross-field comparand
 * (`{ name: { $eq: { $field: 'metadata' } } }` reads `metadata` as surely as a
 * key does), at any depth. A node is visited as a CONDITION (its non-`$` keys
 * are columns) or as a COMPARAND (the value under a column key, where only a
 * `$field` reference is a read), at most once per reading, so a
 * self-referential in-process filter ends and nothing is left unread: there is
 * no depth at which the walk stops.
 *
 * The protocol data door's collector (`collectFilterReads`,
 * `@objectstack/metadata-protocol`), which this package cannot import at run
 * time; `stdio-data-bridge.stored-metadata-comparand.test.ts` holds the two to
 * the same answer.
 */
export function filterFieldReads(root: unknown): string[] {
  const out = new Set<string>();
  const seenAsCondition = new WeakSet<object>();
  const seenAsComparand = new WeakSet<object>();
  const pending: Array<{ node: unknown; condition: boolean }> = [{ node: root, condition: true }];
  while (pending.length > 0) {
    const { node, condition } = pending.pop() as { node: unknown; condition: boolean };
    if (node === null || typeof node !== 'object') continue;
    const seen = condition ? seenAsCondition : seenAsComparand;
    if (seen.has(node)) continue;
    seen.add(node);
    if (Array.isArray(node)) {
      for (const member of node) pending.push({ node: member, condition });
      continue;
    }
    const record = node as Record<string, unknown>;
    if (!condition && typeof record.$field === 'string') out.add(record.$field.split('.')[0] as string);
    for (const [key, value] of Object.entries(record)) {
      if (condition && !key.startsWith('$')) {
        out.add(key.split('.')[0] as string);
        pending.push({ node: value, condition: false });
      } else {
        pending.push({ node: value, condition });
      }
    }
  }
  return [...out];
}

/**
 * Whether a field reference reaches the stored body column — the column itself,
 * or a dotted path whose HEAD segment is that column (a path into the body
 * evaluates the body just the same).
 */
function reachesStoredBody(field: unknown): boolean {
  return typeof field === 'string' && field.split('.')[0] === STORED_METADATA_BODY_COLUMN;
}

/** A refusal to evaluate the stored body column: an `Error` carrying the data door's envelope. */
export interface McpStoredMetadataBodyRefusal extends Error {
  /** ADR-0112 machine code — the one a refused field reference answers on every data door. */
  code: 'INVALID_FIELD';
  status: 400;
  field: string;
  fields: string[];
  object: string;
  /** Which part of the call named the body column. */
  param: 'groupBy' | 'filter' | 'sort' | 'aggregations';
}

/**
 * [#29896] The Data API list door's fourth sort verdict, on this transport: a
 * sort naming a field the served sortability projection calls unsortable,
 * today a field whose author declared `sortable: false`, is refused with the
 * same `400 INVALID_SORT` envelope (`code`, `status`, `httpStatus`, `field`,
 * `fields`, `object`, `param`) before the engine runs the query.
 *
 * `query_records` here hands `orderBy` straight to `engine.find`, which judges
 * only whether a column is stored, so without this the stdio session still
 * sorted by a field the REST and HTTP-MCP doors refuse. Judged by the same
 * {@link resolveObjectSortability} over the object this bridge's
 * `describe_object` serves, never by a second reading of the key. `undefined`
 * when the definition is unreadable (no field map, no verdict), as the
 * ingress door returns early when it cannot resolve the field map.
 */
export function unofferedSortRefusal(
  object: string,
  def: unknown,
  orderBy: ReadonlyArray<{ field?: unknown }> | undefined,
): (Error & Record<string, unknown>) | undefined {
  if (!orderBy || orderBy.length === 0 || !def || typeof def !== 'object') return undefined;
  const projection = resolveObjectSortability(def).fields;
  const refused = orderBy
    .map((node) => (typeof node?.field === 'string' ? node.field : ''))
    .filter((f) => f !== '' && !f.includes('.') && projection[f]?.sortable === false);
  if (refused.length === 0) return undefined;
  const first = refused[0];
  const err = new Error(
    `Query parameter 'orderBy' sorts by '${first}', a field on '${object}' that declares \`sortable: false\``
      + (refused.length > 1 ? ` (also: ${refused.slice(1).join(', ')})` : '')
      + '. It was not applied: the query was not run. The object\'s author chose not to offer a sort on this'
      + ' field. Sort by another field, or remove `sortable: false` from the field to make it sortable.',
  ) as Error & Record<string, unknown>;
  err.code = 'INVALID_SORT';
  err.status = 400;
  err.httpStatus = 400;
  err.field = first;
  err.fields = refused;
  err.object = object;
  err.param = 'orderBy';
  return err;
}

/**
 * The refusal for a read of a stored-metadata-body table (`sys_metadata` /
 * `sys_metadata_history`) whose call would EVALUATE the stored body column
 * rather than serve it, or `undefined` when there is none to make.
 *
 * The stored body is served only as its type's read projection (see
 * {@link serveStoredMetadataRows}); a call that groups by it, filters or sorts
 * on it, or aggregates over it runs the engine against the STORED bytes, where
 * the projection cannot reach: a group key would be a whole stored body, a
 * predicate answers a guess about withheld credential material row by row, and
 * an order or an aggregate is computed over the same bytes. So each is refused
 * before the engine is asked — the posture the protocol's data door and the
 * analytics door take for the same column, in the same envelope:
 * `INVALID_FIELD` / 400, naming the field, the object and the offending part.
 *
 * Judged in the data door's order — grouping first, then filter, then sort —
 * with the aggregate members last. A filter is collected from the call's
 * `where` and from each aggregation's own `filter`.
 */
export function storedMetadataBodyRefusal(
  object: string,
  opts: {
    where?: unknown;
    orderBy?: ReadonlyArray<{ field?: unknown }>;
    groupBy?: ReadonlyArray<unknown>;
    aggregations?: ReadonlyArray<{ field?: unknown; filter?: unknown }>;
  },
): McpStoredMetadataBodyRefusal | undefined {
  if (!isStoredMetadataBodyObject(object)) return undefined;
  const make = (param: McpStoredMetadataBodyRefusal['param'], doing: string): McpStoredMetadataBodyRefusal => {
    const err = new Error(
      `Cannot ${doing} '${object}' by '${STORED_METADATA_BODY_COLUMN}' (${param}): the query was not run. `
        + `The '${STORED_METADATA_BODY_COLUMN}' column holds a stored metadata body, which this door serves only as `
        + `its type's read projection, with stored credential material withheld; ${doing === 'filter'
          ? 'a filter on it evaluates the stored body row by row, which would answer guesses about the withheld material'
          : `to ${doing} by it is to compute over the same stored bytes`}. `
        + `Use '${STORED_METADATA_TYPE_COLUMN}', 'name' or another scalar column instead, and read bodies with a plain query.`,
    ) as McpStoredMetadataBodyRefusal;
    err.code = 'INVALID_FIELD';
    err.status = 400;
    err.field = STORED_METADATA_BODY_COLUMN;
    err.fields = [STORED_METADATA_BODY_COLUMN];
    err.object = object;
    err.param = param;
    return err;
  };

  const groupFields = (opts.groupBy ?? []).map((entry) =>
    entry && typeof entry === 'object' && !Array.isArray(entry) ? (entry as { field?: unknown }).field : entry,
  );
  if (groupFields.some(reachesStoredBody)) return make('groupBy', 'group');

  const aggregations = Array.isArray(opts.aggregations) ? opts.aggregations : [];
  const filterFields = [
    ...filterFieldReads(opts.where),
    ...aggregations.flatMap((a) => filterFieldReads(a?.filter)),
  ];
  if (filterFields.some(reachesStoredBody)) return make('filter', 'filter');

  const sortFields = (Array.isArray(opts.orderBy) ? opts.orderBy : []).map((entry) => entry?.field);
  if (sortFields.some(reachesStoredBody)) return make('sort', 'sort');

  if (aggregations.some((a) => reachesStoredBody(a?.field))) return make('aggregations', 'aggregate');
  return undefined;
}

/**
 * [#21207] The stored CONTENT-HASH columns of the same two tables: `checksum`
 * (both) and the history table's `previous_checksum` (the parent's hash).
 *
 * Each is the canonical SHA-256 of the WHOLE stored body — withheld credential
 * material included — kept as-is at rest. The engine returns it as stored, so
 * this engine-only reader served it raw beside the projected body: an offline
 * verifier for a guess at the withheld material, and an online one when
 * filtered on. Per the maintainer's ruling on #21207 this transport serves the
 * crypto provider's KEYED digest of it ({@link serveStoredMetadataHashes}) and
 * refuses to evaluate it ({@link storedMetadataHashRefusal}) — the protocol
 * data door's answer for the same columns
 * (`@objectstack/metadata-protocol`'s `STORED_METADATA_HASH_COLUMNS`, which this
 * package cannot import; `stored-metadata-body-family.pin.test.ts` pins the
 * list to the object definitions).
 */
export const STORED_METADATA_HASH_COLUMNS: readonly string[] = Object.freeze(['checksum', 'previous_checksum']);

/**
 * [#21207] The history table's change note, which can QUOTE a stored content
 * hash (`publish draft (hash …)` on rows written before the publish door stated
 * its own message): served with each quote in its served form, never evaluated.
 */
export const STORED_METADATA_HASH_NOTE_COLUMN = 'change_note';

/** Every column that holds or can quote a stored content hash. */
const HASH_BEARING_COLUMNS: readonly string[] = [...STORED_METADATA_HASH_COLUMNS, STORED_METADATA_HASH_NOTE_COLUMN];

/** An unkeyed content hash quoted in free text (the keyed form's `hmac-sha256:` prefix is not one). */
const QUOTED_STORED_HASH = /(?<![\w-])sha256:[0-9a-f]{64}/g;

/** Free text with each quoted stored hash keyed, or `(withheld)` with no provider. */
async function serveStoredHashTokens(text: string, digest: StoredHashDigest | undefined): Promise<string> {
  const quoted = text.match(QUOTED_STORED_HASH);
  if (!quoted) return text;
  const served = new Map<string, string>();
  for (const stored of new Set(quoted)) served.set(stored, digest ? await digest(stored) : '(withheld)');
  return text.replace(QUOTED_STORED_HASH, (stored) => served.get(stored) as string);
}

/** The hash-bearing column a field reference reaches — the column, or a dotted path headed by it. */
function hashColumnOf(field: unknown): string | undefined {
  if (typeof field !== 'string') return undefined;
  const head = field.split('.')[0] as string;
  return HASH_BEARING_COLUMNS.includes(head) ? head : undefined;
}

/**
 * [#21207] The refusal for a read of a stored-metadata table whose call would
 * EVALUATE a content-hash column — a grouping (whose keys would serve the
 * stored values), a filter (a guessed hash matches its row) or a sort — or
 * `undefined` when none is named. Same envelope as
 * {@link storedMetadataBodyRefusal} (`INVALID_FIELD` / 400, naming the field,
 * the object and the part), judged in the same order, and naming the columns
 * that remain usable.
 */
export function storedMetadataHashRefusal(
  object: string,
  opts: {
    where?: unknown;
    orderBy?: ReadonlyArray<{ field?: unknown }>;
    groupBy?: ReadonlyArray<unknown>;
    aggregations?: ReadonlyArray<{ field?: unknown; filter?: unknown }>;
  },
): McpStoredMetadataBodyRefusal | undefined {
  if (!isStoredMetadataBodyObject(object)) return undefined;
  const make = (param: 'groupBy' | 'filter' | 'sort', column: string): McpStoredMetadataBodyRefusal => {
    const doing = param === 'groupBy' ? 'group' : param;
    const err = new Error(
      `Cannot ${doing} '${object}' by '${column}' (${param}): the query was not run. The '${column}' column `
        + `${column === STORED_METADATA_HASH_NOTE_COLUMN ? 'can quote' : 'holds'} `
        + `the stored content hash of a metadata body, computed over withheld credential material too, so this door `
        + `serves it only in keyed form; ${param === 'filter'
          ? 'a filter on it compares a guess against the stored hash row by row, which confirms the guess'
          : param === 'groupBy' ? 'a group key would serve the stored value itself' : 'a sort on it orders by the stored values'}. `
        + `Use '${STORED_METADATA_TYPE_COLUMN}', 'name', 'state' or another scalar column instead.`,
    ) as McpStoredMetadataBodyRefusal;
    err.code = 'INVALID_FIELD';
    err.status = 400;
    err.field = column;
    err.fields = [column];
    err.object = object;
    err.param = param;
    return err;
  };
  for (const entry of opts.groupBy ?? []) {
    const column = hashColumnOf(
      entry && typeof entry === 'object' && !Array.isArray(entry) ? (entry as { field?: unknown }).field : entry,
    );
    if (column) return make('groupBy', column);
  }
  const aggregations = Array.isArray(opts.aggregations) ? opts.aggregations : [];
  for (const field of [...filterFieldReads(opts.where), ...aggregations.flatMap((a) => filterFieldReads(a?.filter))]) {
    const column = hashColumnOf(field);
    if (column) return make('filter', column);
  }
  for (const entry of Array.isArray(opts.orderBy) ? opts.orderBy : []) {
    const column = hashColumnOf(entry?.field);
    if (column) return make('sort', column);
  }
  return undefined;
}

/**
 * [#21207] Serve one row of `object` with its stored content-hash columns in
 * their served form: each the keyed digest of the stored value, a `null` kept
 * `null` — and both columns OMITTED when no crypto provider is registered. ⛔
 * Never the stored value. Rows of every other object, and rows carrying
 * neither column, are returned by reference. A failing digest is not caught:
 * the read fails rather than serving what it exists to replace.
 *
 * Exported within the package for the ADR-0101 record resource (`plugin.ts`),
 * which serves through the same helpers as `bridge.get`.
 */
export async function serveStoredMetadataHashes<T>(
  object: string,
  row: T,
  digest: StoredHashDigest | undefined,
): Promise<T> {
  if (!isStoredMetadataBodyObject(object) || !row || typeof row !== 'object' || Array.isArray(row)) return row;
  const record = row as Record<string, unknown>;
  if (!HASH_BEARING_COLUMNS.some((column) => column in record)) return row;
  const out: Record<string, unknown> = { ...record };
  for (const column of STORED_METADATA_HASH_COLUMNS) {
    if (!(column in out)) continue;
    const stored = out[column];
    if (!digest || (stored !== null && typeof stored !== 'string')) delete out[column];
    else out[column] = stored === null ? null : await digest(stored);
  }
  const note = out[STORED_METADATA_HASH_NOTE_COLUMN];
  if (typeof note === 'string') out[STORED_METADATA_HASH_NOTE_COLUMN] = await serveStoredHashTokens(note, digest);
  return out as T;
}

/**
 * The field projection to hand the engine for a read of `object`, given the
 * caller's own.
 *
 * The body's redactor is chosen by the row's `type`, so a projection naming the
 * body column without the type column would leave nothing to choose with — the
 * body would then be withheld whole (fail-closed) rather than projected. The
 * type column is read too in that case, and `addedType` tells the caller to
 * take it back off the served rows, so the caller gets exactly the columns it
 * named: the data door's answer for the same projection. Every other
 * projection, and every object outside the family, passes through unchanged.
 */
export function storedMetadataBodyReadFields(
  object: string,
  fields: string[] | undefined,
): { fields: string[] | undefined; addedType: boolean } {
  if (!isStoredMetadataBodyObject(object) || !Array.isArray(fields)) return { fields, addedType: false };
  if (!fields.includes(STORED_METADATA_BODY_COLUMN) || fields.includes(STORED_METADATA_TYPE_COLUMN)) {
    return { fields, addedType: false };
  }
  return { fields: [...fields, STORED_METADATA_TYPE_COLUMN], addedType: true };
}

/**
 * Serve one row of `object` as read through the engine: on a stored-metadata-body
 * table its body becomes the body's type's read projection, through the family's
 * ONE projection (`redactStoredMetadataRow`, `@objectstack/spec/kernel`) — the
 * same object the protocol's data door and every `/meta` read serve, with stored
 * credential material withheld, and the body omitted when it cannot be judged.
 * Every other column, and every row of any other object, is returned as the
 * engine returned it. ⛔ A throwing redactor is not caught: the read fails
 * rather than serving what the projection exists to withhold.
 *
 * Exported within the package for the ADR-0101 record resource (`plugin.ts`),
 * the one read path on this transport that does not go through the bridge —
 * the reason {@link enforceApiExposure} is exported too.
 */
export function serveStoredMetadataRow<T>(object: string, row: T, opts?: { dropType?: boolean }): T {
  if (!isStoredMetadataBodyObject(object) || !row || typeof row !== 'object' || Array.isArray(row)) return row;
  const served = redactStoredMetadataRow(object, row) as Record<string, unknown>;
  if (opts?.dropType !== true) return served as T;
  const { [STORED_METADATA_TYPE_COLUMN]: _type, ...rest } = served;
  return rest as T;
}

/** {@link serveStoredMetadataRow} over the rows of one read. */
export function serveStoredMetadataRows(
  object: string,
  rows: Array<Record<string, unknown>>,
  opts?: { dropType?: boolean },
): Array<Record<string, unknown>> {
  if (!isStoredMetadataBodyObject(object)) return rows;
  return rows.map((row) => serveStoredMetadataRow(object, row, opts));
}

/**
 * The API-key management rule on this transport: a write to `sys_api_key` is
 * refused `403 PERMISSION_DENIED` (`apiKeyManagementCredentialRefusal`,
 * `@objectstack/core`, whose docblock carries the rule), thrown as the error
 * the tool layer renders, like the exposure refusals beside it.
 *
 * The credential is `'api_key'` by construction: this transport admits its
 * principal from `OS_MCP_STDIO_API_KEY` and from nothing else (ADR-0101,
 * `resolveStdioExecutionContext` in `plugin.ts`), and the envelope carries no
 * credential to read. That principal is never the system context, so the rule
 * reads no elevation flag: it has none to grant. Asked after the exposure
 * gate, so an operation the object does not expose keeps its `405`, and before
 * the engine is asked anything.
 */
function enforceApiKeyManagementCredential(object: string, action: string): void {
  const refusal = apiKeyManagementCredentialRefusal({ object, operation: action, credential: 'api_key' });
  if (refusal) throw refusal;
}

/**
 * [#35137] The field names a {@link describeServedObject} answer lists, in its
 * order: the served-schema half of `fieldVisibilityOf`. The HTTP twin is
 * `describedFieldNames` in `packages/runtime/src/domains/mcp.ts`.
 */
function describedFieldNames(described: Record<string, unknown>): string[] {
  const fields = described.fields;
  return Array.isArray(fields)
    ? fields.map((f) => String((f as { name?: unknown } | null)?.name ?? '')).filter(Boolean)
    : [];
}

/**
 * The caller's write payload without the keys the engine reported dropped
 * (`onFieldsDropped`), for the `create` and `update` answers: a dropped key
 * echoed from the payload would answer a value the write never stored. A
 * `stored_expression` key is dropped here too; the write result carries the
 * value the engine stored in its place.
 */
function withoutDroppedKeys(
  data: Record<string, unknown>,
  dropped: readonly DroppedFieldsEvent[],
): Record<string, unknown> {
  if (dropped.length === 0) return data;
  const out = { ...data };
  for (const event of dropped) for (const field of event.fields) delete out[field];
  return out;
}

/**
 * The `droppedFields` member of a write answer, as the protocol's `createData`
 * and `updateData` answer it behind the HTTP bridge (`CreateDataResponseSchema`,
 * `UpdateDataResponseSchema`): present only when the engine dropped a key.
 */
function droppedFieldsMember(dropped: DroppedFieldsEvent[]): { droppedFields?: DroppedFieldsEvent[] } {
  return dropped.length > 0 ? { droppedFields: dropped } : {};
}

/**
 * Build the stdio transport's principal-bound data bridge.
 *
 * `aggregate` is attached only when the engine implements it, so a partial
 * engine degrades to the same "no `aggregate_records` tool" outcome the HTTP
 * bridge produces — the graceful-degradation contract `McpDataBridge` declares,
 * honoured rather than re-decided.
 */
/**
 * [ADR-0150 D2/D6, addendum 2026-11-25] The manifest namespace of the package
 * `packageId` names, from the engine's registry (`getPackage`), or `undefined`:
 * an engine with no registry, or an id with no package record. A pack whose
 * package cannot be placed is then spelt by its bare name.
 */
function installedPackageNamespaceOf(engine: unknown, packageId: string): string | undefined {
  let manifest: { namespace?: unknown } | undefined;
  try {
    const registry = (engine as { registry?: { getPackage?(id: string): unknown } } | undefined)?.registry;
    manifest = (registry?.getPackage?.(packageId) as { manifest?: { namespace?: unknown } } | undefined)?.manifest;
  } catch {
    return undefined;
  }
  return typeof manifest?.namespace === 'string' && manifest.namespace !== '' ? manifest.namespace : undefined;
}

export function createStdioDataBridge(deps: StdioDataBridgeDeps): McpDataBridge {
  const { engine, metadataService, protocol, resolvePrincipal, keyedDigest, security, schemaReadDelegates } = deps;
  // [#25138] One definition source for the gate, the relation-target gate and
  // the write-response strip, and one listing for discovery.
  // [#36689] …and the disabled-package question, asked of the engine's
  // registry for every caller ({@link engineObjectPackageDisabled}).
  const reads: StdioObjectReads = {
    metadataService,
    protocol,
    isObjectPackageDisabled: engineObjectPackageDisabled(engine),
    // [#36689 S1] …and the field map the relation walk finds sites in.
    engineObjectDefinition: engineObjectDefinition(engine),
  };
  // [#25245] …and that listing is the view the object resources read too.
  const objectView = stdioObjectView(reads);
  // [ADR-0106 D1/D5] …served to the principal through the object-schema mask:
  // the view discovery answers from. The gates below read `objectView` whole.
  const servedView = callerObjectView(objectView, { resolvePrincipal, security, schemaReadDelegates });

  // [#34872 · #34995] …and in the locale this transport speaks
  // ({@link servedLocaleObjectView}): the view the object tools describe
  // from, through the wrapper `plugin.ts` puts on the view the
  // `objectstack://objects` resources read, so the two answer alike.
  const localizedView = servedLocaleObjectView(servedView, { i18n: deps.i18n, protocol });
  /**
   * [#35707] The same view for one tool call that says a translation fault on
   * its answer: `report` is told the fault's sentence.
   */
  const localizedViewReporting = (report: (warning: string) => void) =>
    servedLocaleObjectView(servedView, { i18n: deps.i18n, protocol, reportTranslationFault: report });

  /** The `list_objects` summaries of `view`'s objects. */
  const summariesOf = async (view: McpObjectView): Promise<McpObjectSummary[]> =>
    ((await view.listObjects()) as ObjectDef[]).map((o) => ({
      name: o.name,
      label: o.label ?? o.name,
      ...authoredDescription(o),
      fieldCount: o.fields ? Object.keys(o.fields).length : undefined,
    }));

  /**
   * `describe_object`'s answer for the principal: the object as they are
   * served it ({@link callerObjectView}), [#34872] in the locale this
   * transport speaks ({@link servedLocaleObjectView}), [#32435] each field and
   * rule carrying what a write needs ({@link describeServedObject}), with
   * `readonly` judged on the declaration that view masked
   * ({@link readObjectWithDeclaration}; `declared` is read for that verdict
   * alone). `null` for an object not served. [#35137] Also the served-schema
   * half of `fieldVisibilityOf`, so the fields `withheldFields` may name are
   * exactly the ones this answer lists.
   */
  const describeForPrincipal = async (name: string): Promise<Record<string, unknown> | null> => {
    // [#35707] A translation fault is said on the answer, as `translationWarning`.
    let translationWarning: string | undefined;
    const view = localizedViewReporting((warning) => { translationWarning = warning; });
    const { served: def, declared } = await readObjectWithDeclaration(view, name);
    if (!def) return null;
    // The field list is an ARRAY here, not the stored map: `validate_expression`
    // reads `Array.isArray(def.fields)` off this very value, and the HTTP
    // bridge projects the same shape. A map would type-check and silently
    // leave that tool with zero fields in scope.
    const described = describeServedObject(def as ServedObjectDef, declared as ServedObjectDef);
    return translationWarning === undefined ? described : { ...described, translationWarning };
  };

  const bridge: McpDataBridge = {
    async listObjects(): Promise<McpObjectSummary[]> {
      // [#25138] The protocol's merged listing ({@link readMergedObjects}),
      // [ADR-0106] as the principal is served it, so `fieldCount` counts the
      // fields that exist for them ({@link callerObjectView}).
      // [#34721] …and the object's authored `description`, as the HTTP twin serves it.
      // [#34872] …in the locale this transport speaks ({@link servedLocaleObjectView}).
      return summariesOf(localizedView);
    },

    /**
     * [#6504] `listObjects` with the completeness verdict attached, so the
     * `list_objects` tool can withhold `totalCount` on a known-partial read.
     *
     * The resolver above is reused rather than re-implemented: the items are
     * whatever `listObjects()` answers, and only the verdict is asked of
     * `listDiagnosed('object')` — see {@link diagnoseObjectListRead} for why
     * this composition, and not resolving the items through the diagnosed read,
     * is the correct one.
     */
    async listObjectsDiagnosed(): Promise<DiagnosedObjectListing<McpObjectSummary>> {
      // [#35707] `listObjects`' summaries, with a translation fault said as `translationWarning`.
      let translationWarning: string | undefined;
      const objects = await summariesOf(localizedViewReporting((warning) => { translationWarning = warning; }));
      const { degraded, errors } = await diagnoseObjectListRead(metadataService);
      return { objects, degraded, errors, ...(translationWarning === undefined ? {} : { translationWarning }) };
    },

    // [#32442, ruling A] The read opt-in of a system object, judged by
    // `isAiReadExposed` over its whole definition (the view the gates read,
    // not the masked one discovery serves), as on the HTTP bridge. The read
    // tools then read it through the engine as the principal, under every
    // gate below, so this admits the object and nothing else.
    async aiReadExposed(name: string): Promise<boolean> {
      return isAiReadExposed(await objectView.getObject(name));
    },

    // [#25138] Answered from the listing `list_objects` serves
    // ({@link readMergedObjects}), so every object an agent is listed it can
    // describe, and a name the listing omits (a disabled package's object among
    // them) is "not found" here too, as on the HTTP bridge.
    // [ADR-0106 D1/D5] …as the principal is served it ({@link callerObjectView}).
    // …and `readonly` judged on the declaration that view masked, as the HTTP
    // twin judges it ({@link readObjectWithDeclaration}): only that boolean
    // is read off the declaration.
    async describeObject(name: string): Promise<unknown | null> {
      return describeForPrincipal(name);
    },

    // [#28715] From the object `describeObject` reads: the protocol's served
    // object, where a picklist-bound field carries its list's resolved
    // `options`, so the served-form predicate is the one that matches.
    // [ADR-0106 D1] …the principal's object, so no field it cannot read is named.
    async optionFieldsOf(name: string): Promise<readonly string[] | null> {
      const def = (await servedView.getObject(name)) as ObjectDef | undefined;
      if (!def) return null;
      return Object.entries(def.fields ?? {})
        .filter(([, f]) => declaresOptions(f))
        .map(([key]) => key);
    },

    // [#32872] The object `describeObject` reads, whole: what
    // `validate_expression` hands the publish gate's own passes at a
    // validation rule or a formula field. Rendered to nobody; the tool answers
    // the gate's findings only.
    // [ADR-0106 D1] …the principal's object, so no field it cannot read is judged.
    async servedObjectDefinitionOf(name: string): Promise<Record<string, unknown> | null> {
      const def = (await servedView.getObject(name)) as Record<string, unknown> | undefined;
      return def ?? null;
    },

    // The same object in the locale this transport speaks
    // ({@link servedLocaleObjectView}, the view `describe_object` reads): what
    // `query_records` and `aggregate_records` label option values and their
    // `source` line with, as the HTTP twin does.
    async localizedObjectDefinitionOf(name: string): Promise<Record<string, unknown> | null> {
      const def = (await localizedView.getObject(name)) as Record<string, unknown> | undefined;
      return def ?? null;
    },

    async query(object, opts) {
      const context = await resolvePrincipal();
      await enforceApiExposure(reads, object, GATED_ACTIONS.query, context);
      await assertStdioObjectFieldsJudgeable(reads, object, GATED_ACTIONS.query, context);
      // [#22777] …and each nested-relation condition's target, before the engine reads it.
      await enforceRelationTargetExposure(reads, object, opts?.where, context);
      // [latest per group] The partition and order fields are sort keys to
      // every sort verdict below, as the engine judges them.
      const latestPerKeys = opts?.latestPer
        ? [
          ...opts.latestPer.by.map((field) => ({ field, order: 'asc' as const })),
          ...opts.latestPer.orderBy,
        ]
        : [];
      const judgedOrderBy = latestPerKeys.length > 0 ? [...(opts?.orderBy ?? []), ...latestPerKeys] : opts?.orderBy;
      // [#21207] After the exposure gate, before the engine: a filter or sort
      // on a stored metadata body is refused rather than evaluated.
      const bodyRefusal = storedMetadataBodyRefusal(object, { where: opts?.where, orderBy: judgedOrderBy });
      if (bodyRefusal) throw bodyRefusal;
      // [#21207] …and the same for a stored content-hash column.
      const hashRefusal = storedMetadataHashRefusal(object, { where: opts?.where, orderBy: judgedOrderBy });
      if (hashRefusal) throw hashRefusal;
      // [#29896] …and a sort on a field its author declared `sortable: false`,
      // the list door's fourth sort verdict, judged by the served projection.
      if (judgedOrderBy && judgedOrderBy.length > 0) {
        const sortRefusal = unofferedSortRefusal(object, await objectView.getObject(object), judgedOrderBy);
        if (sortRefusal) throw sortRefusal;
      }
      // A filter or sort on an `internal: true` field is refused by the engine
      // itself (see the module header), after the refusals above, as the
      // data door orders them.
      const read = storedMetadataBodyReadFields(object, opts?.fields);
      const query: Record<string, unknown> = {};
      if (opts?.where) query.where = opts.where;
      if (read.fields) query.fields = read.fields;
      if (opts?.orderBy) query.orderBy = opts.orderBy;
      if (typeof opts?.limit === 'number') query.limit = opts.limit;
      if (typeof opts?.offset === 'number') query.offset = opts.offset;
      // [#35145] `expand`, built as the data door builds it (`stdioExpandMap`).
      if (Array.isArray(opts?.expand) && opts.expand.length > 0) {
        const expand = await stdioExpandMap(reads, object, (await servedView.getObject(object)) as ObjectDef | undefined, opts.expand);
        if (expand) query.expand = expand;
      }
      // [#21207] The content-hash columns are served keyed, or not at all.
      const digest = keyedDigest?.();
      if (opts?.latestPer) {
        // [latest per group] One row per group, on the engine's own read
        // option: at most `limit` groups, read with one row more so the answer
        // says whether more groups exist; no `total`, since a row count is no
        // group count. The engine sets the outcome when its driver served the
        // window; a read that comes back without it is no answer.
        const limit = typeof opts.limit === 'number' ? opts.limit : undefined;
        if (limit === undefined) throw new Error(`query_records on '${object}' with latestPer needs a limit.`);
        const latestPer: { by: string[]; orderBy: Array<{ field: string; order: 'asc' | 'desc' }>; outcome?: { kind?: unknown } } = {
          by: opts.latestPer.by,
          orderBy: opts.latestPer.orderBy,
        };
        const found = unwrapRows(await engine.find(object, { ...query, limit: limit + 1 }, {
          context,
          [STDIO_LATEST_PER]: latestPer,
        } as Parameters<IDataEngine['find']>[2]));
        if (latestPer.outcome?.kind !== 'served') {
          throw new Error(`query_records on '${object}' with latestPer: the read was not served as one row per group.`);
        }
        const page = found.slice(0, limit);
        const latestRecords = await Promise.all(
          serveStoredMetadataRows(object, page, { dropType: read.addedType }).map((row) => serveStoredMetadataHashes(object, row, digest)),
        );
        return { object, records: latestRecords, hasMore: found.length > limit };
      }
      const records = await Promise.all(
        serveStoredMetadataRows(object, unwrapRows(await engine.find(object, query, { context })), {
          dropType: read.addedType,
        }).map((row) => serveStoredMetadataHashes(object, row, digest)),
      );
      // [#35138] The page facts the data door answers (`findData`): a paged
      // read is counted under the same filter, as the caller, so `total` is
      // the match total and `hasMore` says whether rows remain past this page.
      // Before, a capped page answered `total: records.length` and claimed to
      // be the whole set. ⛔ A total this bridge did not count is never stated:
      // a count that fails leaves `total` out, and `hasMore` answers from the
      // page alone, the door's `$count=false` arm (a full page may have more).
      const limit = typeof opts?.limit === 'number' ? opts.limit : undefined;
      const offset = typeof opts?.offset === 'number' && opts.offset > 0 ? opts.offset : 0;
      if (limit === undefined && offset === 0) return { object, records, total: records.length, hasMore: false };
      let counted: number;
      try {
        counted = await engine.count(object, opts?.where ? { where: opts.where } : {}, { context });
      } catch {
        return { object, records, hasMore: limit !== undefined && records.length >= limit };
      }
      return { object, records, total: counted, hasMore: offset + records.length < counted };
    },

    /**
     * [#35137] The two answers `query_records` and `get_record` name withheld
     * fields from ({@link McpFieldVisibility}), both asked as the principal:
     * the field names `describe_object` lists for them, read off the very
     * answer it serves ({@link describeForPrincipal}, so whatever it leaves
     * out is left out here too), and the security service's readable answer.
     * No security service, an object not served, or no readable answer:
     * `undefined`, and nothing is named.
     */
    async fieldVisibilityOf(object: string): Promise<McpFieldVisibility | undefined> {
      const surface = security?.();
      if (typeof surface?.getReadableFields !== 'function') return undefined;
      const context = await resolvePrincipal();
      const described = await describeForPrincipal(object);
      if (!described) return undefined;
      const readable = await surface.getReadableFields(object, context);
      if (!Array.isArray(readable)) return undefined;
      return { served: describedFieldNames(described), readable };
    },

    async get(object, id) {
      const context = await resolvePrincipal();
      await enforceApiExposure(reads, object, GATED_ACTIONS.get, context);
      await assertStdioObjectFieldsJudgeable(reads, object, GATED_ACTIONS.get, context);
      // `null` rather than a throw: `get_record` branches on a nullish record
      // and refuses it with the shared `recordNotFoundError`, the value the
      // HTTP bridge's `get` throws, so the two doors answer one coded 404.
      // [#21207] A stored metadata body is served as its type's projection,
      // and its stored content hash keyed (or not at all).
      return serveStoredMetadataHashes(
        object,
        serveStoredMetadataRow(object, await findById(engine, object, id, context)),
        keyedDigest?.(),
      );
    },

    // [#35138] The locale ladder for a sentence the record tools compose
    // (`ifNotRecorded`): the principal's, the ladder the dataset tools'
    // `nextStep` reads on this door (`userTextLocalesOf`), then the i18n
    // service's default, the locale this transport's `/meta` translation
    // speaks ({@link defaultLocaleSources}). An i18n service this host cannot
    // resolve, or whose default read throws, adds no rung.
    async userTextLocales(): Promise<readonly string[]> {
      const ladder = userTextLocalesOf(await resolvePrincipal());
      let fallback: string | undefined;
      try {
        fallback = metaRequestLocale(undefined, deps.i18n?.());
      } catch {
        fallback = undefined;
      }
      return fallback !== undefined ? [...ladder, fallback] : ladder;
    },

    ...(deps.organizationCurrency ? { organizationCurrency: deps.organizationCurrency } : {}),

    async create(object, data) {
      const context = await resolvePrincipal();
      await enforceApiExposure(reads, object, GATED_ACTIONS.create, context);
      enforceApiKeyManagementCredential(object, GATED_ACTIONS.create);
      // [#28782] A record stored under a parent roll-up the engine could not
      // recompute (`ERR_SUMMARY_RECOMPUTE`, carrying `written`) builds this
      // bridge's answer and carries it on the refusal (#28781's carrier), so
      // the `create_record` tool answers the create it is.
      let stale: SummaryRecomputeRefusal | undefined;
      let written: Record<string, unknown> | undefined;
      // The engine's verdict on the caller's keys it did not store (a
      // `readonly` column, a roll-up `summary`, a formula…), answered as
      // `droppedFields` through the listener the protocol's `createData` wires
      // behind the HTTP bridge, so both transports say the same thing.
      const dropped: DroppedFieldsEvent[] = [];
      try {
        written = (await engine.insert(object, data, {
          context,
          onFieldsDropped: (e: DroppedFieldsEvent) => { dropped.push(e); },
        })) as Record<string, unknown> | undefined;
      } catch (e) {
        stale = staleSummaryRefusalOrThrow(e);
        written = stale.written as Record<string, unknown> | undefined;
      }
      // The caller's payload fills keys the write result omits, minus every key
      // the engine dropped: echoed, a dropped value would read as stored (a
      // `readonly` column with no default, a `min` roll-up seeded empty).
      const record = { ...withoutDroppedKeys(data, dropped), ...(written ?? {}) };
      // [#8497] `written` is the engine's WRITE result, which since #7823 keeps
      // the stored row whole — flagged columns included. This is a generic data
      // mouth answering an external caller, so it owns the response-body half
      // of the `internal: true` guarantee (#7728) exactly as the protocol
      // ingress and the REST batch arm do. Measured before the fix: a create
      // returned `vault_secret` verbatim in `record`.
      // [#25138] By the definition the gate judged: the metadata service's copy
      // is absent for a package's boot-registered object on an `environmentId`
      // kernel, and with no schema the helper masks and omits nothing.
      omitInternalFieldsFromWriteResponse(await readObjectDeclaration(reads, object), record);
      const answer = { object, id: record.id, record, ...droppedFieldsMember(dropped) };
      if (stale) throw withEarnedAnswer(stale, answer);
      return answer;
    },

    async update(object, id, data) {
      const context = await resolvePrincipal();
      // Before the existence probe, not after: refusing on exposure vs. on a
      // miss is an observable difference, so gating second would answer "that
      // id names no row" for an object the author declared unexposed.
      await enforceApiExposure(reads, object, GATED_ACTIONS.update, context);
      enforceApiKeyManagementCredential(object, GATED_ACTIONS.update);
      const existing = await findById(engine, object, id, context);
      // The "this id names no row" refusal, raised BEFORE the write is
      // attempted — a write path that answered success for an id that matched
      // nothing is the #5138/#5581 defect the HTTP path already paid for: an
      // integrator reading a success receipt records the change as landed.
      // `registerObjectTools` turns a throw into a tool error, so the caller
      // is told. [commit 4810dd628] Throws the repo's ONE not-found envelope
      // (`recordNotFoundError`, `@objectstack/core`) rather than a bare
      // `Error`, so a stdio caller sees the same `RECORD_NOT_FOUND` / 404 the
      // HTTP bridge's `callData` path throws for the identical miss.
      if (!existing) throw recordNotFoundError(object, id);
      // [#28844] An update the engine applied but whose parent roll-up it could
      // not recompute (`ERR_SUMMARY_RECOMPUTE`) answers the update it is,
      // attached to the refusal by #28781's carrier as `create` does; every
      // other throw, a refusal before the write among them, propagates as is.
      let stale: SummaryRecomputeRefusal | undefined;
      // The engine's verdict on the patch keys it did not store, answered as
      // `droppedFields` as the protocol's `updateData` answers it (see `create`).
      const dropped: DroppedFieldsEvent[] = [];
      try {
        await engine.update(object, data, {
          where: { id },
          context,
          onFieldsDropped: (e: DroppedFieldsEvent) => { dropped.push(e); },
        });
      } catch (e) {
        stale = staleSummaryRefusalOrThrow(e);
      }
      // The read-path row under the caller's patch, minus every key the engine
      // dropped: the stored value of such a field is the one that stands.
      const record = { ...(existing as Record<string, unknown>), ...withoutDroppedKeys(data, dropped) };
      // [#8497] The engine's update RESULT is deliberately discarded here (this
      // arm echoes the read-path row plus the caller's own patch), so no STORED
      // flagged value can reach this line. The strip still runs, for the one
      // remaining way an `internal: true` key can appear in the body: the
      // caller put it in `data`. Echoing it back would answer a read of a field
      // the flag says is never returned — using the caller's own bytes as the
      // oracle for whether their guess matched storage. Cheap, and it makes the
      // property literally true on every verb of this bridge rather than true-
      // by-argument on one.
      omitInternalFieldsFromWriteResponse(await readObjectDeclaration(reads, object), record);
      const answer = { object, id, record, ...droppedFieldsMember(dropped) };
      if (stale) throw withEarnedAnswer(stale, answer);
      return answer;
    },

    // [ADR-0151 D3 rule 3] The delete tools' caller fact: this transport's
    // principal, re-resolved at the call like every member here (a revoked key
    // throws, and the tool answers that throw), projected to the two members
    // the delete tools judge. The key's identity is the only source: an AI
    // service account's key is assembled `principalKind: 'agent'` with no
    // `onBehalfOf`, which a stdio key cannot carry.
    async callerPrincipal() {
      const context = await resolvePrincipal();
      return callerPrincipalOf(context);
    },

    async remove(object, id, { expectedVersion }: { expectedVersion?: string } = {}) {
      const context = await resolvePrincipal();
      // Gated before the probe, for the reason `update` states.
      await enforceApiExposure(reads, object, GATED_ACTIONS.remove, context);
      enforceApiKeyManagementCredential(object, GATED_ACTIONS.remove);
      const existing = await findById(engine, object, id, context);
      // Same shared envelope as `update`, above.
      if (!existing) throw recordNotFoundError(object, id);
      // [#48181] A delete a person confirmed: the record as they were shown it,
      // or the data door's conflict. The version just compared rides the delete.
      const expect = expectedVersion === undefined ? undefined : versionPrecondition(object, id, existing, expectedVersion);
      // [#28844] As `update`, above: a delete applied under a failing roll-up
      // answers the delete it is.
      let stale: SummaryRecomputeRefusal | undefined;
      // [ADR-0148 D1] The engine names the recycle-bin entry this delete
      // wrote, as the protocol's `deleteData` behind the HTTP bridge asks it,
      // so both transports answer `recycleBinEntryId`: the entry a person
      // restores the record from. Absent when the delete wrote none (a
      // platform object, or a composition with no bin), which is the one
      // delete over MCP that is permanent.
      let recycleBinEntryId: string | undefined;
      const options: EngineDeleteOptions & RecycleBinEntryNotice & DeletePreconditionOptions = {
        where: { id },
        context,
        ...(expect !== undefined ? { expect } : {}),
        onRecycleBinEntry: (entryId) => { recycleBinEntryId = entryId; },
      };
      const settleLostVersion = async (e: unknown) => {
        if (expect === undefined || !isRecordChanged(e)) throw e;
        // As the data door settles it: a row that still reads at the version was
        // moved by nobody. An old SQLite row (`YYYY-MM-DD HH:MM:SS`) is stored
        // in a spelling the delete's own statement cannot compare.
        const now = await findById(engine, object, id, context);
        if (!now) throw recordNotFoundError(object, id);
        versionPrecondition(object, id, now, expectedVersion!);
        const { expect: _lost, ...rest } = options;
        await engine.delete(object, rest);
      };
      try {
        await engine.delete(object, options).catch(settleLostVersion);
      } catch (e) {
        stale = staleSummaryRefusalOrThrow(e);
      }
      // `success`, not `deleted` — the spec's `DeleteDataResponse` key (#5581).
      const answer = { object, id, success: true, ...(recycleBinEntryId !== undefined ? { recycleBinEntryId } : {}) };
      if (stale) throw withEarnedAnswer(stale, answer);
      return answer;
    },

    // [#48181] Which deletes a person confirms, and the service that asks them.
    deleteDoor: stdioDeleteDoor({
      engine,
      resolvePrincipal,
      security: deps.security,
      confirmationService: deps.confirmationService,
      admitExposure: async (object, context) => {
        await enforceApiExposure(reads, object, GATED_ACTIONS.remove, context);
        enforceApiKeyManagementCredential(object, GATED_ACTIONS.remove);
      },
    }),
  };

  // [ADR-0149 D2] The dataset members, only where the host handed the
  // analytics service's executor over. The saved datasets come from the
  // protocol's merged listing (the read the REST door resolves `datasetName`
  // from), or the metadata service on a host with none; a throwing read is
  // left to throw, and the executor answers it as a degraded read. The list is
  // localized with the HTTP door's `/meta` list translation: this transport
  // carries no request, so the locale is the i18n service's default (what
  // `metaRequestLocale` answers with no header), the workspace default the
  // stdio principal speaks. An i18n service this host cannot resolve leaves the
  // list untranslated, as there. [#34993] So does a translation fault, whose
  // sentence the rows carry as their `warning`. [#35083] `translationLocale`
  // is that one locale, so the executor's sentences speak the labels' language.
  // The stdio bridge has no delegation probe (an API key is not delegated), so
  // none is passed, as `query_records` here carries none.
  // [ADR-0149 D3, note of 2026-12-01] `readFieldLabel` reads one field's label
  // for the term-names-field test from the object `describe_object` serves:
  // the object as the principal is served it ({@link callerObjectView}), its
  // authored label, and that object through this transport's `/meta` object
  // translation ({@link inServedLocale}), its bundle label for the locale
  // `loadDatasets` translates for. [#45539] With the field's select options from
  // that same localized object, by which `query_dataset` names the values of a
  // filter. A field the principal is not served has neither; an object not
  // served answers `undefined`. Each object is read once per call.
  if (deps.datasetTools) {
    const service = deps.datasetTools;
    const readDatasets = async (): Promise<{ merged?: StdioProtocolObjectReads; items: readonly unknown[] }> => {
      const protocolService = protocol?.();
      return protocolService && typeof protocolService.getMetaItems === 'function'
        ? { merged: protocolService, items: metaItemsArray(await protocolService.getMetaItems({ type: 'dataset' })) }
        : { items: (await metadataService.list('dataset')) ?? [] };
    };
    const loadDatasetsAsWritten = async () => (await readDatasets()).items;
    const loadDatasets = async () => {
      const { merged, items } = await readDatasets();
      let warning: string | undefined;
      const translated = await translateMetaList(
        { ...defaultLocaleSources(deps.i18n, async () => merged), reportTranslationFault: (w: string) => { warning = w; } },
        'dataset',
        items,
      );
      const rows = Array.isArray(translated) ? translated : items;
      return warning === undefined ? rows : { items: rows, translationWarning: warning };
    };
    const translationLocale = async () => {
      const sources = defaultLocaleSources(deps.i18n, async () => undefined);
      return sources.requestLocale(await sources.resolveI18nService());
    };
    const fieldLabelReader = () => {
      const pairs = new Map<string, Promise<{ served: ObjectDef; localized: ObjectDef } | undefined>>();
      const pairOf = async (object: string) => {
        const served = (await servedView.getObject(object)) as ObjectDef | undefined;
        if (!served) return undefined;
        const [localized] = await inServedLocale({ i18n: deps.i18n, protocol }, [served]);
        return { served, localized };
      };
      return async (object: string, field: string) => {
        const pair = pairs.get(object) ?? pairOf(object);
        pairs.set(object, pair);
        const read = await pair;
        if (!read) return undefined;
        const localized = datasetFieldOf(read.localized, field);
        return {
          authored: datasetFieldOf(read.served, field)?.label,
          translated: localized?.label,
          ...(Array.isArray(localized?.options) ? { options: localized.options } : {}),
        };
      };
    };
    const executor = (maxQueryLimit?: number) =>
      service.datasetTools({ loadDatasets, loadDatasetsAsWritten, translationLocale, readFieldLabel: fieldLabelReader(), organizationCurrency: async () => deps.organizationCurrency?.(), ...(maxQueryLimit !== undefined ? { maxQueryLimit } : {}) });
    bridge.listDatasets = async (input) => executor().listDatasets(input, await resolvePrincipal());
    bridge.queryDataset = async (input, opts) => executor(opts.maxRows).queryDataset(input, await resolvePrincipal());
    bridge.datasetToolDefinitions = () => executor().definitions;
  }

  // [ADR-0149 D2] The knowledge members, only where the host handed the
  // knowledge service's executor over. Each call runs AS the principal this
  // transport resolves per call, so the service re-checks every object-source
  // hit against that principal's row-level security.
  if (deps.knowledgeTools) {
    const service = deps.knowledgeTools;
    bridge.searchKnowledge = async (input) => service.knowledgeTools().searchKnowledge(input, await resolvePrincipal());
    bridge.knowledgeToolDefinitions = () => service.knowledgeTools().definitions;
  }

  // [ADR-0160 D3/D4] The record-context members, only where the host handed
  // the record-context service's executor over. The door is this bridge's own
  // read members, as the principal: `get` and `query` (each behind
  // `enforceApiExposure`, as the record tools read), the object as the
  // principal is served it in this transport's locale, the declaration whole
  // (metadata only, to tell a hidden entry from an author defect), and the
  // published packs. The tool layer hands its read guard over. No delegation
  // probe: an API key is not delegated, so no narrowing is stated.
  if (deps.recordContextTools) {
    const service = deps.recordContextTools;
    const self = bridge;
    bridge.getRecordContext = async (input, opts) => service.recordContextTools().getRecordContext(input, {
      readGuard: opts.readGuard,
      assertApiExposed: async (object: string, action: 'get' | 'query') =>
        enforceApiExposure(reads, object, action === 'get' ? GATED_ACTIONS.get : GATED_ACTIONS.query, await resolvePrincipal()),
      servedObjectDefinitionOf: async (name: string) =>
        ((await localizedView.getObject(name)) as Record<string, unknown> | undefined) ?? null,
      publishedObjectDefinitionOf: async (name: string) =>
        ((await readObjectDeclaration(reads, name)) as Record<string, unknown> | undefined) ?? null,
      // The authored packs, not the serving envelope: the protocol's served
      // listing stamps every item with `_diagnostics`, which the executor's
      // closed `AiContextSchema` refuses, dropping every pack. The read
      // decorations go (`stripReadDecorations`); the protection envelope the
      // schema declares stays.
      listContextPacks: async () => {
        const protocolService = protocol?.();
        if (protocolService && typeof protocolService.getMetaItems === 'function') {
          return metaItemsArray(await protocolService.getMetaItems({ type: 'ai_context' })).map(stripReadDecorations);
        }
        return ((await metadataService.list('ai_context')) ?? []).map(stripReadDecorations);
      },
      // [ADR-0150 D6, addendum 2026-11-25] A package's pack is spelt by its
      // face `NS-NAME`, as a package-held skill's prompt name is: the engine
      // here is the `objectql` service, whose registry places the package.
      packageNamespace: (packageId: string) => installedPackageNamespaceOf(engine, packageId),
      get: (object: string, id: string) => self.get(object, id),
      query: (object: string, o: Parameters<McpDataBridge['query']>[1]) => self.query(object, o),
      fieldVisibilityOf: (object: string) => self.fieldVisibilityOf!(object),
      // [ADR-0160 D3, second amendment] The fields the principal may query
      // on: the security service's own answer (`getQueryableFields`), judged
      // on the map its engine guard refuses a filter or sort with, so a
      // related list's `where` or `orderBy` the guard would refuse is dropped
      // and stated before the read. No security service, or one predating the
      // method: `undefined`, and the executor takes the contract's fallback.
      queryableFieldsOf: async (object: string) => {
        const surface = security?.();
        if (typeof surface?.getQueryableFields !== 'function') return undefined;
        return await surface.getQueryableFields(object, await resolvePrincipal());
      },
      // [ADR-0160 D3] The deployment's page cap (`resolveQueryReadPageCap`), the
      // same value the `/mcp` door answers.
      pageCap: () => resolveQueryReadPageCap(),
      userTextLocales: () => self.userTextLocales!(),
    });
    bridge.recordContextToolDefinitions = () => service.recordContextTools().definitions;
  }

  if (typeof engine.aggregate === 'function') {
    // [aggregate order and cut] `orderCut`, when set, is the engine's
    // order-cut-count request, handed on its read option after every gate
    // below; the caller reads the engine's outcome off it.
    const runAggregate = async (
      object: string,
      opts: Parameters<NonNullable<McpDataBridge['aggregate']>>[1],
      orderCut?: object,
    ): Promise<unknown[]> => {
      const context = await resolvePrincipal();
      // `aggregate` is a list-class read: an object whose whitelist excludes
      // `list` must not leak row statistics through GROUP BY either. The
      // derivation lives in the spec helpers, so that holds here for free.
      await enforceApiExposure(reads, object, GATED_ACTIONS.aggregate, context);
      await assertStdioObjectFieldsJudgeable(reads, object, GATED_ACTIONS.aggregate, context);
      // [#22777] …and each nested-relation condition's target, as `query` asks it.
      await enforceRelationTargetExposure(reads, object, opts?.where, context);
      // [#21207] A grouping, filter or aggregate member on a stored metadata
      // body computes over the stored bytes, so it is refused, not run.
      const bodyRefusal = storedMetadataBodyRefusal(object, {
        where: opts?.where,
        groupBy: opts?.groupBy,
        aggregations: opts?.aggregations,
      });
      if (bodyRefusal) throw bodyRefusal;
      // [#21207] …and a grouping or filter on a stored content-hash column.
      const hashRefusal = storedMetadataHashRefusal(object, {
        where: opts?.where,
        groupBy: opts?.groupBy,
        aggregations: opts?.aggregations,
      });
      if (hashRefusal) throw hashRefusal;
      // A filter (`where` or an aggregation's own), a group key or an
      // aggregation operand on an `internal: true` field is refused by the
      // engine itself (see the module header).
      // No casts: `McpDataBridge.aggregate` declares the engine's own
      // `EngineAggregateOptions` slices since #8032, so the honest call
      // compiles — the two `as unknown as` casts this line used to carry
      // existed only because the engine option declared `groupBy: string[]`
      // while reading structured buckets.
      const rows = await engine.aggregate(
        object,
        {
          ...(opts?.where ? { where: opts.where } : {}),
          ...(opts?.groupBy ? { groupBy: opts.groupBy } : {}),
          aggregations: opts.aggregations,
          ...(opts?.timezone ? { timezone: opts.timezone } : {}),
          context,
        },
        ...(orderCut !== undefined
          ? [{ [STDIO_AGGREGATE_ORDER_CUT]: orderCut } as Parameters<IDataEngine['aggregate']>[2]] as const
          : [] as const),
      );
      return rows ?? [];
    };
    bridge.aggregate = (object, opts) => runAggregate(object, opts);
    // [aggregate order and cut] The same read, through the same gates, ordered,
    // cut and counted by the driver's own statement; the engine's outcome slot
    // is read back — a read that comes back without it was not served by the
    // driver's statement, and its rows are no answer.
    bridge.aggregateGroups = async (object, opts) => {
      const orderCut: {
        orderBy: Array<{ field: string; order: 'asc' | 'desc'; rank?: ReadonlyArray<string | number> }>;
        limit?: number;
        outcome?: { kind?: unknown; totalGroups?: unknown };
      } = {
        orderBy: opts.orderBy,
        ...(typeof opts.limit === 'number' ? { limit: opts.limit } : {}),
      };
      const { orderBy: _orderBy, limit: _limit, ...read } = opts;
      const rows = await runAggregate(object, read, orderCut);
      const totalGroups = orderCut.outcome?.totalGroups;
      if (orderCut.outcome?.kind !== 'served' || typeof totalGroups !== 'number') {
        throw new Error(
          `aggregate_records on '${object}': the ordered and cut aggregate came back without being served by the `
          + 'driver\'s own statement, so its rows are not the answer and none is returned.',
        );
      }
      return { rows, totalGroups };
    };
  }

  return bridge;
}
