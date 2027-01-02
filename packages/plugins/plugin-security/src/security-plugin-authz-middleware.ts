// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25223 cut 12] The authorization middleware `SecurityPlugin#start`
 * registers on the ObjectQL engine, moved out of `security-plugin.ts`: the one
 * `ql.registerMiddleware` call whose handler every engine operation passes
 * through. The handler retires the permission-set memo on a write, refuses a
 * flow run's identity-assignment writes, lets every other system operation
 * through, and serves the ADR-0056 public-form grant. It then runs the
 * engine-owned write guard and the ADR-0090 D12 delegated-administration gate
 * (whose refusal of a by-id write answers a caller the read door refuses with
 * that read refusal, and a row the caller's read does not return with the read
 * door's not-found, `readDoorAnswerForGateRefusal`),
 * resolves the operation's principals and the object's posture, and runs the
 * numbered steps in the order they stand: the `requiredPermissions` AND-gate
 * (1.5), the CRUD check (2), the access depth and an external principal's
 * grant stamp (2.6), the row-level write pre-image check (2.7), the
 * controlled-by-parent write (2.8), field-level write enforcement with the
 * masked-echo and aggregate-input refusals (2.5, 2.5a, 2.5b), the `owner_id`
 * anchor (3.5), the RLS write `check` (3.6), the Layer 0 tenant post-image
 * check (3.7), the predicate guard (2.9) and the RLS filter injection (3).
 * After `next()` it fails closed on a write-check seam the engine never ran,
 * and it masks the result (4).
 *
 * A MOVE, not a redesign. The function below is that one statement of
 * `start()` as it stood, re-indented one level and otherwise unedited. It
 * registers the same handler, with the same steps in the same order, the same
 * refusals and the same log lines. The comment above the statement stays in
 * `start()`, above its call, and so does the log line after it.
 *
 * ## How the moved statement reaches the class
 *
 * The shape cut 11 used for one statement of `start()`
 * (`security-plugin-security-service.ts`), which is the shape cuts 1 to 10
 * used for a method body (`security-plugin-object-inputs.ts`, whose header
 * carries the reasoning). `start()` keeps the statement's position and its
 * comment. The statement is now one block holding a literal of exactly the
 * {@link AuthzMiddlewareHost} members it reads, plus a `.call`. The statement
 * closed over three of `start()`'s locals and nothing else: the plugin
 * context, the engine and the metadata service. So the function takes them as
 * parameters, typed as the statement saw them there, where both handles are
 * already known to be present.
 *
 * A method is handed over as a closure that calls it on the plugin at call
 * time. So every step still reaches the plugin's method, and a test double or
 * spy set on the plugin is still the one the handler reaches.
 *
 * Each field was classified on its own declaration, by the rule cut 1 set.
 * `engineOperationScope` is declared `readonly`, so it goes by value: the same
 * `AsyncLocalStorage`. `delegatedAdminGate`, `epoch`, `fieldMasker`, `logger`,
 * `permissionEvaluator` and `ql` are not, so they go as GETTERS, and each read
 * happens when the handler makes it, on every operation, as before. Every one
 * of them is an object whose own methods the handler calls, or a value it
 * reads, so no receiver changes.
 *
 * ## What moved with it, and what stays in `security-plugin.ts`
 *
 * Two module-level declarations only the handler reads moved with it, each
 * with its docblock: `WriteImageCheckSeam`, the write `check` the handler
 * installs for the engine to run, and `userFacingDenialMessage`, the
 * translated refusal text its denials carry. `WriteImageCheckSeam` gains
 * `export` and nothing else: `security-plugin.ts` imports it back type-only,
 * so that `WriteWallRowVerdict`'s docblock there still links to it.
 *
 * Two exported functions stay there and are imported here by value:
 * `isGuestEnvelope`, which the principal resolution reads too, and
 * `requiredCapsForOperation`, which `packages/spec/liveness/object.json`
 * anchors by symbol in that file. Each is read only inside the handler, at
 * call time, never while either module evaluates, so the two-way import is
 * safe under ESM, and the published bundle holds one module. `RlsFilterOptions`
 * keeps its one declaration there too; this module names it through the
 * class's own signature (below). Every other name the handler reads is
 * imported from the module `security-plugin.ts` imports it from.
 *
 * Nothing re-exports this module, so the published surface does not move.
 *
 * ## [#27175] The handler is also returned
 *
 * The function registers the handler and returns it, and `start()` keeps it,
 * so the record field-access answer's `writable` can run the very handler a
 * write meets over a synthetic by-id update (`record-row-write-probe.ts`).
 * The handler knows that operation in one place only: it advances no write
 * epoch for it.
 */
import {
  askedByAWrite,
  type PluginContext,
  asksToMoveOwningCompany,
  isFederatedObject,
  resolveUserAuthzGrants,
  recordNotFoundError,
  isExternalAudienceContext,
  withoutOperationPrivateKeys,
  OWN_COMPANY_DEFAULT_WITHHELD_KEY,
  ownCompanyDefaultWithheld,
  withOwnCompanyDefaultWithheld,
  withOwnCompanyDefaultWithheldFromTransfer,
} from '@objectstack/core';
import { type PermissionSet, PUBLIC_FORM_SERVER_MANAGED_FIELDS } from '@objectstack/spec/security';
// [#8220] The read-scope provenance mark: this middleware is one of the two
// merge boundaries that stamp it (see the RLS injection below).
import { defaultVisibilityOf, markFilterSubtreeProvenance } from '@objectstack/spec/data';
// [#7414] The SHARED operation-message catalog #7307 built for the data path's
// operation-level refusals. Second consumer, same mechanism — a second remedy
// for one defect class is what that module exists to prevent.
import {
  BUILTIN_OPERATION_MESSAGES,
  operationMessageTranslationKey,
  renderOperationMessage,
  resolveBundleLocale,
  StorageNameMapping,
  SystemFieldName,
  translateObject,
  type ObjectLike,
} from '@objectstack/spec/system';
// [#19989] The engine's own update-dispatch predicate, asked rather than
// re-derived: step 3.6 needs to know which row the ENGINE will write.
import { resolveEngineUpdateDispatch, type EngineUpdateDispatchData } from '@objectstack/metadata-core';
import type { II18nService, IMetadataService, IObjectQLEngine, RecordDepth, SharingWriteVerdict } from '@objectstack/spec/contracts';
import { resolveCeilingDepth, resolveRecordDepth } from './record-depth.js';
import { crossFieldClassRefusalCarriedBy, findCrossFieldClassRefusal } from '@objectstack/formula';
import { declaredHttpStatus, readerText, readerTranslation } from '@objectstack/types';
import type { SecurityPlugin } from './security-plugin.js';
import { isGuestEnvelope, readUnlessRefused, requiredCapsForOperation } from './security-plugin.js';
import {
  assertAppAutomationAppendOnlyInsertAllowed,
  assertAppAutomationAppendOnlyWriteAllowed,
  assertFlowSystemIdentityWriteAllowed,
} from './flow-system-identity-write-refusal.js';
import { operationGrantsMemo, resolveDelegatorForEnforcement } from './app-automation-wall-delegator.js';
import { applyAppAutomationOrganizationWall, RunCallerFactsMemo } from './app-automation-organization-wall.js';
import { delegatedUnitReadScope, isUnreadableAddressedRowRefusal } from './delegated-admin-gate.js';
import { assertRecordsHoldable } from './record-hold-gate.js';
import {
  assertActionCreatesInReachedCompanies,
  assertCreatedInReachedCompanies,
  assertMovedBetweenReachedCompanies,
} from './company-naming-gate.js';
import { isRowWriteProbe, logGateRefusal, type AuthzMiddlewareFn } from './record-row-write-probe.js';
import { jsonColumnCheckRefusalCarriedBy, storedFormCheckJudge } from './rls-check-stored-form.js';
import { compiledPolicyNameOf, policyDeclaresClause } from './rls-compiler.js';
import { andComposeLayers, intersectTenantLayer0Verdicts } from './tenant-layer.js';
import { bindsWriteOptionTenantKeys, installWriteOptionTenantKeysWall, writeOptionTenantKeysVerdict } from './write-option-tenant-keys-wall.js';
import { rlsOperationForVerb } from './lifecycle-verb-rls-operation.js';
import {
  unresolvedPostureDenialMessage,
  unresolvedPostureLogLine,
  type UnresolvedPostureCause,
} from './unresolved-posture.js';
import { assertReadableQueryFields, collectConditionFields } from './predicate-guard.js';
import { DelegationScopeViolationError, PermissionDeniedError, MaskedValueWriteError } from './errors.js';
import {
  masterGateRefusalUserCopyOf,
  predicateWriteRowIdsJudgedByMasterGate,
  type MasterQuestion,
} from './security-plugin-cbp-write-gate.js';
import {
  QUEUE_FIELD,
  CLAIM_REFUSAL,
  INSERT_QUEUE_REFUSAL,
  MOVE_REFUSAL,
  RELEASE_REFUSAL,
  assertQueueResolves,
  queueName,
  queueOrganizationOf,
  writesQueue,
} from './ownership-queue-gate.js';
import { AGENT_PRIVATE_OBJECT_REASON, closedByAgentCeilingAlone } from './agent-private-object.js';
import { assertEngineOwnedWriteAllowed, fieldsBesideReferentialWrite, isBareReferentialWrite } from './system-write-guard.js';
import {
  hasEmptyOwner,
  isActionBodyElevation,
  OWNER_FIELD,
  ownerIsStampable,
  stampActionBodyInsertOwners,
  stampEmptyOwner,
  writesOwner,
} from './owner-anchor-stamp.js';
import { deletesByConditionOf, ownDeleteAdmissionFor, ownDeleteQuestionOf } from './own-delete-admission.js';
import { declaresAllRecords, externalGrantHolder, externalGrantPatch } from './external-owd-grant-stamp.js';
import { isPlatformOwnershipFloorPolicy } from './platform-ownership-policies.js';
import {
  asksModifyAllRecordAccess,
  modifyAllRecordAccessIds,
  predicateWriteFloorDropIds,
} from './security-plugin-sharing-verdicts.js';
import { computedFieldsReadingThroughReferences } from './field-masker.js';
import { isMalformedId } from './security-plugin-addressed-writes.js';
import { composeByIdWrite, type ByIdWriteQuestion } from './by-id-write-composition.js';

/**
 * The layered computation's options, as the class declares them: the
 * `RlsFilterOptions` interface stays in `security-plugin.ts`, and the moved
 * statement names it exactly as it did.
 */
type RlsFilterOptions = NonNullable<Parameters<SecurityPlugin['computeLayeredRlsFilter']>[4]>;

/**
 * [insert-check commit a016f08b8a] (the original card no longer resolves)
 * The write `check` for the writes this middleware cannot judge on
 * its own, installed on the operation context for the engine to run on the
 * rows that will be stored: every row of an insert, single or array, once the
 * `beforeInsert` chain has produced it, [#19950] every row a predicate
 * (`multi`) update selects, merged with the final payload, and [#19989] the one
 * row a by-id update writes, merged with the payload the `beforeUpdate` chain
 * left. [#20013] The Layer 0 tenant wall's stored-row judgement rides the same
 * handle (step 3.7), alone or composed after the `check`.
 *
 * Structurally identical to `OperationContext.postHookWriteImageCheck` in
 * `@objectstack/objectql`, and deliberately declared here rather than imported:
 * this package depends on the engine only as a devDependency (the middleware is
 * registered through a duck-typed handle), so importing the engine's type would
 * put a package that is not a runtime dependency into this package's published
 * `.d.ts`. The two spellings are welded by a test that runs BOTH packages, not
 * by the type system — see `insert-check-post-image.test.ts`.
 */
export interface WriteImageCheckSeam {
  /** Refuses by throwing. Receives the images the driver is about to store. */
  evaluate(rows: readonly Record<string, unknown>[]): void;
  /** Set by the engine immediately before `evaluate` runs. */
  honoured?: boolean;
  /**
   * [#24822] Set by step 3.7, and only by it: `evaluate` holds every stored
   * row's `organization_id` to the Layer 0 tenant wall's own parts, on an
   * insert and on a single-payload update (the by-id image, and every row the
   * predicate path matched). The engine then leaves a caller's explicit value,
   * or an update's re-point, on the row for that verdict instead of stripping
   * it as `readonly`. Never set on a seam that carries the business `check`
   * alone, on a crossing platform operator's seam, or on an update whose
   * payload is an array: none of them judges the organization.
   */
  judgesOrganization?: boolean;
}

/**
 * [#7414] The END USER's half of an object-permission refusal.
 *
 * Both transports put a 403's `Error.message` on the wire as the body's
 * human-readable string — `@objectstack/rest`'s `mapDataError` as `body.error`,
 * the runtime dispatcher as `error.message` — and Console renders that verbatim
 * in a toast. The CRUD gate composed it English-only with the object's API name
 * and the caller's `positions` concatenated in, so an operator in a fully
 * localized app read a sentence naming a table they have never seen and an
 * authorization vocabulary that reads as a contradiction to someone who does
 * hold rights on the record they clicked. On a cascade delete it is worse
 * still: `cascadeDeleteRelations` re-authorises every CHILD independently, so
 * the object named is one the operator never addressed.
 *
 * Rendered through the SHARED operation-message catalog #7307 built
 * (`@objectstack/spec/system`), not a second mechanism: same `errors.<key>`
 * override address, same resolution ladder (deployment override → locale
 * catalog → `en` → the key), same guarantee that a misbehaving i18n service
 * cannot turn a 403 into a 500.
 *
 * The i18n service is optional and resolved per call: it is registered by a
 * different plugin, may register after this one, and a deployment that runs
 * without it still gets the built-in catalog in the caller's locale.
 *
 * [#7451] `messageKey` is a PARAMETER rather than the hard-coded
 * `permission_denied` it started as, because the end-user gates of this
 * middleware refuse for three different reasons and a user in one of them can
 * do something different from a user in another (catalog table: their grants do
 * not cover the action / they may not touch THIS record / they may not put it
 * into THAT state). One wire code, several sentences, is the rule #7307 set
 * with `delete_restricted` and `delete_restricted_required`; the unit is the
 * situation, never the code.
 */
function userFacingDenialMessage(
  ctx: PluginContext,
  messageKey: UserFacingDenialKey,
  locales: DenialLocales,
  params?: Record<string, unknown>,
): string {
  const translate = denialTranslator(ctx);
  return renderOperationMessage({ messageKey, params }, { locale: denialLocaleOf(messageKey, locales, translate), translate });
}

/**
 * [#32656] The caller's language ladder for a refusal's user sentence: the
 * request's locale, then the workspace default (ruling C on #32440), read off
 * the operation's execution context. `locale` alone folds the two (the request
 * locale wins the fold), so a request in a language the platform has no text
 * in used to fall straight to `en` past a workspace default it does have.
 */
type DenialLocales = readonly (string | undefined)[];

function denialLocalesOf(context: { locale?: string; workspaceLocale?: string } | undefined): DenialLocales {
  return [context?.locale, context?.workspaceLocale];
}

/**
 * The first locale of the ladder this sentence has text in: a deployment's
 * `errors.<key>` override for it, else the built-in catalog (matched by the
 * platform's one locale ladder). `undefined` when none has it, which
 * {@link renderOperationMessage} renders in `en`.
 */
function denialLocaleOf(
  messageKey: UserFacingDenialKey,
  locales: DenialLocales,
  translate: ReturnType<typeof denialTranslator>,
): string | undefined {
  const key = operationMessageTranslationKey(messageKey);
  for (const locale of locales) {
    if (typeof locale !== 'string' || locale.length === 0) continue;
    if (translate) {
      try {
        const override = translate(key, locale);
        if (typeof override === 'string' && override.length > 0 && override !== key) return locale;
      } catch {
        // A misbehaving i18n service must not turn a 403 into a 500.
      }
    }
    if (resolveBundleLocale(BUILTIN_OPERATION_MESSAGES, locale) !== undefined) return locale;
  }
  return undefined;
}

/**
 * The catalog keys this middleware renders. The first four are the `message`
 * of the gates #7414 / #7451 localized (`agent_private_object` is the object
 * grant's second sentence, `agent-private-object.ts`); the rest are the `userMessage` of the
 * owner-anchor, queue, company-move, field-write and master-detail write refusals, the
 * unreadable-field refusals and the delegated-administration scope
 * refusal ({@link withUserMessage}); the last two are the list rules `field_edit_denied`'s `{{fields}}` is spelled by
 * ({@link labelList}).
 */
type UserFacingDenialKey =
  | 'permission_denied'
  | 'agent_private_object'
  | 'record_access_denied'
  | 'record_change_not_allowed'
  | 'record_owner_change_denied'
  | 'record_owner_assign_denied'
  | 'record_owner_remove_denied'
  | 'record_queue_change_denied'
  | 'record_queue_assign_denied'
  | 'record_company_change_denied'
  | 'record_company_assign_denied'
  | 'record_company_unreached'
  | 'field_edit_denied'
  | 'field_edit_denied_opaque'
  | 'master_record_edit_denied'
  | 'master_record_edit_denied_opaque'
  | 'master_record_read_denied'
  | 'master_record_read_denied_opaque'
  | 'query_field_not_readable'
  | 'aggregate_field_not_readable'
  | 'increment_field_not_readable'
  | 'delegation_scope_violation'
  | 'field_label_quoted'
  | 'field_label_list_separator';

/**
 * The deployment's `II18nService.t`, when one is registered: the override rung
 * of the catalog ladder, and the translated-label rung of
 * {@link fieldEditDenialMessage}. Resolved per call.
 */
export function denialTranslator(
  ctx: PluginContext,
): ((key: string, loc: string, params?: Record<string, unknown>) => string) | undefined {
  try {
    const i18n = ctx.getService<II18nService>('i18n');
    if (typeof i18n?.t === 'function') {
      return (key, loc, params) => readerText(i18n, key, loc, params);
    }
  } catch {
    // i18n is optional (ADR-0029 D8 registers it from another plugin, possibly
    // later than this one). The built-in catalog still renders the caller's
    // locale without it.
  }
  return undefined;
}

/** The engine's schema registry; `undefined` when there is no engine to ask. */
function engineRegistry(ctx: PluginContext): unknown {
  try {
    return ctx.getService<{ registry?: unknown }>('objectql')?.registry;
  } catch {
    return undefined;
  }
}

/**
 * [#34030] An object document with the labels a refusal's `userMessage` names,
 * in `locale`, put there by `translateObject` (`@objectstack/spec/system`) —
 * the translator the metadata route serves the object with, over the same
 * table and the same options (`readerTranslation`, `@objectstack/types`), by
 * the package that owns the object and with its packaged base (#43800,
 * #45687): a label the customer changed is named as they wrote it, so `doc`
 * carries the labels as served, untrimmed. So a request in the authored language reads the
 * label as written, never the `defaultLocale` row `t()` falls to. ⛔ No key is
 * spelled here.
 *
 * `locale` is the sentence's locale, which may be a regional tag the service
 * holds no pack for (`en-US`). It is first negotiated against what
 * `getLocales()` reports, by `readerLocale` — the one rule every server-side
 * reader and the metadata route ask before they translate — so `en-US` reads as the authored `en` and names the master as `/meta`
 * names it, instead of walking the fallback chain to the default language.
 * The tag passes through untouched when nothing matches. Every caller of this
 * function (the field-write and master-detail refusals) reads through it.
 *
 * The declared document comes back with no i18n service, one that cannot hand
 * its translations over (no `getLocales` / `getTranslations`), and one that
 * throws: a misbehaving i18n service must not turn a 403 into a 500.
 */
export function denialLabels<T extends ObjectLike>(ctx: PluginContext, doc: T, locale: string): T {
  try {
    const i18n = ctx.getService<II18nService>('i18n');
    const translation = readerTranslation(i18n, locale)?.forObject(engineRegistry(ctx), doc.name ?? '');
    return translation ? translateObject(doc, translation.bundle, translation.options) : doc;
  } catch {
    // i18n is optional (ADR-0029 D8 registers it from another plugin, possibly
    // later than this one), and a misbehaving one must not turn a 403 into a 500.
    return doc;
  }
}

/**
 * The end user's half of a refusal whose `message` stays the developer
 * sentence: the owner-anchor, queue and field-write 403s.
 *
 * Those three keep `code`, status and `message` byte for byte (the sentence
 * names `owner_id` and the transfer grants, which a developer reading the
 * wire needs). What a console user never saw is any of it: the console
 * replaces every unmarked `403 PERMISSION_DENIED` with its own generic toast,
 * and shows the producer-declared `userMessage` instead when one is there. So
 * the user's half rides that channel — `mapDataError` relays it to the REST
 * body — rendered from the shared operation-message catalog in the caller's
 * locale, never a grant or an API name.
 */
function withUserMessage(refusal: PermissionDeniedError, userMessage: string): PermissionDeniedError {
  (refusal as PermissionDeniedError & { userMessage?: string }).userMessage = userMessage;
  return refusal;
}

/**
 * The field-write refusal's `userMessage` (step 2.5): `field_edit_denied`
 * naming the refused fields' LABELS, or `field_edit_denied_opaque` naming none.
 *
 * #7451 made "may this sentence name anything?" a per-site judgement. Here the
 * user did name the fields, by changing them, so naming them back is honest —
 * but only in a spelling that may reach a toast and only where this caller may
 * learn it. A field is nameable when BOTH hold:
 *
 *  - it has a LABEL: the deployment's translation of the field label in the
 *    caller's locale, else the declared label, read by the metadata route's
 *    rule ({@link denialLabels}, #34030). The API name is never the last
 *    rung (#7414), and a declared label equal to the API name counts as none.
 *  - the caller READS it: the caller's read guard leaves it readable
 *    (`computeQueryGuardFieldPerms` with the computed fields withheld for
 *    what they read through a reference, the map the gate beside it asks). A
 *    field withheld from the caller is not named to them, even by label.
 *
 * One field that fails either test makes the whole sentence opaque: naming
 * the others would read as the complete list.
 */
function fieldEditDenialMessage(
  ctx: PluginContext,
  objectName: string,
  forbidden: readonly string[],
  schema: { fields?: Record<string, { label?: unknown } | null | undefined> } | null | undefined,
  readable: Record<string, { readable: boolean }>,
  locales: DenialLocales,
): string {
  const translate = denialTranslator(ctx);
  // Labels are translated in the language the sentence itself resolves to.
  const loc = denialLocaleOf('field_edit_denied', locales, translate) ?? 'en';
  const locale = [loc];
  if (forbidden.some((field) => readable[field]?.readable === false)) {
    return userFacingDenialMessage(ctx, 'field_edit_denied_opaque', locale);
  }
  const declaredFields: Record<string, { label?: string }> = {};
  for (const field of forbidden) {
    const declared = schema?.fields?.[field]?.label;
    declaredFields[field] = typeof declared === 'string' && declared.trim().length > 0 ? { label: declared } : {};
  }
  const served = denialLabels(ctx, { name: objectName, fields: declaredFields }, loc).fields as
    | Record<string, { label?: unknown }>
    | undefined;
  const labels: string[] = [];
  for (const field of forbidden) {
    const raw = served?.[field]?.label;
    const label = typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : undefined;
    if (label === undefined || label === field) return userFacingDenialMessage(ctx, 'field_edit_denied_opaque', locale);
    labels.push(label);
  }
  return userFacingDenialMessage(ctx, 'field_edit_denied', locale, { fields: labelList(ctx, labels, locale) });
}

/**
 * Step 2.5's refusal of a write that names `forbidden`, the fields this caller
 * may not write. The write throws it, and the write preview answers a row with
 * its code and its sentence for people (`security-plugin-field-write-verdict.ts`),
 * so the two say one thing. `readable` is the caller's read guard
 * ({@link fieldEditDenialMessage}).
 */
export function fieldWriteRefusal(
  ctx: PluginContext,
  ql: any,
  write: { object: string; operation: string; context?: any },
  forbidden: string[],
  readable: Record<string, { readable: boolean }>,
): PermissionDeniedError & { userMessage?: string } {
  const { object, operation, context } = write;
  return withUserMessage(
    new PermissionDeniedError(
      `[Security] Field write denied: not permitted to edit ` +
        `[${forbidden.join(', ')}] on '${object}'`,
      {
        operation,
        object,
        positions: context?.positions ?? [],
        permissionSets: context?.permissions ?? [],
        forbiddenFields: forbidden,
      },
    ),
    fieldEditDenialMessage(
      ctx,
      object,
      forbidden,
      typeof ql?.getSchema === 'function' ? ql.getSchema(object) : undefined,
      readable,
      denialLocalesOf(context),
    ),
  );
}

/**
 * [#46272, ADR-0117 D2, D4] The refusal of a company the caller does not reach
 * (`company-naming-gate.ts`), on a create and on a move. It names no company.
 */
export function companyNamingRefusal(
  ctx: PluginContext,
  write: { object: string; operation: string; context?: any },
  messageKey: 'record_company_assign_denied' | 'record_company_unreached',
): PermissionDeniedError & { userMessage?: string; field: string } {
  const { object, operation, context } = write;
  const reached = "a caller reaches the companies of the business units they are a member of and those of a position " +
    "whose write scope on the object is 'company', and every company with the write scope 'org' or modifyAllRecords";
  // `field` names the cell in an import's report, as a finding of the engine's does.
  return Object.assign(withUserMessage(
    new PermissionDeniedError(
      `[Security] Access denied: 'owning_company_id' on '${object}' — ` + (messageKey === 'record_company_assign_denied'
        ? `a create may name only a company its caller reaches: ${reached}. Leave it out to let the platform fill it in`
        : `a move needs both companies in reach, the one the record is in and the one it goes to: ${reached}`),
      { operation, object, positions: context?.positions ?? [], permissionSets: context?.permissions ?? [] },
    ),
    userFacingDenialMessage(ctx, messageKey, denialLocalesOf(context)),
  ), { field: SystemFieldName.OWNING_COMPANY_ID });
}

/**
 * [ADR-0055 §3] The master-detail write gate's `userMessage`: the user saving a
 * `controlled_by_parent` record lacks edit (or read) access on its MASTER
 * record, so the sentence names the master object's LABEL — the deployment's
 * translation in the language the sentence resolves to, else the declared
 * label, read by the metadata route's rule ({@link denialLabels}, #34030) —
 * and sends the user to that record's owner
 * (`master_record_edit_denied` / `master_record_read_denied`).
 *
 * The `_opaque` form names nothing, for two callers: one the gate names no
 * master to (it cannot read the master reference, `copy.master` absent), and
 * a master with no label, because an API name never reaches a user (#7414).
 */
function masterGateDenialMessage(
  ctx: PluginContext,
  ql: IObjectQLEngine,
  copy: { question: MasterQuestion; master: string | undefined },
  locales: DenialLocales,
): string {
  const named: UserFacingDenialKey = copy.question === 'read' ? 'master_record_read_denied' : 'master_record_edit_denied';
  const opaque: UserFacingDenialKey =
    copy.question === 'read' ? 'master_record_read_denied_opaque' : 'master_record_edit_denied_opaque';
  const master = copy.master;
  if (master === undefined) return userFacingDenialMessage(ctx, opaque, locales);
  const translate = denialTranslator(ctx);
  const loc = denialLocaleOf(named, locales, translate) ?? 'en';
  let declared: unknown;
  try {
    declared = typeof ql?.getSchema === 'function' ? (ql.getSchema(master) as { label?: unknown } | undefined)?.label : undefined;
  } catch {
    declared = undefined;
  }
  const authored = typeof declared === 'string' && declared.trim().length > 0 ? declared : undefined;
  const raw = denialLabels(ctx, { name: master, ...(authored !== undefined ? { label: authored } : {}) }, loc).label;
  const label = typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : undefined;
  if (label === undefined || label === master) return userFacingDenialMessage(ctx, opaque, [loc]);
  return userFacingDenialMessage(ctx, named, [loc], { master: label });
}

/**
 * The labels as one phrase in the caller's locale: each quoted by the
 * catalog's `field_label_quoted` and joined by its `field_label_list_separator`
 * — the list rules live in the operation-message catalog beside the sentence
 * they fill, so they resolve by the catalog's own locale ladder and a
 * deployment's `errors.<key>` override applies to them as to the sentence.
 */
function labelList(ctx: PluginContext, labels: readonly string[], locale: DenialLocales): string {
  const separator = userFacingDenialMessage(ctx, 'field_label_list_separator', locale);
  return labels.map((label) => userFacingDenialMessage(ctx, 'field_label_quoted', locale, { label })).join(separator);
}

/**
 * [ADR-0090 D12; ruling of record 5985885287] What a by-id write the
 * delegated-administration gate refused answers a caller the read door
 * refuses — that door's refusal — and a caller whose read returns no row for
 * a write the gate refused for that reason: that door's not-found.
 *
 * The gate judges the caller and the object before any grant is read and
 * before any row is, and words its refusal for the write. The by-id write
 * doors answer a caller who cannot read a row what they answer for an id
 * naming no row (ruling of record 5985885287), and where a write is answered
 * from the caller's own read of its row — the by-id version comparison answers
 * a mismatched token with that read's refusal (`assertVersionOf`,
 * `@objectstack/metadata-protocol`) — a caller the read door refuses is
 * answered that refusal. So the gate answers that caller the same way: the
 * read door's own question is asked of the id the caller addressed
 * ({@link SecurityPlugin.getCallerPreImage}: the caller's by-id read through
 * the engine, never a second evaluator), and
 *
 *  - the read is REFUSED (a declared 4xx): that refusal is the answer. It is
 *    the read door's answer to this caller for any id, so the row and an id
 *    naming none answer alike, with a version token and without;
 *  - the read answers NO ROW, and the gate refused because its own read of
 *    the row returned none (`isUnreadableAddressedRowRefusal`: the
 *    organization administrator's branch and the delegated branch): the read
 *    door's not-found, `recordNotFoundError` for this object and id — the
 *    answer step 2.7 gives every other object, so a row the caller cannot read
 *    and an id naming none answer alike here too, and as they do everywhere;
 *  - the read ANSWERS otherwise (a row; or none, under any other refusal of
 *    the gate): the caller reads the object, and the gate's own refusal
 *    stands, its guidance intact;
 *  - the read FAULTS: the fault propagates as raised (#7505) — an outage is
 *    neither an answer nor a refusal.
 *
 * Asked only of a refusal (a declared 4xx; anything else the gate throws stays
 * what it is), only for the by-id update or delete the caller addressed (an
 * insert, a predicate write and a nested write name no row of the caller's —
 * {@link SecurityPlugin.addressedByIdWriteId}), and never for a row-write
 * probe, whose verdict is admitted or refused and nothing more.
 */
async function readDoorAnswerForGateRefusal(
  this: Pick<AuthzMiddlewareHost, 'companyDepth' | 'addressedByIdWriteId' | 'getCallerPreImage' | 'refusalOfUnreadableRow'>,
  opCtx: any,
  refusal: unknown,
  nestedInOperation: boolean,
): Promise<unknown> {
  const status = declaredHttpStatus(refusal);
  if (status === undefined || status >= 500 || isRowWriteProbe(opCtx)) return refusal;
  const engineReferentialWrite = isBareReferentialWrite(opCtx.operation, opCtx.referentialClear, opCtx.data);
  const addressedId = this.addressedByIdWriteId(opCtx, nestedInOperation, engineReferentialWrite);
  if (addressedId === undefined) return refusal;
  let row: Record<string, unknown> | null;
  try {
    row = await this.getCallerPreImage(opCtx, addressedId);
  } catch (readRefusal) {
    const readStatus = declaredHttpStatus(readRefusal);
    if (readStatus !== undefined && readStatus < 500) return readRefusal;
    throw readRefusal;
  }
  if (row == null && isUnreadableAddressedRowRefusal(refusal)) {
    return this.refusalOfUnreadableRow(opCtx, addressedId, refusal);
  }
  return refusal;
}

/**
 * The `SecurityPlugin` members the function below reads — every one of them,
 * and no other; the function's `this` is the `Pick` of the members it reads.
 * Each is typed AS the class member (an indexed access on the class), so a
 * change to a member's signature on the class is a change here too, and naming
 * a member the class does not have is a compile error. See the module header
 * for which members are getters.
 */
export interface AuthzMiddlewareHost {
  readonly companyDepth: SecurityPlugin['companyDepth'];
  readonly delegatedAdminGate: SecurityPlugin['delegatedAdminGate'];
  readonly engineOperationScope: SecurityPlugin['engineOperationScope'];
  readonly epoch: SecurityPlugin['epoch'];
  readonly fieldMasker: SecurityPlugin['fieldMasker'];
  readonly logger: SecurityPlugin['logger'];
  readonly permissionEvaluator: SecurityPlugin['permissionEvaluator'];
  readonly ql: SecurityPlugin['ql'];
  readonly resolveKernelService: SecurityPlugin['resolveKernelService'];
  addressedByIdWriteId: SecurityPlugin['addressedByIdWriteId'];
  addressedPredicateWrite: SecurityPlugin['addressedPredicateWrite'];
  assertControlledByParentWrite: SecurityPlugin['assertControlledByParentWrite'];
  callerCannotReadAddressedRow: SecurityPlugin['callerCannotReadAddressedRow'];
  collectRLSPolicies: SecurityPlugin['collectRLSPolicies'];
  composeWriteTenantWall: SecurityPlugin['composeWriteTenantWall'];
  computeControlledByParentFilter: SecurityPlugin['computeControlledByParentFilter'];
  controlledByParentReadFilter: SecurityPlugin['controlledByParentReadFilter'];
  detailWithheldFromWriter: SecurityPlugin['detailWithheldFromWriter'];
  heldToADetailCompany: SecurityPlugin['heldToADetailCompany'];
  computeForbiddenFieldWrites: SecurityPlugin['computeForbiddenFieldWrites'];
  computeLayeredRlsFilter: SecurityPlugin['computeLayeredRlsFilter'];
  computeTenantLayer0Only: SecurityPlugin['computeTenantLayer0Only'];
  computePartialMaskRules: SecurityPlugin['computePartialMaskRules'];
  computeQueryGuardFieldPerms: SecurityPlugin['computeQueryGuardFieldPerms'];
  computeRlsFilter: SecurityPlugin['computeRlsFilter'];
  computeWriteCheckFilter: SecurityPlugin['computeWriteCheckFilter'];
  delegatorOwnWriteFloorOptions: SecurityPlugin['delegatorOwnWriteFloorOptions'];
  extractSingleId: SecurityPlugin['extractSingleId'];
  getCallerPreImage: SecurityPlugin['getCallerPreImage'];
  getObjectFieldNames: SecurityPlugin['getObjectFieldNames'];
  getObjectSecurityMeta: SecurityPlugin['getObjectSecurityMeta'];
  isRecordRowWritable: SecurityPlugin['isRecordRowWritable'];
  maskOperationResult: SecurityPlugin['maskOperationResult'];
  ownershipQueues: SecurityPlugin['ownershipQueues'];
  pendingApproverUngrantedRead: SecurityPlugin['pendingApproverUngrantedRead'];
  raiseWriteWallRefusal: SecurityPlugin['raiseWriteWallRefusal'];
  readableRowsScopeForPredicateWrite: SecurityPlugin['readableRowsScopeForPredicateWrite'];
  refusalOfUnreadableRow: SecurityPlugin['refusalOfUnreadableRow'];
  resolveCallerPosture: SecurityPlugin['resolveCallerPosture'];
  resolveOperationPrincipals: SecurityPlugin['resolveOperationPrincipals'];
  resolvePermissionSetsForContext: SecurityPlugin['resolvePermissionSetsForContext'];
  resolveHopWithheldFields: SecurityPlugin['resolveHopWithheldFields'];
  resolvePreImageFloorDrop: SecurityPlugin['resolvePreImageFloorDrop'];
  resolveSharingWriteVerdict: SecurityPlugin['resolveSharingWriteVerdict'];
  resolveVettedDelegator: SecurityPlugin['resolveVettedDelegator'];
  resolveWriteScopeForSharing: SecurityPlugin['resolveWriteScopeForSharing'];
  writeCheckFieldOptions: SecurityPlugin['writeCheckFieldOptions'];
  readonly tenancyPosture: SecurityPlugin['tenancyPosture'];
}

/**
 * [ADR-0129 D1] The operation context as this middleware judges it: under the
 * object's NAME, the identity a permission set grants and its row-level
 * policies name, and every other gate in this handler is keyed by. What a
 * sharing rule applies is decided outside this handler; this view does not
 * change it.
 *
 * The engine resolves an object to its storage name before the chain runs, and
 * for an object in the legacy `namespace__name` form that is a different
 * string: `StorageNameMapping.resolveTableName` drops the namespace, so
 * `qa_cbl__cbl_master` arrives as `cbl_master`, which no set names, and a
 * member granted the object by name was refused on every engine door.
 *
 * Only that shape is renamed: a context whose `object` is the registered
 * object's TABLE and not its name. Every other context, which is every object
 * whose name is its table, is handed back as it came. The view reads the name
 * in place of `object` and forwards everything else, writes included, to the
 * engine's own context, so what a step installs for the engine (an AST rewrite,
 * a write-check seam, a stamp) lands where the engine reads it.
 */
function judgedUnderObjectName(opCtx: any, ql: IObjectQLEngine): any {
  const object: unknown = opCtx?.object;
  if (typeof object !== 'string' || typeof ql?.getSchema !== 'function') return opCtx;
  const schema = ql.getSchema(object);
  const name = schema?.name;
  if (typeof name !== 'string' || name === object) return opCtx;
  if (StorageNameMapping.resolveTableName({ name }) !== object) return opCtx;
  return new Proxy(opCtx, {
    get: (target, key) => (key === 'object' ? name : Reflect.get(target, key, target)),
  });
}

/** The authorization middleware registration `SecurityPlugin#start` runs; the comment above its call there is its contract. */
export function registerAuthzMiddleware(
  this: Pick<AuthzMiddlewareHost, 'companyDepth' | 'addressedByIdWriteId' | 'addressedPredicateWrite' | 'assertControlledByParentWrite' | 'callerCannotReadAddressedRow' | 'collectRLSPolicies' | 'composeWriteTenantWall' | 'computeControlledByParentFilter' | 'computeForbiddenFieldWrites' | 'computeLayeredRlsFilter' | 'computePartialMaskRules' | 'computeQueryGuardFieldPerms' | 'computeRlsFilter' | 'computeTenantLayer0Only' | 'computeWriteCheckFilter' | 'controlledByParentReadFilter' | 'delegatedAdminGate' | 'delegatorOwnWriteFloorOptions' | 'detailWithheldFromWriter' | 'heldToADetailCompany' | 'engineOperationScope' | 'epoch' | 'extractSingleId' | 'fieldMasker' | 'getCallerPreImage' | 'getObjectFieldNames' | 'getObjectSecurityMeta' | 'isRecordRowWritable' | 'logger' | 'maskOperationResult' | 'ownershipQueues' | 'pendingApproverUngrantedRead' | 'permissionEvaluator' | 'ql' | 'raiseWriteWallRefusal' | 'readableRowsScopeForPredicateWrite' | 'refusalOfUnreadableRow' | 'resolveCallerPosture' | 'resolveOperationPrincipals' | 'resolveHopWithheldFields' | 'resolveKernelService' | 'resolvePermissionSetsForContext' | 'resolvePreImageFloorDrop' | 'resolveSharingWriteVerdict' | 'resolveVettedDelegator' | 'resolveWriteScopeForSharing' | 'writeCheckFieldOptions' | 'tenancyPosture'>,
  ctx: PluginContext,
  ql: IObjectQLEngine,
  metadata: IMetadataService,
): AuthzMiddlewareFn {
  // [#27175] The handler is kept as well as registered: the record
  // field-access answer's `writable` runs THIS function over a synthetic by-id
  // update (`record-row-write-probe.ts`), so the verdict is the gate's own.
  // The organization wall's per-run memo of its callers' resolved facts.
  const wallCallerGrants = new RunCallerFactsMemo<Awaited<ReturnType<typeof resolveUserAuthzGrants>>>();
  const authzMiddleware: AuthzMiddlewareFn = async (opCtx: any, chainNext: () => Promise<void>) => {
    // [ADR-0129 D1] Judged under the object's name, never its storage name
    // (`judgedUnderObjectName`): the rebinding is the first statement, so no
    // step below reads the other.
    opCtx = judgedUnderObjectName(opCtx, ql);
    // [#21771] Whether THIS operation was issued from inside another engine
    // operation's pipeline (a cascade, a hook's `ctx.api` write), read before
    // this operation opens a scope of its own; and the scoped `next` every
    // exit below calls, so whatever the rest of the chain issues reads as
    // nested. See {@link engineOperationScope}.
    const nestedInOperation = this.engineOperationScope.getStore() === true;
    const run = (): Promise<void> => this.engineOperationScope.run(true, chainNext);
    // A read that holds its records is judged on the way out of whichever step
    // below admits it, for the caller as they came in (`record-hold-gate.ts`).
    const caller = opCtx.context;
    const next = opCtx.recordHold === undefined ? run : async (): Promise<void> => {
      await assertRecordsHoldable(opCtx, caller, {
        isWritable: (object, id, context) => this.isRecordRowWritable(object, id, context),
        read: (object, id, context) => this.ql.findOne(object, { where: { id }, fields: ['id'], context }),
        deny: (developerMessage, details) => new PermissionDeniedError(
          userFacingDenialMessage(ctx, 'record_access_denied', denialLocalesOf(caller)), details, developerMessage,
        ),
        logger: ctx.logger,
      });
      return run();
    };
    // [insert-check commit a016f08b8a] (the original card no longer resolves)
    // The write `check` step 3.6 installs on the operation context
    // for the engine to run: on an insert, after `beforeInsert`; [#19950] on
    // a predicate update, over every matched row once the payload is final.
    // Held here so the post-`next()` assertion below can read whether the
    // seam was honoured — an installed judgement that never ran is a write
    // this middleware did not gate, and it fails CLOSED and loudly rather
    // than passing for an allowed one.
    //
    // [#20013] Step 3.7 composes the Layer 0 tenant wall's stored-row
    // judgement into the same seam, so this one handle can carry either
    // judgement or both; the two flags say which, for the assertion's
    // wording and for its one stand-down (the data door, see there).
    let writeImageCheckSeam: WriteImageCheckSeam | null = null;
    // [#33051] What step 2.6 resolved for THIS operation alone — the access
    // depth plugin-sharing reads, and the external rung's grant stamp. Handed
    // to the rest of the chain on the operation's OWN envelope at `next()`
    // below, never written into the caller's: one caller envelope serves
    // every operation a request runs, concurrent ones included (a record
    // page's related lists are sibling reads), and a depth stamped onto it in
    // place was overwritten by a sibling's for another object before
    // plugin-sharing read it.
    let operationStamps: Record<string, unknown> | null = null;
    let businessCheckSeamInstalled = false;
    let tenantWallSeamInstalled = false;
    // [#10757] Retire every memoized permission-set resolution the moment a
    // WRITE passes through the engine. Deliberately the FIRST statement in
    // the middleware — ahead of the `isSystem` bypass immediately below —
    // because the writes most likely to change what a caller may see are
    // system ones: the platform seeder, a package publish, the auto-org-admin
    // grant. A guard that only saw user writes would leave a memo standing
    // across exactly the grants that matter. See {@link permissionSetMemo}.
    //
    // [#11968] When the engine owns the seam it has ALREADY bumped, earlier
    // in this same operation and ahead of every middleware — bumping again
    // here would be a second advance for one write. Harmless to the memo
    // (which only compares equality) but not harmless on the bus: the
    // `authz.invalidated` bridge publishes per bump. The guard below is
    // therefore about message count, not about correctness.
    //
    // [#27175] A row write probe is no write: it changes no grant, and it
    // must leave no shared state behind, so it advances nothing.
    //
    // [#30237] The verbs are the engine's write set (`WRITE_EPOCH_OPERATIONS`,
    // `@objectstack/objectql` `write-epoch.ts`, a devDependency here, so it is
    // spelled out): the recycle bin's `purge` removes rows or entries and its
    // `restore` writes rows back.
    if (
      !this.epoch.seamOwnedByEngine &&
      !isRowWriteProbe(opCtx) &&
      (opCtx.operation === 'insert' || opCtx.operation === 'update' || opCtx.operation === 'delete' ||
        opCtx.operation === 'purge' || opCtx.operation === 'restore')
    ) {
      this.epoch.bump('write');
    }

    // [#25251, ruling B] One system context stops short of the bypass: a
    // flow run's (`isSystem` with a `flowRunId`) — and [#25653] the rest of
    // app-authored automation's, a hook's `runAs: 'system'` and an action
    // body's (`isSystem` with the app-automation elevation mark). Their
    // writes to the four identity-assignment objects are refused here,
    // because the gates that judge those writes — the ADR-0090 D12
    // delegated-administration gate
    // below, and the identity write guard that keeps invitations and
    // memberships on the organization endpoints — all stand down for
    // `isSystem`. Every other system write, and every read, passes on to the
    // bypass unchanged. See `flow-system-identity-write-refusal.ts`.
    assertFlowSystemIdentityWriteAllowed(opCtx);
    // [Ruling record 6787890900] The same elevation, judged by the same
    // predicate, does not change or delete an append-only object's rows: a
    // ledger's rows are added by its owner and never changed. The bucket is
    // read off the live registry, and only for an elevation the predicate
    // names. See `flow-system-identity-write-refusal.ts`.
    assertAppAutomationAppendOnlyWriteAllowed(opCtx, (object) =>
      typeof ql?.getSchema === 'function' ? ql.getSchema(object) : undefined,
    );
    // [Ruling record 8013726162] The same elevation's insert into an
    // append-only object is refused too, unless the body that inserts is of
    // the app that owns the object (`own-ledger-insert.ts`, the one rule).
    assertAppAutomationAppendOnlyInsertAllowed(
      opCtx,
      (object) => (typeof ql?.getSchema === 'function' ? ql.getSchema(object) : undefined),
      ql?.registry,
      (line) => ctx.logger.warn(line),
    );
    // [ADR-0095 D1 · ADR-0123 D2] The same elevation, judged by the same
    // predicate, is judged by the organization wall of the caller it runs
    // for: elevation lifts the caller's business
    // rules, never the wall. A caller the wall denies (no active organization)
    // reads nothing of a tenant-scoped object, its delete and purge there match
    // nothing (the read rule), and every other write there is refused naming
    // the missing organization; a write that names or empties the organization
    // is judged for every caller. The wall is the caller's own Layer 0, over
    // the caller's own context, so its exemptions are the plain door's. An
    // elevation with no caller, and every platform system context, pass on
    // unchanged. See
    // `app-automation-organization-wall.ts`.
    //
    // One grants resolution per user and organization for the operation,
    // shared by the caller's facts and its delegator's, memoised under a flow
    // run (`app-automation-wall-delegator.ts`).
    const wallGrants = operationGrantsMemo((userId, tenantId) =>
      wallCallerGrants.resolve((opCtx.context as { flowRunId?: unknown } | undefined)?.flowRunId, userId, tenantId, () =>
        resolveUserAuthzGrants(ql, userId, tenantId ? { tenantId } : {}),
      ),
    );
    await applyAppAutomationOrganizationWall(opCtx, {
      isFederated: (object) => isFederatedObject(typeof ql?.getSchema === 'function' ? ql.getSchema(object) : undefined),
      // The door's facts for a caller whose context does not carry them (a
      // flow run's envelope carries no permission sets), resolved by the one
      // resolver the request path uses. A failed resolution grants nothing:
      // no sets and an empty membership set, which the wall reads closed.
      completeCaller: async (callerContext) => {
        const userId = callerContext.userId;
        if (typeof userId !== 'string' || userId === '') {
          return { ...callerContext, permissions: Array.isArray(callerContext.permissions) ? callerContext.permissions : [] };
        }
        try {
          const tenantId = typeof callerContext.tenantId === 'string' && callerContext.tenantId !== '' ? callerContext.tenantId : undefined;
          // Once per run: a flow run's operations share their caller's facts,
          // so the resolution is memoised under the run (never across runs,
          // and never for an operation that belongs to none).
          const grants = await wallGrants(userId, tenantId);
          return {
            ...callerContext,
            positions: grants.positions,
            permissions: grants.permissions,
            ...(grants.permissionSetAddresses ? { permissionSetAddresses: grants.permissionSetAddresses } : {}),
            accessible_org_ids: Array.isArray(callerContext.accessible_org_ids)
              ? callerContext.accessible_org_ids
              : grants.accessible_org_ids,
            ...(callerContext.posture === undefined && grants.posture !== undefined ? { posture: grants.posture } : {}),
          };
        } catch (err) {
          ctx.logger.warn(
            `[security] The organization wall could not resolve the grants of the user an elevated ` +
              `${String(opCtx.operation)} on '${String(opCtx.object)}' runs for; it judges the operation with none, ` +
              'which grants no exemption.',
            { object: opCtx.object, operation: opCtx.operation, error: err instanceof Error ? err.message : String(err) },
          );
          return { ...callerContext, permissions: [], accessible_org_ids: [] };
        }
      },
      // Layer 0 alone: the permission sets are loaded only where they decide
      // a platform operator's crossing.
      callerLayer0: async (callerContext, object, operation) => {
        const loadSets = async (): Promise<PermissionSet[]> => {
          try {
            return await this.resolvePermissionSetsForContext(callerContext);
          } catch (err) {
            // [N1] Unresolvable sets grant no exemption: the wall's verdict stands.
            ctx.logger.warn(
              `[security] The organization wall could not resolve the permission sets of the user an elevated ` +
                `${operation} on '${object}' runs for; it judges the operation with none, which grants no exemption.`,
              { object, operation, error: err instanceof Error ? err.message : String(err) },
            );
            return [];
          }
        };
        return this.computeTenantLayer0Only(loadSets, object, operation, callerContext);
      },
      // [ADR-0090 D10] The delegator's Layer 0, for a caller acting on behalf
      // of one: resolved for enforcement (the grants resolver's cache, no
      // explain-only provenance) and vetted with the plain door's prologue
      // refusals (a delegator who does not exist, or who is not a member of
      // the active organization), over the delegator's own context and sets.
      // Unresolvable sets grant no exemption, as for the caller.
      delegatorLayer0: async (callerContext, object, operation) => {
        const delegatorContext = await this.resolveVettedDelegator(operation, object, callerContext, (context) =>
          resolveDelegatorForEnforcement(ql, context, wallGrants),
        );
        if (delegatorContext === null) return null;
        const loadSets = async (): Promise<PermissionSet[]> => {
          try {
            return await this.resolvePermissionSetsForContext(delegatorContext);
          } catch (err) {
            ctx.logger.warn(
              `[security] The organization wall could not resolve the permission sets of the delegator an elevated ` +
                `${operation} on '${object}' acts for; it judges the operation with none, which grants no exemption.`,
              { object, operation, error: err instanceof Error ? err.message : String(err) },
            );
            return [];
          }
        };
        return this.computeTenantLayer0Only(loadSets, object, operation, delegatorContext);
      },
      rowInScope: async (object, id, layer0, context) => {
        // Read as the platform, by the wall's predicate alone, as step 2.7
        // reads the addressed row by the caller's — and where the write runs:
        // inside the transaction it carries, so a row the write's own
        // transaction wrote is there, and a single-connection store is not
        // asked for a second connection.
        const transaction = (context as { transaction?: unknown } | null | undefined)?.transaction;
        const row = await this.ql.findOne(object, {
          where: { $and: [{ id: typeof id === 'bigint' ? String(id) : id }, layer0] },
          context: { isSystem: true, ...(transaction !== undefined ? { transaction } : {}) },
        });
        return !!row;
      },
      notFound: (object, id, context) => recordNotFoundError(object, id as string | number, context as any),
    });

    // [#34885] An action body's insert is owner-stamped as a direct create
    // is: the body's `ctx.api` / `ctx.engine` run the invoker's envelope
    // elevated with the `'action'` mark, and the bypass below skips step 3.5,
    // so without this the row landed with `owner_id` null and its invoker,
    // on a private object, could neither read nor update it. An EMPTY owner
    // only, the envelope's own principal only (nothing for the guest), keyed
    // on the `'action'` mark only — flows, hooks and every other system write
    // are unchanged. See `owner-anchor-stamp.ts`.
    if (opCtx.operation === 'insert' && opCtx.data && typeof opCtx.data === 'object' && isActionBodyElevation(opCtx.context)) {
      const fields = await this.getObjectFieldNames(metadata, opCtx.object, ql);
      if (fields?.has('owner_id') && ownerIsStampable(ql?.getSchema?.(opCtx.object))) {
        stampActionBodyInsertOwners(opCtx.data, opCtx.context, isGuestEnvelope(opCtx.context), fields.has(QUEUE_FIELD));
      }
      // [#46272] A company it names is judged as the person who started it.
      await assertActionCreatesInReachedCompanies(this, ctx, opCtx);
    }

    // System operations bypass security
    if (opCtx.context?.isSystem) {
      return next();
    }

    // ADR-0056 (Option A) — declaration-derived PUBLIC-FORM grant. A public
    // form submission carries `publicFormGrant: { object }` derived from the
    // form's declared target (set by the rest-server form-submit route). It
    // authorizes ONLY create + the immediate read-back on THAT object — never
    // anything else, and never the anonymous fall-open. This lets public forms
    // work under secure-by-default (anonymous-deny) WITHOUT a deployment-configured
    // `guest_portal`, scoped to exactly the declared object (the field
    // allow-list is enforced at the route; the context is request-scoped).
    //
    // [#21062] The grant ADMITS; it never bypasses the result masker. What
    // it hands back — the created record the route echoes, a read-back —
    // passes step 4 ({@link maskOperationResult}) for the caller the grant
    // stands in for, resolved exactly as the data plane resolves it: the
    // permission sets `resolvePermissionSetsForContext` answers for the
    // grant's context (no user id, so no baseline: the deployment's guest
    // set when it registers one, otherwise none) and the posture those sets
    // read (`resolveCallerPosture`, the zero-set stand-in included). A
    // grant context never reaches the principal-less refusal below
    // ([#21908]), whatever it carries: the grant is a declaration-derived
    // admission, decided here, and the submitter is a non-system caller,
    // which is who every `maskingRule` declares itself for.
    const formGrant = opCtx.context?.publicFormGrant;
    if (formGrant && typeof formGrant === 'object' && (formGrant as { object?: string }).object) {
      const grantObject = (formGrant as { object: string }).object;
      const allowed =
        opCtx.object === grantObject &&
        ['insert', 'find', 'findOne', 'count'].includes(opCtx.operation);
      if (allowed) {
        // [#3022] The grant bypasses every downstream write gate (FLS 2.5,
        // owner anchor 3.5, tenant CHECK) — so the system-managed anchors
        // must be forced HERE, before the write is admitted. An anonymous
        // submission has no principal to backfill from and no conceivable
        // transfer authorization, so a supplied `owner_id` /
        // `organization_id` / audit column is stripped from every row (the
        // route-side field allow-list is the first net; this is the
        // data-layer boundary that holds even if a FormView declares — or
        // a zero-section form falls open to — one of these columns).
        // Ownership stays NULL for object hooks / the first-admin
        // bootstrap to assign, exactly like other anonymous-seeded rows.
        // [ADR-0138 D1] This is the form doors' half of "the guest never
        // owns"; the endpoint doors' half is the owner-anchor stamp's guest
        // branch (step 3.5), which a grant context never reaches.
        if (opCtx.operation === 'insert' && opCtx.data && typeof opCtx.data === 'object') {
          const rows = Array.isArray(opCtx.data) ? opCtx.data : [opCtx.data];
          const stripped = new Set<string>();
          for (const row of rows) {
            if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
            for (const field of PUBLIC_FORM_SERVER_MANAGED_FIELDS) {
              if (Object.prototype.hasOwnProperty.call(row, field)) {
                delete (row as Record<string, unknown>)[field];
                stripped.add(field);
              }
            }
          }
          if (stripped.size > 0) {
            ctx.logger.warn(
              `[security] public-form insert on '${grantObject}' supplied server-managed ` +
                `field(s) [${[...stripped].join(', ')}] — stripped: an anonymous form submission cannot set ` +
                `ownership, tenancy or audit columns`,
            );
          }
        }
        // [#21062] The masker's inputs, read BEFORE the operation runs and
        // failing CLOSED as the data plane's do: a masker that cannot know
        // its rules must not let the echo out, and refusing before `next()`
        // leaves nothing written behind a refusal. The anonymous submitter
        // acts for nobody, so there is no delegator to intersect.
        let grantCallerSets: PermissionSet[];
        try {
          grantCallerSets = await this.resolvePermissionSetsForContext(opCtx.context);
        } catch (e) {
          ctx.logger.error(
            `[security] permission resolution failed for public-form operation '${opCtx.operation}' on ` +
              `object '${opCtx.object}' — denying request (fail-closed)`,
            e instanceof Error ? e : new Error(String(e)),
          );
          throw new PermissionDeniedError(
            `[Security] Access denied: permission subsystem unavailable for ` +
              `operation '${opCtx.operation}' on object '${opCtx.object}'`,
          );
        }
        const grantCallerPosture = await this.resolveCallerPosture(opCtx.object, grantCallerSets);
        if (grantCallerPosture.unresolved) {
          const cause: UnresolvedPostureCause = grantCallerPosture.unresolvedCause ?? 'unknown';
          ctx.logger.error(
            unresolvedPostureLogLine(opCtx.object, opCtx.operation, String(opCtx.context?.userId ?? 'unknown'), cause),
          );
          throw new PermissionDeniedError(
            unresolvedPostureDenialMessage(opCtx.object, opCtx.operation, cause),
            { operation: opCtx.operation, object: opCtx.object },
          );
        }
        await next();
        // The grant stands in for a caller this context does not resolve, so a
        // computed field read through a reference cannot be judged for it on
        // the referenced object: it is withheld (fail closed).
        this.maskOperationResult(opCtx, grantCallerSets, grantCallerPosture, null, computedFieldsReadingThroughReferences(grantCallerPosture.computedFieldInputs));
        return;
      }
      throw new PermissionDeniedError(
        `[Security] Access denied: public-form grant permits only create/read-back on '${grantObject}', ` +
          `not '${opCtx.operation}' on '${opCtx.object}'`,
        { operation: opCtx.operation, object: opCtx.object },
      );
    }

    // [ADR-0103] Engine-owned write guard. Fail-closed on a user-context
    // generic write to a `system`/`append-only` object whose resolved
    // affordances forbid the verb (the engine-owned default). Keyed off
    // resolveCrudAffordances, not the raw bucket, so the admin/user-writable
    // members (RBAC link tables, prefs, messaging config) — which declare
    // userActions opening their verbs — pass through to the DelegatedAdminGate
    // / RLS below. System/boot writes carry `isSystem` and short-circuited
    // above; context-less service writes carry no userId and pass this
    // guard by construction, to be refused below ([#21908] ADR-0096 D5).
    // Runs BEFORE the principal-less refusal so engine-owned
    // tables fail CLOSED for principal-less-but-user-context callers.
    assertEngineOwnedWriteAllowed(
      // [#12481] The contract's getSchema answers `ServiceObject |
      // undefined`, which satisfies the guard's `EngineOwnedSchemaLike`
      // slice directly — the pre-#12481 `as` narrowing of an `unknown`
      // return is gone. The runtime probe stays: doubles and foreign
      // engines may omit the member (the contract header's own caveat).
      typeof ql?.getSchema === 'function'
        ? ql.getSchema(opCtx.object)
        : undefined,
      opCtx.operation,
      opCtx.context,
      // [#40712] The engine's own referential clear (ruling record 7879607008),
      // read off the operation, never off the inheritable context.
      { referentialClear: opCtx.referentialClear, data: opCtx.data },
    );

    // [ADR-0090 D12] Delegated-administration gate. Writes to the RBAC
    // link tables (assignments / bindings / direct grants / env-set
    // authoring) are a GOVERNED operation: tenant-level admins pass
    // through to the ordinary CRUD/RLS checks; delegates need a covering
    // adminScope (BU subtree + allowlist + strict containment); everyone
    // else — including holders of plain CRUD grants on these tables — is
    // denied. Runs BEFORE the principal-less refusal below so RBAC
    // tables fail CLOSED for principal-less non-system contexts.
    //
    // It judges before any grant is read, in its own words; on the by-id
    // update or delete the caller addressed, a caller the read door refuses
    // is answered that read refusal instead, and a row its read does not
    // return the read door's not-found — {@link readDoorAnswerForGateRefusal}.
    if (this.delegatedAdminGate) {
      try {
        await this.delegatedAdminGate.assert(opCtx);
      } catch (refusal) {
        const answer = await readDoorAnswerForGateRefusal.call(this, opCtx, refusal, nestedInOperation);
        // [#34699] The scope refusal's `message` is the gate's reason, in
        // English and in API names; the user's half rides `userMessage`.
        if (answer instanceof DelegationScopeViolationError) {
          (answer as DelegationScopeViolationError & { userMessage?: string }).userMessage = userFacingDenialMessage(
            ctx,
            'delegation_scope_violation',
            denialLocalesOf(opCtx.context),
          );
        }
        throw answer;
      }
    }

    const positions = opCtx.context?.positions ?? [];
    const explicitPermissionSets = opCtx.context?.permissions ?? [];

    // [#21908] ADR-0096 D5 strict mode, 1. permission-set resolution, and
    // [ADR-0090 D10] the delegator's sets: the CONTEXT prologue, refused or
    // resolved before any gate below runs. One method, because the security
    // service's master-detail write member (`checkControlledByParentWrite`)
    // must refuse and resolve a context exactly as this path does — see
    // {@link SecurityPlugin.resolveOperationPrincipals}, which carries each
    // step's reasoning.
    const principals = await this.resolveOperationPrincipals(opCtx.operation, opCtx.object, opCtx.context);
    const { permissionSets, delegatorSets } = principals;
    // Replaced where the caller's own is: step 2.7b marks both.
    let { delegatorContext } = principals;
    // [ADR-0058 D4] What the by-id pre-image gate (step 2.7) decided about the
    // platform ownership floor for THIS write. The post-image check (step
    // 3.6) reads it so that a USING-only policy set is held, on the new row,
    // to the same write-class policies the pre-image admitted the caller by.
    // Null until step 2.7 runs. A by-id update post-image is judged on a path
    // where it did (same single id, same guard triple). A predicate update
    // never reaches 2.7, so its per-row check (step 3.6, [#19950]) keeps the
    // floor on exactly the terms its `where` scope does: step 3 decides the
    // floor per matched row ({@link predicateFloorDropIds}), and the check
    // reads that decision for each row it judges; on a `controlled_by_parent`
    // detail the master gate vouched for, both carry no floor
    // ({@link predicateMasterGateRowIds}).
    let preImageFloorOpts: RlsFilterOptions | null = null;
    // [#35802] The predicate write's per-row floor decision: the matched rows
    // whose platform ownership floor step 3 replaced, in Layer 1 or for the
    // post-image alone, because a by-id write of each would have had it
    // replaced ({@link predicateWriteFloorDropIds}).
    // Null until step 3 runs, and on every write it does not decide for. Step
    // 3.6's per-row check reads it when the engine hands the rows over, which
    // is after step 3 has run.
    let predicateFloorDropIds: ReadonlySet<unknown> | null = null;
    // [#40216] Its Modify All twin: the matched rows record access alone
    // admits for a holder (owner, `edit` share, queue, asked with the bypass
    // withheld), whose post-image is checked as a member's is
    // ({@link modifyAllRecordAccessIds}). Null where step 3 decides none.
    let predicateRecordAccessIds: ReadonlySet<unknown> | null = null;
    // [#40216] On the by-id path: the target row is admitted for a Modify All
    // holder by record access ALONE (an `edit` share, the queue), the
    // composition without it refusing the pre-image. Only then does the
    // holder change the row's owner or queue as that member would. A row the
    // composition admits anyway (the authored policy, the owner term) keeps
    // the answer it had.
    let modifyAllRecordAccessAlone = false;
    // [ADR-0090 D10] The same answer for the person an on-behalf-of write is
    // made for.
    let delegatorRecordAccessAlone = false;
    // [ADR-0055 §3 as amended 2026-11-22 · ruling record 7073030861] The
    // COVERAGE VOUCH on the predicate path: the rows ADR-0055's master gate
    // (step 2.8) judged for this addressed predicate update or delete of a
    // `controlled_by_parent` detail, having refused none: on the caller's pass,
    // and on an on-behalf-of write on the delegator's pass too, where the
    // vouch is for the delegator's half alone. Null until the gate returns,
    // and on every other write: a by-id write (step 2.7 vouches there), a
    // nested or referential one, an object that derives nothing from a
    // master. Step 3 hands the platform ownership floor to the
    // gate for exactly these rows and scopes the write to them; step 3.6
    // holds a predicate update's rows to the check composed on the same
    // decision.
    let predicateMasterGateRowIds: readonly unknown[] | null = null;
    // [ADR-0090 D10] The twin of {@link preImageFloorOpts} for the DELEGATOR
    // of an on-behalf-of write: what the delegator's OWN direct by-id write of
    // this row composes with. Null on the ordinary path and until step 2.7
    // runs; step 3.6 reads it so the post-image is held to the delegator's own
    // check as well.
    let delegatorPreImageFloorOpts: RlsFilterOptions | null = null;
    // [ADR-0142 D4] The sharing write verdict step 2.7 obtained for the row it
    // judged, where it asked one (the floor in play, not delegated). Step 3.5's
    // claim admission reads it rather than asking a second time.
    let preImageSharingVerdict: { id: string; verdict: SharingWriteVerdict } | null = null;

    // [ADR-0066 D2/D3] Resolve the object's security posture (private flag,
    // platform-global flag, capability contract) once for the checks below.
    // [#20995] For a caller who resolved NO permission set this is the
    // stand-in that carries the object's masking rules and [#21063] its
    // per-field capability contract, and no grant-based narrowing — see
    // resolveCallerPosture, which the field projections read too.
    const secMeta = await this.resolveCallerPosture(opCtx.object, permissionSets);
    // Field-level security covers what a value is computed from, on a record
    // read through a reference too: the computed fields withheld for that
    // (resolveHopWithheldFields), asked once per operation and only by a
    // reader that needs them — the query guards (2.5b, 2.9) and step 4.
    let hopWithheldMemo: Promise<Set<string>> | undefined;
    const hopWithheld = (): Promise<Set<string>> =>
      (hopWithheldMemo ??= this.resolveHopWithheldFields(secMeta, opCtx.context, { fallbackOnEmptySets: false }));

    // [#3545] Fail CLOSED when the object's own posture could not be resolved.
    // #3545 accepted the API-exposure gate's fail-open on unresolvable metadata
    // because that gate is a SURFACE-AREA control while THIS middleware is the
    // authorization boundary and enforces regardless. That holds only if the
    // boundary's own inputs are trustworthy — and two of them are read from the
    // same metadata and default permissively: an unresolved `access.default`
    // reads as PUBLIC (so a plain `'*'` wildcard covers an object ADR-0066 D2
    // says it must not) and an unresolved `requiredPermissions` reads as NO
    // CONTRACT (so the D3 capability AND-gate below is skipped entirely). Both
    // are access-NARROWING declarations, so failing to read them must never
    // resolve to a grant (ADR-0049) — the same stance the permission-resolution
    // failure above and the dangling-delegator checks already take.
    //
    // Blast radius is bounded to exactly the risky case: system/boot writes
    // (`isSystem`) short-circuited above and principal-less contexts were
    // refused there ([#21908] ADR-0096 D5),
    // so reaching here means a principal asking for an object whose
    // declaration is missing — one with resolved grants, or [#20995] one
    // resolving none, whose masking rules and [#21063] field capability
    // contract come from this same posture and are unknown while it is
    // unreadable. Cold start therefore
    // does NOT trip this — that window is served by the earlier short-circuits,
    // not by the permissive default — which is why the tiered decision recorded
    // for the exposure gate (transient unavailability → fail open) can stay
    // fail-open there while the boundary itself fails closed here.
    //
    // [#10401] …and the refusal has to SAY that, because the sentence it used
    // to carry said something else. "The security posture could not be
    // resolved" describes an internal security step, so every reader — human
    // and model — read it as a permissions problem and went hunting for a
    // sharing rule to change; and it covered two conditions with two
    // different remedies (an unpublished draft, which is *publish it*, and a
    // genuinely unreadable declaration, which is not). The DENY is unchanged
    // — same `PermissionDeniedError`, same `PERMISSION_DENIED`, same 403 —
    // only the explanation is now honest about which condition this is and
    // about permissions not being the lever. Wording for both surfaces lives
    // in `unresolved-posture.ts`; see its header for the measured cost of the
    // old sentence.
    if (secMeta.unresolved) {
      const cause: UnresolvedPostureCause = secMeta.unresolvedCause ?? 'unknown';
      ctx.logger.error(
        unresolvedPostureLogLine(
          opCtx.object,
          opCtx.operation,
          String(opCtx.context?.userId ?? 'unknown'),
          cause,
        ),
      );
      throw new PermissionDeniedError(
        unresolvedPostureDenialMessage(opCtx.object, opCtx.operation, cause),
        { operation: opCtx.operation, object: opCtx.object },
      );
    }

    // [#2850 / #7626] $expand sub-reads take the FULL gate — there is no
    // waiver here any more, and the deletion is the fix.
    //
    // #2850 routed the engine's expand path back through this middleware
    // (`find` re-entered for the referenced object carrying `__expandRead`, a
    // server-set marker `executionContext` never takes from a client), which
    // is what put the referenced object's RLS and FLS on the expansion at
    // all. That part stands. What it also added was a relaxation:
    //
    //     operation === 'find' && __expandRead && !secMeta.isPrivate
    //         → skip the CRUD + requiredPermissions throw-gates
    //
    // …justified as "a PUBLIC referenced object is covered by the '*'
    // wildcard grant and thus already broadly readable, so gating the
    // EXPANSION adds no protection and only surfaces never-designed-for-
    // expand modeling gaps". Neither half of that premise held (#7626):
    //
    //   1. `secMeta.isPrivate` reads `access.default` (ADR-0066 D2 — whether
    //      a `'*'` wildcard COVERS the object), which is a different axis
    //      from the `sharingModel` OWD an object declares to scope its ROWS.
    //      `showcase_contact` declares `sharingModel: 'private'` and no
    //      `access` block, so it read as "public" and the waiver fired for it
    //      — as it did for every object that leaves `access` unset, which is
    //      almost all of them.
    //   2. "already broadly readable" was never CHECKED. The waiver asks
    //      nothing about the caller's grants, so it fired hardest for the
    //      caller who holds NONE — #2850's own pin waives the gate for a
    //      permission set with `objects: {}`. Where the premise is true the
    //      waiver is inert (the CRUD gate would pass anyway); its only
    //      non-vacuous effect is on callers the gate meant to refuse.
    //
    // Measured on the real showcase app: a `contributor`-only session 403'd
    // on `GET /data/showcase_contact/:id` received the same contact FULLY
    // materialised — all 18 fields, `email` included — through
    // `?$expand=contact` on an invoice it legitimately owns. Both gates were
    // bypassed at once, because step 2.6 below stashes `__readScope` from
    // `getEffectiveScope`, which answers `'org'` when NO set grants the op
    // (safe only because the caller is denied separately — and the waiver is
    // what stopped them being denied). So the skipped CRUD check also handed
    // plugin-sharing an org-wide read depth and dissolved the OWD row scope.
    //
    // Removing it restores one rule for every referenced object, the rule
    // #2850 already applied to the private half: an expansion may reveal only
    // rows the caller could have read directly. Nothing over-blocks a
    // legitimate lookup — `expandRelatedRecords` catches the refusal and
    // retains the bare FK id (its documented graceful degradation), so a
    // caller who cannot read the referenced object gets the id it already
    // had, not an error on the parent read.
    //
    // `__expandRead` itself stays: it is the marker the storage/comment
    // access hooks strip as a privileged widening input, and `core`'s
    // operation-private-keys list is what keeps it unforgeable from the wire.

    // [ruling record 8033782226] The engine's own referential write: the
    // `set_null` clear of one lookup on a record that points at a deleted one,
    // and the recycle-bin restore's re-link of it. Deleting a record is what the
    // person was authorized for; that a link to it empties follows from the
    // author's `deleteBehavior` (`restrict` is the author's way to refuse the
    // delete instead). So no check below asks what the CALLER, or an ADR-0090
    // D10 delegator, may do to the record that holds the link:
    //
    //   • a required capability (1.5) and the object grant (2);
    //   • the row scope of a policy's `using` and the ownership floor (2.7);
    //   • edit access to the parent document (2.8);
    //   • field-level security on the lookup (2.5);
    //   • the ownership-transfer grant, when the lookup is `owner_id` (3.5).
    //
    // What judges the ROW, not the person, stays: the organization wall on the
    // stored row (2.7a) and on its new image (3.7), a DECLARED `check` (3.6; a
    // policy without one does not judge this write by its `using`), the
    // engine-owned and delegated-administration gates above, and in the engine
    // the required link, the validation rules and the app's hooks.
    //
    // Read off the OPERATION (`isBareReferentialWrite`), ⛔ never off the
    // context, and ⛔ not `isSystem`, whose bypass at the top of this middleware
    // is total. The `cascade` arm is not covered: deleting whole child rows is
    // data destruction and keeps the operator's own delete authority.
    //
    // It covers the one lookup at the value the engine wrote. A field that
    // stands beside it is the person's write: then every check runs, and those
    // that read the patch field by field (2.5, 3.5) judge what stands beside.
    const besideReferentialWrite = fieldsBesideReferentialWrite(opCtx.operation, opCtx.referentialClear, opCtx.data);
    const engineReferentialWrite = isBareReferentialWrite(opCtx.operation, opCtx.referentialClear, opCtx.data);

    // 1.5. [ADR-0066 D3/⑤] requiredPermissions AND-gate — a capability
    //      prerequisite checked BEFORE the CRUD grant (ADR §Precedence): a
    //      caller missing any required capability is denied regardless of how
    //      permissive their grants are. Per-operation (⑤): only the caps for
    //      THIS operation's CRUD class (plus any all-operations caps) apply.
    if (permissionSets.length > 0 && !engineReferentialWrite) {
      const required = requiredCapsForOperation(secMeta.requiredPermissions, opCtx.operation);
      if (required.length > 0) {
        const held = this.permissionEvaluator.getSystemPermissions(permissionSets);
        const missing = required.filter((cap) => !held.has(cap));
        // [ADR-0090 D10] Both principals must hold every required capability.
        const missingDel = delegatorSets
          ? required.filter((cap) => !this.permissionEvaluator.getSystemPermissions(delegatorSets!).has(cap))
          : [];
        if (missing.length > 0 || missingDel.length > 0) {
          const allMissing = [...new Set([...missing, ...missingDel])];
          // [#7451] Two messages, two audiences — the #7414 split, applied to
          // the gate one step above the CRUD grant.
          //
          // The user's half REUSES `permission_denied` rather than adding a
          // key, and that is the classification, not laziness. A caller
          // missing a CRUD bit and a caller missing a `requiredPermissions`
          // capability are in the SAME situation: their grants do not cover
          // this action and an administrator is the remedy. "Capability" vs
          // "object permission" is a fact about our authorization model, and
          // the model is precisely what must not reach a toast — the sentence
          // would have to name capability IDs (`manage_x`) to say anything
          // more, which is internal vocabulary by construction.
          //
          // The developer half is the previous sentence BYTE FOR BYTE, logged
          // at the throw site and attached as a SIBLING of `details` (never a
          // member — `details` is what the runtime dispatcher serialises to
          // the browser; #7414 measured that, and #7450 tracks the disclosure
          // that already exists there). `code` / `statusCode` / `details`,
          // including `requiredPermissions` and `missingPermissions`, are
          // untouched: which gate answered stays fully legible to a developer.
          const developerMessage =
            `[Security] Access denied: '${opCtx.object}' (operation '${opCtx.operation}') requires capability ` +
            `[${required.join(', ')}] — ${missing.length > 0 ? 'caller' : 'the delegator'} is missing [${allMissing.join(', ')}]`;
          logGateRefusal(ctx.logger, opCtx, developerMessage, {
            operation: opCtx.operation,
            object: opCtx.object,
            requiredPermissions: required,
            missingPermissions: allMissing,
            userId: opCtx.context?.userId ?? 'unknown',
          });
          throw new PermissionDeniedError(
            userFacingDenialMessage(ctx, 'permission_denied', denialLocalesOf(opCtx.context)),
            {
              operation: opCtx.operation,
              object: opCtx.object,
              positions,
              permissionSets: explicitPermissionSets,
              requiredPermissions: required,
              missingPermissions: allMissing,
            },
            developerMessage,
          );
        }
      }
    }

    // 2. CRUD permission check (except the engine's own referential write).
    //
    // [#21079] ADR-0056 D2 — the deny baseline. NOT guarded on a resolved
    // set: a caller who resolves none is asked the same grant question over
    // its empty list, and an empty list grants nothing, so it is refused
    // here with the same `PERMISSION_DENIED` any ungranted caller gets. The
    // guard this replaced admitted that caller to every object no set
    // grants. A principal-less context never reaches this line — it was
    // refused above ({@link isPrincipalLessContext}, [#21908] ADR-0096 D5).
    //
    // [ADR-0090 D12, ruling of record 6663849489] One admission beside the
    // grant: a delegate reads the business units its admin scopes cover. For
    // a read of `sys_business_unit` no set grants, `delegatedUnitReadScope`
    // answers the `id IN <covered units>` scope step 3 ANDs into the read, or
    // null — and null keeps the refusal below. Every condition and why it is
    // no wider is on that function.
    //
    // [#39485 · ruling 7402324742] And a second, of the same shape: the
    // pending approver reads the records a pending step waits on them for,
    // confined to `id IN <the ids the approvals service vouches for>`
    // (`pendingApproverUngrantedRead`, where every condition is), and [#44501]
    // to the details directly under those records.
    let delegatedUnitScope: Record<string, unknown> | null = null;
    let pendingApproverScope: Record<string, unknown> | null = null;
    // [ADR-0148 D2] And two of a delete's, both of which leave the grant's own
    // answer as it is:
    //
    //  - `ownDelete`: `allowDeleteOwn` may admit this one record, if the person
    //    owns it. Asked here from memory; step 2.65 reads the owner and settles
    //    it, before anything else about the row is judged.
    //  - `ownLine`: the engine's cascade is deleting a line of a record that key
    //    admitted (`OperationContext.cascadeDelete`). It stands in for this one
    //    check, for the principal the key admitted; every later step judges the
    //    line as it judges any other.
    //    [#48183] Not for a line held to its own company that the principal does
    //    not read: that one needs the delete grant. A line asked by a list of
    //    ids was read as the caller before it was asked.
    const ownDelete = ownDeleteQuestionOf(this.permissionEvaluator, {
      operation: opCtx.operation,
      object: opCtx.object,
      id: opCtx.operation === 'delete' ? this.extractSingleId(opCtx) : null,
      multi: opCtx.options?.multi === true,
      cascadeIssued: opCtx.cascadeDelete !== undefined,
      schemaOf: (name) => (typeof ql?.getSchema === 'function' ? ql.getSchema(name) : undefined),
      deletesByCondition: deletesByConditionOf(ql),
      isPrivate: secMeta.isPrivate,
      caller: { userId: opCtx.context?.userId, permissionSets },
      ...(delegatorSets ? { delegator: { userId: delegatorContext?.userId, permissionSets: delegatorSets } } : {}),
    });
    const ownLine = opCtx.operation === 'delete' ? opCtx.cascadeDelete?.line : undefined;
    const lineId = ownLine ? this.extractSingleId(opCtx) : null;
    const standsForLine = async (admitted: boolean | undefined, principal: any, sets: PermissionSet[]): Promise<boolean> =>
      admitted === true && !(lineId != null && await this.detailWithheldFromWriter(opCtx.object, lineId, principal, sets));
    let objectGrantDenied: (() => PermissionDeniedError) | undefined;
    if (!engineReferentialWrite) {
      const allowed = ownDelete !== null || await standsForLine(ownLine?.caller, opCtx.context, permissionSets) || this.permissionEvaluator.checkObjectPermission(
        opCtx.operation,
        opCtx.object,
        permissionSets,
        { isPrivate: secMeta.isPrivate },
      );
      if (!allowed) {
        delegatedUnitScope = await delegatedUnitReadScope(this.delegatedAdminGate, opCtx, permissionSets, delegatorSets);
        // Step 3 ANDs the scope into the query, so a read carrying none is not admitted.
        if (!delegatedUnitScope && opCtx.ast) {
          pendingApproverScope = (await this.pendingApproverUngrantedRead(
            opCtx.object, opCtx.operation, opCtx.context, delegatorSets,
          ))?.scope ?? null;
        }
      }

      objectGrantDenied = (): PermissionDeniedError => {
        // [#7414] TWO messages, two audiences — the split #7307 made for
        // `DELETE_RESTRICTED`, reached from the authorization side and through
        // the SAME catalog.
        //
        // `message` is what a BUSINESS USER reads, because both transports
        // ship it verbatim as the body's human-readable string and Console
        // renders it as-is in a toast. It is now a localized sentence that
        // names no object, no operation and no position.
        //
        // `developerMessage` is the previous sentence BYTE FOR BYTE. Where it
        // goes is where this card had to diverge from #7307, and the reason is
        // measured, not assumed. #7423 shipped its developer half over the
        // wire on the grounds that "it discloses nothing the envelope did not
        // already carry: `dependentObject` and `object` are API names on the
        // same body". That premise does NOT hold here on both transports:
        //
        //   - `@objectstack/rest`'s `mapDataError` 403 branch builds
        //     `{ error, code, object? }` and never reads `error.details`, and
        //     that `object` is the object the ROUTE named — so `positions`,
        //     the operation, and (on a cascade) the CHILD object's API name
        //     reach the client through NOTHING but this message today;
        //   - the runtime dispatcher does spread `e.details` onto the body
        //     (`http-dispatcher.ts` → `buildApiError` → `error.details`), so
        //     there they are already disclosed.
        //
        // One error class cannot honestly have a per-transport disclosure
        // policy, and a card whose purpose is to REDUCE what a browser is told
        // must not add a new disclosure on the transport that discloses less.
        // So the developer half is NOT shipped: it goes to the server log,
        // which is where an app builder debugging a 403 already looks. It is
        // attached to the error as a SIBLING of `details`, never a member of
        // it — `details` is the field the dispatcher serialises.
        //
        // `code` / `statusCode` / `details` are untouched: one
        // `PERMISSION_DENIED` (ADR-0112), one 403, two sentences.
        const developerMessage =
          `[Security] Access denied: operation '${opCtx.operation}' on object '${opCtx.object}' ` +
          `is not permitted for positions [${positions.join(', ')}]`;
        logGateRefusal(ctx.logger, opCtx, developerMessage, {
          operation: opCtx.operation,
          object: opCtx.object,
          positions,
          userId: opCtx.context?.userId ?? 'unknown',
        });
        // An assistant is told why where its ceiling alone is what closes the
        // object, and only there (`agent-private-object.ts`): the sentence
        // changes and `details.reason` marks it, the code and the status stay.
        const agentCeilingAlone = closedByAgentCeilingAlone(this.permissionEvaluator, {
          operation: opCtx.operation,
          object: opCtx.object,
          isPrivate: secMeta.isPrivate,
          readCapabilities: requiredCapsForOperation(secMeta.requiredPermissions, 'find'),
          permissionSets,
          delegatorSets,
        });
        return new PermissionDeniedError(
          userFacingDenialMessage(ctx, agentCeilingAlone ? 'agent_private_object' : 'permission_denied', denialLocalesOf(opCtx.context)),
          {
            operation: opCtx.operation,
            object: opCtx.object,
            positions,
            permissionSets: explicitPermissionSets,
            ...(agentCeilingAlone ? { reason: AGENT_PRIVATE_OBJECT_REASON } : {}),
          },
          developerMessage,
        );
      };
      if (!allowed && !delegatedUnitScope && !pendingApproverScope) throw objectGrantDenied();

      // [ADR-0090 D10] The delegator must independently grant the same op — an
      // agent may never act beyond the reach of the user it stands in for.
      if (delegatorSets && ownDelete === null && !(await standsForLine(ownLine?.delegator, delegatorContext, delegatorSets)) && !this.permissionEvaluator.checkObjectPermission(
        opCtx.operation,
        opCtx.object,
        delegatorSets,
        { isPrivate: secMeta.isPrivate },
      )) {
        throw new PermissionDeniedError(
          `[Security] Access denied: on-behalf-of principal may not '${opCtx.operation}' ` +
            `'${opCtx.object}' — the delegator lacks that grant (ADR-0090 D10 intersection)`,
          { operation: opCtx.operation, object: opCtx.object, positions, permissionSets: explicitPermissionSets },
        );
      }
    }

    // 2.6. [ADR-0057 D1] Stash the grant's access DEPTH for this object so the
    //      sharing service can widen the owner-match (owner_id IN unit-set)
    //      while still OR-ing in shares. Owner-set expansion needs the BU graph
    //      (plugin-sharing), so we pass the depth (its scope, and the units it
    //      applies in, `record-depth.ts`), not the resolved set.
    if (permissionSets.length > 0) {
      const sc: any = opCtx.context;
      const stamps: Record<string, unknown> = {};
      operationStamps = stamps;
      // [ADR-0090 D10 — maintainer ruling 2026-09-08, option 1] The DELEGATED
      // principal's own depth is its ceiling's DECLARED depth, and a ceiling
      // that declares none says nothing about visibility — so the delegator's
      // depth stands (`resolveCeilingDepth`). Before this, the ceiling's
      // silence was read as `own` by `getEffectiveScope`'s owner-only default
      // and every `viewAllRecords` manager collapsed to `own + shares` the
      // moment an OAuth MCP client asked on their behalf.
      //
      // ⛔ VISIBILITY DEPTH only. The ceiling's CRUD bits (step 2.5 above),
      // its `allowTransfer` refusal (step 2.9), its managed-object write
      // denies and its private-object exclusion are all decided elsewhere and
      // are untouched — see the subtraction table on the ceiling sets.
      //
      // The delegator's leg is the delegator's own depth, from the delegator's
      // own context, units included; the agent's is a ceiling, held at no post,
      // so it carries no legs.
      const depthFor = async (opClass: 'read' | 'write'): Promise<{ agentLeg: RecordDepth; delegatorLeg: RecordDepth } | null> => {
        if (!delegatorSets) return null;
        const delegatorLeg = await resolveRecordDepth(this, opClass, opCtx.object, delegatorContext, delegatorSets, { isPrivate: secMeta.isPrivate });
        const agentLeg = await resolveCeilingDepth(this, opClass, opCtx.object, opCtx.context, permissionSets, { isPrivate: secMeta.isPrivate });
        return { agentLeg, delegatorLeg };
      };
      // The AGENT's own depth drives plugin-sharing's owner-match for the
      // agent identity (unchanged on the non-delegated path).
      if (['find', 'findOne', 'count', 'aggregate'].includes(opCtx.operation)) {
        const delegated = await depthFor('read');
        stamps.__readScope = delegated
          ? delegated.agentLeg
          : await resolveRecordDepth(this, 'read', opCtx.object, opCtx.context, permissionSets, { isPrivate: secMeta.isPrivate });
        // [ADR-0090 D10] Stash the DELEGATOR's own read depth SEPARATELY (not a
        // min of the two). The OWD/sharing owner-match is identity-scoped:
        // plugin-sharing re-runs the owner filter under the delegator's
        // identity + THIS depth and AND-s it in, giving a true per-identity
        // intersection. Narrowing __readScope alone would wrongly scope the
        // AGENT's identity to the delegator's depth (owner_id = agentId),
        // hiding the very rows the delegator legitimately owns.
        if (delegated) stamps.__delegatorReadScope = delegated.delegatorLeg;
      } else if (['update', 'delete', 'transfer', 'restore', 'purge'].includes(opCtx.operation)) {
        const delegated = await depthFor('write');
        stamps.__writeScope = delegated
          ? delegated.agentLeg
          : await resolveRecordDepth(this, 'write', opCtx.object, opCtx.context, permissionSets, { isPrivate: secMeta.isPrivate });
        if (delegated) stamps.__delegatorWriteScope = delegated.delegatorLeg;
      }
      // [Ruling of record 6355206139, letter B] The EXTERNAL rung's OWD seam.
      // plugin-sharing floors an external principal's org-wide default at
      // owner_only unless a held grant's RLS speaks for this object; whether
      // one does is a question about the grants, answered here where they are
      // resolved, and handed over beside the depth above
      // (`external-owd-grant-stamp.ts`, `@objectstack/core`
      // `external-owd-floor.ts`). An internal principal is never stamped.
      // On a delegated operation over an object without an owner the grants
      // asked are the person's: `externalGrantHolder`.
      if (isExternalAudienceContext(sc)) {
        const holder = externalGrantHolder(secMeta, { sets: permissionSets, context: sc }, delegatorSets && { sets: delegatorSets, context: delegatorContext });
        const collect = (rlsOperation: string) =>
          this.collectRLSPolicies(holder.sets, opCtx.object, rlsOperation, (holder.context.positions ?? []) as string[], holder.context);
        const allRecords = (opClass: 'read' | 'write', own: string, delegators: string) =>
          declaresAllRecords(secMeta, this.permissionEvaluator, opClass, opCtx.object, holder.sets,
            (delegatorSets ? [stamps[own], stamps[delegators]] : [stamps[own]]) as RecordDepth[]);
        if (['find', 'findOne', 'count', 'aggregate'].includes(opCtx.operation)) {
          Object.assign(stamps, externalGrantPatch(sc, opCtx.object, 'read', collect, undefined, allRecords('read', '__readScope', '__delegatorReadScope')));
        } else if (['update', 'delete', 'transfer', 'restore', 'purge'].includes(opCtx.operation)) {
          Object.assign(stamps, externalGrantPatch(sc, opCtx.object, 'write', collect, rlsOperationForVerb(opCtx.operation), allRecords('write', '__writeScope', '__delegatorWriteScope')));
        }
      }
    }

    // [#7451] The refusal an ordinary business user is most likely to
    // meet: they hold the object grant, and the ROW is what they may
    // not touch. A DIFFERENT situation from the CRUD-grant denial
    // above, so a different catalog key — `record_access_denied`. The
    // remedy differs too, which is the test: "ask an administrator"
    // is wrong here, because the record's owner can often share it.
    //
    // The sentence names nothing, and unlike #7414's gate this one
    // COULD have named honestly (the row is the one the caller just
    // addressed by id). It still does not: the only spellings
    // available here are the object's API name and an opaque row id,
    // and reaching a LABEL means the ladder whose last rung is the
    // API name — the exact leak #7414 refused. The user knows which
    // record they clicked.
    //
    // [#40773] Both branches of step 2.7 raise it, so a refusal one branch
    // maps to it is mapped to it by the other too.
    let transferRefusal: UserFacingDenialKey | null = null;
    const recordAccessDenied = (targetId: unknown): PermissionDeniedError => {
      const developerMessage =
        `[Security] Access denied: not permitted to ${opCtx.operation} this ` +
        `'${opCtx.object}' record (row-level security)` +
        (transferRefusal ? ' — its default visibility opens an update to the people of its company, and no change of owner, queue or company' : '');
      logGateRefusal(ctx.logger, opCtx, developerMessage, {
        operation: opCtx.operation,
        object: opCtx.object,
        recordId: targetId,
        positions,
        userId: opCtx.context?.userId ?? 'unknown',
      });
      return new PermissionDeniedError(
        userFacingDenialMessage(ctx, transferRefusal ?? 'record_access_denied', denialLocalesOf(opCtx.context)),
        {
          operation: opCtx.operation,
          object: opCtx.object,
          positions,
          permissionSets: explicitPermissionSets,
          recordId: targetId,
        },
        developerMessage,
      );
    };

    // 2.65. [ADR-0148 D2] The delete step 2 let through on `allowDeleteOwn`:
    // settled against the record's stored owner, read as the platform and where
    // the write runs. Somebody else's record is the row-level refusal, and one
    // the caller's own read does not return the read door's answer, as step 2.7
    // gives both to every other delete by id.
    if (ownDelete && objectGrantDenied) {
      const transaction = opCtx.context?.transaction;
      const answer = await ownDeleteAdmissionFor(
        ownDelete,
        async (id) => (await this.ql.findOne(opCtx.object, {
          where: { id },
          fields: ['id', OWNER_FIELD],
          context: { isSystem: true, ...(transaction !== undefined ? { transaction } : {}) },
        }))?.[OWNER_FIELD],
        objectGrantDenied,
      );
      if (answer.outcome === 'notOwner') {
        const addressedId = this.addressedByIdWriteId(opCtx, nestedInOperation, engineReferentialWrite);
        if (addressedId !== undefined) {
          const asked = await readUnlessRefused(() => this.getCallerPreImage(opCtx, addressedId));
          if (asked.refused && declaredHttpStatus(asked.error) === 403) throw asked.error;
          if (!asked.refused && asked.value == null) {
            throw await this.refusalOfUnreadableRow(opCtx, addressedId, recordAccessDenied(ownDelete.id));
          }
        }
        throw recordAccessDenied(ownDelete.id);
      }
      if (answer.admission) opCtx.ownDeleteAdmission = answer.admission;
    }

    // 2.7a. The engine's own referential write is asked nothing about the
    // caller's reach (see `engineReferentialWrite` above), but the organization
    // wall holds: the STORED row must be inside the caller's Layer 0, and a
    // delegator's. Read as the platform, because the person may not be able to
    // read the holder at all, and where the write runs: inside the transaction
    // it carries. The new image meets the wall at step 3.7 as on any update.
    // Asked of every principal: a guest carries no user id and has a wall too.
    const readHolderAsPlatform = async (walls: Record<string, unknown>[]): Promise<Record<string, unknown> | null> => {
      const transaction = opCtx.context?.transaction;
      const row = await this.ql.findOne(opCtx.object, {
        where: walls.length > 0 ? { $and: [{ id: opCtx.referentialClear.id }, ...walls] } : { id: opCtx.referentialClear.id },
        context: { isSystem: true, ...(transaction !== undefined ? { transaction } : {}) },
      });
      return row ?? null;
    };
    if (engineReferentialWrite && this.ql) {
      const layer0s = [
        (await this.computeTenantLayer0Only(async () => permissionSets, opCtx.object, opCtx.operation, opCtx.context)).layer0,
        delegatorSets
          ? (await this.computeTenantLayer0Only(async () => delegatorSets, opCtx.object, opCtx.operation, delegatorContext)).layer0
          : null,
      ].filter((wall): wall is Record<string, unknown> => wall !== null);
      if (layer0s.length > 0 && !(await readHolderAsPlatform(layer0s))) {
        throw recordAccessDenied(opCtx.referentialClear.id);
      }
    }

    // 2.7b. [ADR-0168 D3.1] A default visibility that lets own company change a
    // record opens no change of owner. The transfer grant says who may make one,
    // on a row they may change; that right is not the default's here, so the
    // whole write (2.7, step 3, the sharing middleware) is asked without it.
    // Another queue and another company ask for the same grant and are asked the
    // same way. Without the grant step 3.5 refuses, and an unchanged value sent
    // back with a form is no change. Reads are asked as before.
    // The mark is this write's: one a hook of a transfer made in its context,
    // through the hook's `api`, starts without it.
    if (ownCompanyDefaultWithheld(opCtx.context)) opCtx.context = { ...opCtx.context, [OWN_COMPANY_DEFAULT_WITHHELD_KEY]: undefined };
    if (
      (opCtx.operation === 'update' || opCtx.operation === 'transfer') && !engineReferentialWrite && opCtx.context?.userId &&
      defaultVisibilityOf(ql?.getSchema?.(opCtx.object)).companyWrites &&
      (opCtx.operation === 'transfer' || asksForTransfer({ data: besideReferentialWrite ?? opCtx.data, options: opCtx.options })) &&
      [permissionSets, delegatorSets].every((sets) =>
        !sets || this.permissionEvaluator.checkObjectPermission('transfer', opCtx.object, sets, { isPrivate: secMeta.isPrivate }))
    ) {
      const addressedId = this.extractSingleId(opCtx);
      const fieldPerms = this.computeQueryGuardFieldPerms(opCtx.object, secMeta, permissionSets, delegatorSets);
      transferRefusal = opCtx.operation === 'transfer'
        ? 'record_owner_change_denied'
        : changedByTransfer(
            besideReferentialWrite ?? opCtx.data, opCtx.options,
            addressedId != null && this.ql ? await this.getCallerPreImage(opCtx, addressedId) : null,
            (column) => fieldPerms[column]?.readable !== false,
          );
      if (transferRefusal) {
        opCtx.context = withOwnCompanyDefaultWithheldFromTransfer(opCtx.context);
        // [ADR-0090 D10] The person's half is asked as their own write is.
        if (delegatorSets) delegatorContext = withOwnCompanyDefaultWithheldFromTransfer(delegatorContext);
      }
    }

    // Whose platform ownership floor a predicate write's rows are decided on:
    // the caller's, and on an on-behalf-of write the delegator's. Taken here,
    // below the last step that replaces either context (2.7b).
    const floorHolder: FloorHolder = delegatorSets
      ? { permissionSets: delegatorSets, context: delegatorContext }
      : { permissionSets, context: opCtx.context };

    // 2.7. Row-level WRITE authorization (pre-image check).
    //
    // RLS is injected as a `where` filter on the read path (step 3, via
    // `opCtx.ast`), but a single-id update/delete goes straight to
    // `driver.update(object, id, …)` / `driver.delete(object, id)` — it builds
    // no `ast`, so the row-level predicate is NEVER applied to by-id writes.
    // The result (#1985): the CRUD check passes (member_default grants edit/
    // delete) and the owner/tenant RLS that was supposed to scope the write is
    // silently bypassed — any member could modify another user's record.
    //
    // Fix: before the mutation, compute the write-operation RLS filter and
    // verify the TARGET row satisfies it. We re-read the row through the
    // engine with `{ id } AND <writeFilter>`; a `find` does not re-enter this
    // block, so there is no recursion, and read-side RLS/tenant scoping
    // compose naturally. A `null` result means the row is either gone or
    // RLS-hidden → deny. When `computeRlsFilter` returns `null` the check
    // is skipped — but since #7665 that is a far smaller class than "no
    // WRITE policy applies": an empty write-class collection now derives
    // its scope from the caller's SELECT narrowing inside
    // `computeLayeredRlsFilter`, so the skip happens only when the caller's
    // READABLE set is unbounded too (an admin set with no RLS at all, or a
    // posture-permitting superuser bypass).
    //
    // [#5492] The filter is composed BY PROVENANCE. Two of the policies that
    // can land in it are the platform's OWN ownership floor
    // (`owner_only_writes` / `owner_only_deletes`, `created_by ==
    // current_user.id` — see `platform-ownership-policies.ts`), and that floor
    // is a SECOND implementation of ownership: the one blind to every widening
    // mechanism the platform also declares (write DEPTH, an `edit`-level
    // `sys_record_share`, the `modifyAllRecords` bypass). Running it as an
    // unconditional AND made all three inert — a manager holding Modify All
    // Data and a share target holding `access_level: 'edit'` both got 403 on
    // every row they did not personally create.
    //
    // So the floor now DEFERS to the authority that owns those wideners:
    // `ISharingService`'s tri-state write verdict (#6428).
    //
    //   allow   → the declared authority REPLACES the floor (it has a positive
    //             basis: ownership at DEPTH, an `edit` share, or the bypass).
    //   abstain → record sharing does not enforce on this row at all (public
    //             object, no owner field, platform internal; for delete an
    //             owned `public_read_write` object is not public, ruling of
    //             record 7288570890). The floor is the
    //             ONLY row-level write gate such objects have, so it STAYS —
    //             #5492's E2 experiment measured what collapsing this into
    //             "permitted" costs: a member's cross-creator UPDATE on an
    //             `owner_id`-less object turned 403 into 200.
    //   deny    → the floor stays. The refusal itself belongs to the sharing
    //             middleware that produced the verdict; re-raising it here
    //             would be the duplicate implementation this composition
    //             exists to remove, and could only ever narrow a surface the
    //             ruling says may not shrink.
    //
    // Layer 0 (the tenant wall) and every APP-AUTHORED policy are untouched by
    // the replacement — a declared security property stays declared (ADR-0049).
    // Note what this is NOT: `modifyAllRecords` still does not bypass
    // write-side RLS on an ordinary business posture (ADR-0066 ① is intact).
    // The platform's own floor defers to the platform's own ownership
    // authority; app-authored policies keep refusing exactly as before.
    //
    // [#35917] Replacing is not deleting. Where an authored write policy
    // stands beside the floor in Layer 1's OR, the floor stays a term of it,
    // so a row the floor alone admits (the caller's own closed row beside an
    // authored widener) is still admitted; the floor is dropped only where it
    // is the OR's last term (`computeLayeredRlsFilter`), which is the
    // predicate write's composition too (`predicateWriteFloorRelief`).
    //
    // The verb boundary is INHERITED, not restated (ADR-0111 D3): the same
    // `rlsOperation` mapping picks `checkEdit` for the update class and
    // `checkDelete` for the delete class, so an `edit` share widens update and
    // still leaves delete denied without this file knowing why.
    if (
      // update/delete, and the lifecycle verbs, so the CRUD bit alone is
      // never the only row-level defense. `transfer` clears the object gate
      // via its mapped bit (#1883/#3004); [#30237] the recycle bin's
      // permanent delete is a by-id `purge` and meets this check as a delete,
      // while `purge(entryId)` / `empty(object)` / `restore(entryId)` carry no
      // id and pass by (`extractSingleId` answers none).
      ['update', 'delete', 'transfer', 'restore', 'purge'].includes(opCtx.operation) &&
      !engineReferentialWrite &&
      permissionSets.length > 0 &&
      !!opCtx.context?.userId &&
      this.ql
    ) {
      const targetId = this.extractSingleId(opCtx);
      if (targetId != null) {
        // RLS policies declare select/insert/update/delete — map the
        // destructive lifecycle class onto its nearest write class so
        // authored policies apply (purge destroys like delete;
        // transfer/restore mutate like update). The mapping is declared once
        // ({@link rlsOperationForVerb}); `security/explain` composes a
        // lifecycle verb's row-level security through the same one.
        const rlsOperation = rlsOperationForVerb(opCtx.operation);
        // [#5492] The floor decision. Its clauses and their reasons (floor in
        // play, `allow` only, the on-behalf-of exclusion) live on
        // {@link resolvePreImageFloorDrop}, which `security/explain` asks too.
        const dropPlatformOwnershipFloor = await this.resolvePreImageFloorDrop(
          rlsOperation,
          opCtx.object,
          String(targetId),
          opCtx.context,
          permissionSets,
          !!delegatorSets,
          (verdict) => {
            if (rlsOperation === 'update') preImageSharingVerdict = { id: String(targetId), verdict };
          },
        );
        // [commit 6feac910b] The COVERAGE VOUCH for ADR-0055 details. This gate and the
        // master gate (step 2.8, immediately below) run on the same middleware
        // pass, and 2.8's condition is a strict SUPERSET of this one: the same
        // `permissionSets.length > 0 && userId && this.ql` triple, the same
        // single target id (`extractSingleId`; with none, 2.8 judges every
        // master the write reaches instead, and vouches for that write
        // itself: `predicateMasterGateRowIds`), and one
        // additional operation (`insert`, which has no pre-image and so no
        // floor to drop). Reaching this line therefore PROVES the master gate
        // will answer the same write — the maintainer's precondition, held
        // structurally rather than by comment, and pinned per-operation in
        // `controlled-by-parent-detail-write-authority.test.ts`.
        //
        // [ADR-0090 D10] An on-behalf-of write does not vouch for the CALLER's
        // half: the exclusion of {@link resolvePreImageFloorDrop}, so the
        // caller's own sets keep the floor they carry. An OAuth ceiling
        // carries none. The person's half is composed below, as their own
        // direct write is.
        const question: ByIdWriteQuestion = {
          object: opCtx.object,
          rlsOperation,
          recordId: targetId,
          isPrivate: secMeta.isPrivate,
          asksForTransfer: asksForTransfer(opCtx),
          read: askedByAWrite,
        };
        const own = await composeByIdWrite(this, question, permissionSets, opCtx.context, {
          dropPlatformOwnershipFloor,
          masterGateCoversThisWrite: !delegatorSets,
        });
        preImageFloorOpts = own.options;
        modifyAllRecordAccessAlone = own.recordAccessAlone;
        // [ADR-0090 D10] The target row must satisfy BOTH principals' write
        // RLS: a by-id write on behalf of a person may only touch rows that
        // person could also touch. [#46791, on ruling of record 5578140650]
        // Their half is what their OWN direct by-id write of this row is held
        // to, no more and no less: the same function, their sets, their
        // context and their own floor decision and coverage vouch
        // ({@link delegatorOwnWriteFloorOptions}). The vouch holds on this path
        // too: step 2.8 asks the master gate for the person below. It used to
        // be ANDed with a second composition that kept their ownership floor
        // whatever the declared write authority answered, which refused an
        // assistant every record its person may change through a record scope,
        // an `edit` share or Modify All and did not create.
        const person = delegatorSets
          ? await composeByIdWrite(
              this,
              question,
              delegatorSets,
              delegatorContext,
              await this.delegatorOwnWriteFloorOptions(
                rlsOperation, opCtx.object, String(targetId), delegatorContext, delegatorSets, true,
              ),
            )
          : null;
        if (person) {
          delegatorPreImageFloorOpts = person.options;
          delegatorRecordAccessAlone = person.recordAccessAlone;
        }
        const writeParts = [own.filter, person?.filter].filter(Boolean) as Record<string, unknown>[];
        // [#21771] Ruling A on the write doors: a row the caller cannot READ
        // is a row that does not exist. For the by-id write the caller
        // addressed (see {@link addressedByIdWriteId}), "can you read it?" is
        // asked before "may you write it?", and a row the read door would not
        // return answers exactly what a nonexistent id answers — the read
        // door's own producer, `recordNotFoundError`. Asked for EVERY
        // principal class: before this the question was only implicit, inside
        // the write-class re-read below, so a principal no write-class row
        // filter binds was never asked it and got the gates' 403 for a hidden
        // row and a 404 for a missing one. A caller who can read the row but
        // may not write it keeps the 403 below; nothing is disclosed to them.
        const addressedId = this.addressedByIdWriteId(opCtx, nestedInOperation, engineReferentialWrite);
        if (writeParts.length > 0) {
          // The write predicates are the PLATFORM's, composed here — never the
          // caller's own predicate. They ride into the caller-context re-read
          // under one fresh `$and` marked `'policy'` (the filter-subtree
          // provenance mark step 3 stamps on every scope it injects), so the
          // re-read's caller-predicate guard (step 2.9) judges the caller's
          // part, `{ id }`, and not a wall or row-level predicate on a field
          // the caller cannot read. The mark goes on a node built here, so a
          // frozen or shared filter object cannot leave it unmarked.
          const platformWritePredicate = markFilterSubtreeProvenance({ $and: writeParts }, 'policy');
          // Three outcomes of the re-read, classified by `readUnlessRefused`
          // (#7505): a row or no row; a declared 4xx refusal (the read door
          // refuses this caller), which is no row to write; anything else is
          // a store fault and propagates as raised — an outage is neither a
          // hidden row nor a refusal, and answering it as either would
          // relabel it. [ruling 6429330267] Asked on the write's behalf, as
          // the read question below is (`getCallerPreImage`).
          const reRead = await readUnlessRefused(() => askedByAWrite(() =>
            this.ql.findOne(opCtx.object, {
              where: { $and: [{ id: targetId }, platformWritePredicate] },
              context: opCtx.context,
            }),
          ));
          const visible: unknown = reRead.refused ? null : reRead.value;
          // [#39225] A refused re-read asks the read door too. Whether a row
          // reaches this branch or the one below follows the row's own
          // sharing verdict (an `allow` drops the platform floor and can
          // leave no write-class filter at all), so the caller's own row and
          // another user's row of one object can take different branches. A
          // caller the read door refuses the object (403: the read grant
          // withheld, a capability the object requires for a read and not for
          // a write) must get that one refusal from either (#21829 ruling B),
          // for every id alike, as the branch below and the predicate leg
          // answer it; the record-level 403 here would tell the caller's own
          // row apart from another's and from a missing id. Any other refusal
          // of the re-read (a policy predicate the driver will not compile, a
          // refusal of the re-read alone) keeps the record-level 403 below,
          // one answer for every id, as before.
          // [#47118] But for an id that no record of the object can have: it is
          // answered the read door's 400.
          if (!visible && addressedId !== undefined) {
            if (reRead.refused) {
              const asked = await readUnlessRefused(() => this.getCallerPreImage(opCtx, addressedId));
              if (asked.refused) {
                if (declaredHttpStatus(asked.error) === 403) throw asked.error;
                if (await isMalformedId.call(this, opCtx, addressedId, asked.error)) throw asked.error;
              }
            } else if (await this.callerCannotReadAddressedRow(opCtx, addressedId)) {
              throw await this.refusalOfUnreadableRow(opCtx, addressedId, recordAccessDenied(targetId));
            }
          }
          if (!visible) throw recordAccessDenied(targetId);
        } else if (addressedId !== undefined) {
          // [#21771] The principal no write-class row filter binds: the read
          // question is the only row-level question asked here, so a row the
          // read door hides (a data middleware's parent-derived visibility
          // included) answers not-found before any later gate can tell it
          // apart from a missing one. A caller the read door REFUSES (the read
          // grant withheld, a capability the object requires for a read and
          // not for a write: a 403) is answered that refusal, for every id
          // alike: a caller who cannot read the object writes none of its
          // records by id. The branch above asks the same question and throws
          // the same refusal ([#39225]).
          //
          // [#40773] Any other refusal of the read (a select policy the driver
          // will not compile, `INVALID_FILTER` / 400), but for a malformed id's
          // ([#47118], answered the read's 400, as above), is answered the
          // record-level 403, as the branch above answers it. Which branch a
          // row takes follows its sharing verdict, so rethrowing the read's 400
          // here told the caller's own row apart from another user's row and
          // from a missing id, all three of which the branch above answers 403.
          const asked = await readUnlessRefused(() => this.getCallerPreImage(opCtx, addressedId));
          if (asked.refused) {
            if (declaredHttpStatus(asked.error) === 403) throw asked.error;
            if (await isMalformedId.call(this, opCtx, addressedId, asked.error)) throw asked.error;
            throw recordAccessDenied(targetId);
          }
          if (asked.value == null) {
            throw await this.refusalOfUnreadableRow(opCtx, addressedId, recordAccessDenied(targetId));
          }
        }
      }
    }

    // 2.8. ADR-0055 — controlled-by-parent WRITE: a detail write (insert/update/
    // delete) requires edit access to its master. The detail itself carries no
    // authored RLS (nothing to derive from either, #7665), so the #1994
    // pre-image check above is a no-op for it; this closes the by-id write
    // path by checking the master instead — and the master's own write
    // filter, since #7665, derives from its SELECT narrowing when no
    // write-class policy applies, so a select-only master gates its details
    // by visibility too. [#25012] The same gate answers a write that
    // addresses no single row: the masters of the rows it selects are each
    // judged, and one the caller may not edit refuses the whole write.
    if (
      ['insert', 'update', 'delete', 'transfer', 'restore', 'purge'].includes(opCtx.operation) &&
      !engineReferentialWrite &&
      permissionSets.length > 0 &&
      !!opCtx.context?.userId &&
      this.ql
    ) {
      // [ADR-0055 §3] A refusal of the gate's keeps its `code`, status and
      // `message`, and gains the end user's half ({@link masterGateDenialMessage}):
      // the console shows a 403's `userMessage` in place of its generic line.
      try {
        await this.assertControlledByParentWrite(
          permissionSets,
          opCtx.object,
          opCtx.operation,
          opCtx,
          opCtx.context,
        );
        // [ADR-0055 §3 as amended 2026-11-22 · ruling record 7073030861] The
        // gate has just judged this write for the caller and refused nothing.
        // On an addressed predicate write, the rows it judged are the vouch
        // that it covers this write, as step 2.7's position above this block
        // is for a by-id write. Read here, before the delegator's pass, so the
        // record is this pass's own.
        const addressed = this.addressedPredicateWrite(opCtx, nestedInOperation, engineReferentialWrite);
        const judged = addressed ? predicateWriteRowIdsJudgedByMasterGate(opCtx) : null;
        // [ADR-0090 D10] The delegator must ALSO have edit access to the master
        // — a detail write on behalf of a user requires that user's master-edit.
        // Its pass selects the rows under the same delegated context, and
        // vouches for the rows both passes judged.
        if (delegatorSets) {
          await this.assertControlledByParentWrite(
            delegatorSets,
            opCtx.object,
            opCtx.operation,
            opCtx,
            delegatorContext,
          );
          const forDelegator = new Set(judged ? predicateWriteRowIdsJudgedByMasterGate(opCtx) : []);
          predicateMasterGateRowIds = judged && judged.filter((id) => forDelegator.has(id));
        } else {
          predicateMasterGateRowIds = judged;
        }
      } catch (e) {
        const copy = masterGateRefusalUserCopyOf(e);
        if (copy) {
          withUserMessage(e as PermissionDeniedError, masterGateDenialMessage(ctx, ql, copy, denialLocalesOf(opCtx.context)));
        }
        throw e;
      }
    }

    // 2.5. Field-Level Security write enforcement.
    //
    // The client-side masker (ObjectForm / inline grid) already hides
    // non-editable fields from the UI, but that is a UX layer only —
    // a hand-crafted POST / direct ObjectQL call can still target a
    // forbidden field. We fail-closed here with an explicit 403 and
    // the offending field names, so:
    //
    //   - honest clients get an actionable error (vs. silent drop,
    //     which manifests as a confusing partial-save), and
    //   - probing clients see that the boundary is enforced (vs.
    //     getting a 200 with the field silently ignored, which
    //     reveals nothing).
    //
    // Runs BEFORE the tenant/owner auto-injection (step 3.5) so the
    // system-set fields are not subject to the user's edit
    // permissions — they are populated from the execution context,
    // not from the caller's payload.
    //
    // [#21063] Not gated on a resolved set, as 2.5a and 2.5b are not: a
    // caller who resolves none holds no capability, so the posture's
    // per-field capability contract (resolveCallerPosture) refuses every
    // capability-gated field it names — "deny on write" — and its evaluator
    // map is empty, so nothing else is refused. The verdict is
    // computeForbiddenFieldWrites, which `canWriteObject` asks too; it also
    // refuses a computed field the payload names that this caller is not
    // served whole (field-level security covers what a value is computed
    // from), by the predicate the write projections ask.
    //
    // [#25866 / ruling of record 6408558941] An entry that carries a `when`
    // is judged on a ROW: the incoming row of an insert, or the stored row of
    // a by-id update read BEFORE the write as the caller reads it — the same
    // memoised pre-image 2.7 and 2.8 read (`getCallerPreImage`), fetched only
    // when some set carries a `when` for the object (the thunk). A predicate
    // update has no single row (`extractSingleId` → null) and a row the
    // caller cannot read comes back `null`: both apply the entry as its lock.
    if (
      (opCtx.operation === 'insert' || opCtx.operation === 'update') &&
      !engineReferentialWrite &&
      opCtx.data
    ) {
      const forbidden = await this.computeForbiddenFieldWrites(
        opCtx.object, besideReferentialWrite ?? opCtx.data, secMeta, permissionSets, delegatorSets,
        {
          operation: opCtx.operation,
          context: opCtx.context,
          preImage: opCtx.operation === 'update'
            ? () => this.getCallerPreImage(opCtx, this.extractSingleId(opCtx))
            : undefined,
        },
      );
      if (forbidden.length > 0) {
        throw fieldWriteRefusal(
          ctx, ql, opCtx, forbidden,
          this.computeQueryGuardFieldPerms(opCtx.object, secMeta, permissionSets, delegatorSets, await hopWithheld()),
        );
      }
    }

    // [#44246] A field an update's `increment` changes is read by it too: the
    // answer carries the new number, and a refusal tells about the old one. So
    // the caller must be able to read it, with or without a bound, by the map
    // step 2.9 judges `expect` and `where` by.
    //
    // ⛔ HERE, not in step 2.9: the payload carries the number the engine worked
    // out from the stored one, so every step that judges the payload's VALUES
    // comes after this one.
    const callerIncrement = opCtx.operation === 'update'
      ? (opCtx.options as { increment?: unknown } | undefined)?.increment
      : undefined;
    if (callerIncrement !== null && typeof callerIncrement === 'object') {
      const readable = this.computeQueryGuardFieldPerms(opCtx.object, secMeta, permissionSets, delegatorSets, await hopWithheld());
      const unreadable = Object.keys(callerIncrement).filter((f) => readable[f]?.readable === false);
      if (unreadable.length > 0) {
        throw withUserMessage(
          new PermissionDeniedError(
            `[Security] Field read denied: 'increment' on '${opCtx.object}' names field(s) the caller cannot read: ` +
              `[${unreadable.join(', ')}]. The new number is in the answer, so changing a field by an amount ` +
              'needs read access to it as well as edit access.',
            { operation: opCtx.operation, object: opCtx.object, positions, permissionSets: explicitPermissionSets, forbiddenFields: unreadable },
          ),
          userFacingDenialMessage(ctx, 'increment_field_not_readable', denialLocalesOf(opCtx.context)),
        );
      }
    }

    // 2.5a. [#8993] Masked-echo write refusal.
    //
    // A caller who reads a `maskingRule` field gets `138****5678`; a client
    // that round-trips the whole record (the default shape of an AI-authored
    // form save) would then WRITE that placeholder back, silently replacing
    // the stored value with its mask. Detect the echo — a payload value that
    // is a fixed point of its own field's rule and carries the mask
    // character — and refuse loudly with 400 VALIDATION_ERROR (same stance
    // as 2.5: silent drops hide the boundary from honest clients). Callers
    // who hold the field's unmask capabilities are exempt by construction
    // (computePartialMaskRules returns nothing for them), so a privileged
    // import of literally-starred data stays possible. [#20995] Not gated on
    // a resolved set: a caller who resolves none is served the mask too, so
    // its echo is refused like anyone's.
    if (
      (opCtx.operation === 'insert' || opCtx.operation === 'update') &&
      opCtx.data
    ) {
      const echoRules = this.computePartialMaskRules(secMeta, permissionSets, delegatorSets);
      if (Object.keys(echoRules).length > 0) {
        const echoed = this.fieldMasker.detectMaskedEchoWrites(opCtx.data, echoRules);
        if (echoed.length > 0) {
          throw new MaskedValueWriteError(opCtx.object, opCtx.operation, echoed);
        }
      }
    }

    // 2.5b. Field-Level Security READ enforcement for aggregate inputs.
    //
    // The read path relies on RESULT masking (step 4) to hide FLS-protected
    // fields, but step 4 only covers find/findOne/insert/update — and an
    // aggregate's output rows carry only aliases, so masking could never
    // recover which source field fed `sum(salary) AS total`. Without an
    // input-side gate a caller may read a protected field's statistics
    // (sum/avg/min/max reveal the value outright on a single-row group).
    // Enforce on the INPUT: any groupBy / aggregation reference to an
    // FLS-unreadable field is rejected fail-closed with the offending names
    // (mirrors the write gate in 2.5). `where`-filter probing is a
    // platform-wide class shared with find() and is not widened here.
    // [#20995] Not gated on a resolved set, as step 2.9 never was: for a
    // caller who resolves none the map is its masked fields and [#21063]
    // its capability-gated fields alone.
    if (opCtx.operation === 'aggregate') {
      // The field map (ADR-0066 D3 `requiredPermissions` AND-gate, ADR-0090
      // D10 delegator intersection — a field the agent may read but the
      // delegator may not stays forbidden) with every masked-for-this-caller
      // field folded in as forbidden: [#8993] a partial-masked field's
      // statistics leak the very span the mask hides (min/max reveal full
      // values outright on a single-row group). One derivation, shared with
      // step 2.9 and the published `getQueryableFields` — see
      // computeQueryGuardFieldPerms.
      const queryGuard = this.computeQueryGuardFieldPerms(opCtx.object, secMeta, permissionSets, delegatorSets, await hopWithheld());
      if (Object.keys(queryGuard).length > 0) {
        const ast: any = opCtx.ast ?? {};
        const referenced = new Set<string>();
        for (const g of Array.isArray(ast.groupBy) ? ast.groupBy : []) {
          const f = typeof g === 'string' ? g : g?.field;
          if (typeof f === 'string' && f) referenced.add(f);
        }
        for (const a of Array.isArray(ast.aggregations) ? ast.aggregations : []) {
          if (typeof a?.field === 'string' && a.field) referenced.add(a.field);
          // Each aggregation's own `filter` names fields of the object, so gate
          // its keys (head segment, and every `{ $field }` comparand) the way
          // the group key and operand above are gated, with the same collector
          // the FLS predicate guard uses.
          collectConditionFields(a?.filter, referenced);
        }
        // An `orderBy` names fields too, so gate its sort keys the same way.
        for (const s of Array.isArray(ast.orderBy) ? ast.orderBy : []) {
          const f = typeof s === 'string' ? s : s?.field;
          if (typeof f === 'string' && f) referenced.add(f.split('.')[0]);
        }
        const forbidden = [...referenced].filter((f) => queryGuard[f]?.readable === false);
        if (forbidden.length > 0) {
          // [#42105] The user's half, naming no field, as the filter-oracle
          // guard's (#34699): without it a client had only the developer
          // sentence, which names the fields' API names.
          throw withUserMessage(
            new PermissionDeniedError(
              `[Security] Field read denied: not permitted to aggregate ` +
                `[${forbidden.join(', ')}] on '${opCtx.object}'`,
              {
                operation: opCtx.operation,
                object: opCtx.object,
                positions,
                permissionSets: explicitPermissionSets,
                forbiddenFields: forbidden,
              },
            ),
            userFacingDenialMessage(ctx, 'aggregate_field_not_readable', denialLocalesOf(opCtx.context)),
          );
        }
      }
    }

    // 3.5. [#3004] `owner_id` — the row-ownership ANCHOR — is SYSTEM-MANAGED
    // for non-privileged writers. It is deliberately not `readonly` in the
    // schema (ownership is transferable, see registry.ts applySystemFields),
    // so the #2948 static-readonly strip never covers it; FLS doesn't gate it
    // by default; and OWD/RLS owner gates key OFF it — whoever controls the
    // value controls who may update/delete the row. So the middleware owns
    // the anchor:
    //
    //   • INSERT: an empty `owner_id` is auto-stamped to the acting user
    //     (without this the row has `owner_id = NULL` and the default
    //     `owner_only_writes` RLS policy hides it from its own creator).
    //     Batch rows included. A SUPPLIED owner that is NOT the acting user
    //     is an ownership FORGE — denied unless the caller holds the
    //     transfer grant (`allowTransfer`, or `modifyAllRecords` which
    //     implies it).
    //   • UPDATE: a supplied `owner_id` is an ownership TRANSFER (or a
    //     disown, when null) — denied without the transfer grant. The
    //     single-id no-op echo (a form save sending the unchanged owner
    //     back) is tolerated by comparing against the pre-image; a bulk
    //     change-set carrying `owner_id` has no pre-image to compare and
    //     fails CLOSED.
    //   • QUEUE — [ADR-0142 D3/D4] the ownership-queue column is the second
    //     anchor, owned the same way. An insert naming a queue is admitted for
    //     a member of it or under the grant (and must resolve: QUEUE_NOT_FOUND
    //     otherwise); an update that changes it is a MOVE, grant only. Two
    //     owner changes are admitted without the grant: the CLAIM (an unowned
    //     record, to the caller, by id, where the sharing verdict is `allow`;
    //     made conditional on the owner still being empty) and the RELEASE
    //     (the owner, back to the record's home queue). The full table is
    //     `ownership-queue-gate.ts`.
    //   • GUEST — [ADR-0138 D1] the guest is a principal, never an owner. For
    //     the anonymous principal ({@link isGuestEnvelope}) the step stamps
    //     nothing: there is no user id to stamp, and nothing stands in for
    //     one — never the guest, never the system principal — so an absent or
    //     empty owner is left unset. A guest-SUPPLIED owner, on insert or on
    //     update, is a forgery and is refused WHATEVER the guest is granted:
    //     the transfer grant is never consulted for it (the anchor tier keeps
    //     the transfer bit off a guest binding, and this branch does not lean
    //     on that). Who owns a guest-written row is the scenario's own
    //     metadata, and its writers never meet this step as the guest's
    //     value: a `beforeInsert` hook runs inside the engine's operation,
    //     after this middleware, and a record-change flow writes as itself.
    //     So "supplied" is told apart from "set by the scenario" by where the
    //     value came from — the payload the guest's write arrived with — and
    //     never by what the value is.
    //
    //   • COMPANY — [#44086, ADR-0117] an update that asks to move the record to
    //     another company (`MOVE_OWNING_COMPANY`) needs the same transfer
    //     grant, and a guest is refused it. [#46272] Both companies have to be
    //     ones the caller reaches, and so has one an insert names
    //     (`company-naming-gate.ts`). The record scope `company`, a default
    //     visibility that says "own company", a sharing rule within the record's
    //     company, and a condition that names the column decide who reaches the
    //     record; a default opens no move to a colleague (step 2.7b). An update that names the column and
    //     does not ask loses it in the engine's read-only strip.
    //
    // System/boot writes carry `isSystem` and short-circuited the whole
    // middleware above — imports, OAuth provisioning, cron snapshots and
    // seed claims that legitimately write foreign/NULL owners are unaffected.
    // Under delegation (ADR-0090 D10) BOTH principals must hold the grant.
    //
    // `organization_id` auto-injection has moved to
    // `@objectstack/organizations`; its forge guard is step 3.7 below.
    //
    // [#3023] The lookup of the engine's own referential write is not judged
    // here. When a referenced record is deleted, `cascadeDeleteRelations` nulls
    // the FK on every dependent (owner_id included), and a restore puts it
    // back. That is a consequence of an already-authorized delete, NOT a user
    // disown or transfer, so the transfer guard must not fire and abort it. It
    // judges what stands beside that lookup, and every other write, inserts
    // included, whole.
    if (
      (opCtx.operation === 'insert' || opCtx.operation === 'update') &&
      opCtx.data &&
      typeof opCtx.data === 'object'
    ) {
      const isInsert = opCtx.operation === 'insert';
      const judged = besideReferentialWrite ?? opCtx.data;
      const rows = (Array.isArray(judged) ? judged : [judged]) as Record<string, unknown>[];
      // `writesOwner` is an own-property test only — never read `owner_id`
      // through the prototype chain (a polluted `Object.prototype.owner_id`
      // must not make ordinary field-only updates look like ownership
      // writes). It and the insert stamp below are `owner-anchor-stamp.ts`,
      // shared with the action-body stamp ahead of the `isSystem` bypass.
      // Cheap pre-check: does any row actually WRITE an anchor (`owner_id`, or
      // [ADR-0142 D3] `queue`)? On update this skips the whole guard (and the
      // field-set resolution) for the common path whose change-set mentions
      // neither. Insert always runs — it must stamp an absent owner.
      const movesCompany = !isInsert && movesOwningCompany(opCtx.options, rows);
      const refusalDetails = { operation: opCtx.operation, object: opCtx.object, positions, permissionSets: explicitPermissionSets };
      const guest = isGuestEnvelope(opCtx.context);
      // Lazily evaluated + memoized (incl. a `false` result): the common
      // path pays nothing, and ADR-0090 D10 — under delegation BOTH
      // principals must independently hold the transfer grant.
      let transferGrant: boolean | null = null;
      const hasTransferGrant = (): boolean => {
        if (transferGrant === null) {
          // [#40216] A Modify All holder's by-id write of a row record
          // access alone admitted ({@link modifyAllRecordAccessAlone}: an
          // `edit` share, the queue, and nothing else) is the
          // write a member with that share makes: the transfer the bit
          // implies does not reach it, an explicit `allowTransfer` does.
          const grants = (sets: PermissionSet[], recordAccessAlone: boolean): boolean => (recordAccessAlone
            ? this.permissionEvaluator.hasExplicitTransferGrant(opCtx.object, sets, { isPrivate: secMeta.isPrivate })
            : this.permissionEvaluator.checkObjectPermission('transfer', opCtx.object, sets, { isPrivate: secMeta.isPrivate }));
          transferGrant = grants(permissionSets, modifyAllRecordAccessAlone) &&
            (!delegatorSets || grants(delegatorSets, delegatorRecordAccessAlone));
        }
        return transferGrant;
      };
      // [#44086] Asked before the field set is resolved, and whatever that answers:
      // the engine keeps the column on the strength of this check alone.
      if (movesCompany && (guest || !hasTransferGrant())) {
        const refusal = new PermissionDeniedError(
          `[Security] Access denied: 'owning_company_id' on '${opCtx.object}' ` + (guest
            ? 'cannot be changed by an anonymous caller, whatever it is granted'
            : 'is system-managed — moving a record to another company requires the transfer grant (allowTransfer or modifyAllRecords)'),
          refusalDetails,
        );
        throw guest ? refusal
          : withUserMessage(refusal, userFacingDenialMessage(ctx, 'record_company_change_denied', denialLocalesOf(opCtx.context)));
      }
      // [#46272, ADR-0117 D2, D4] …and the companies themselves: see `company-naming-gate.ts`.
      const naming = {
        object: opCtx.object, operation: opCtx.operation, context: opCtx.context,
        permissionSets, delegatorSets, delegatorContext, isPrivate: secMeta.isPrivate,
      };
      if (isInsert) await assertCreatedInReachedCompanies(this, ctx, naming, rows);
      if (movesCompany) {
        const id = this.extractSingleId(opCtx);
        await assertMovedBetweenReachedCompanies(this, ctx, naming, rows[0]!, id, () => this.getCallerPreImage(opCtx, id));
      }
      if (isInsert || rows.some(writesOwner) || rows.some(writesQueue)) {
        const fields = await this.getObjectFieldNames(metadata, opCtx.object, ql);
        if (fields?.has('owner_id')) {
          const userId = opCtx.context?.userId;
          // [ADR-0142 D3] The ownership-queue column rides with `owner_id` — it
          // is injected on exactly the objects the owner is — and this step
          // owns it the way it owns the owner. The admissions are tabled in
          // `ownership-queue-gate.ts`.
          const hasQueue = fields.has(QUEUE_FIELD);
          const queues = hasQueue ? this.ownershipQueues() : null;
          // The user's half of each refusal below is `userMessage`, one catalog
          // key per situation the user is in ({@link withUserMessage}): another
          // owner given (a transfer, or a claim not admitted), an owner removed
          // (a disown, or a release with no queue to go back to), a record
          // created for someone else, a record created in a queue the caller
          // does not belong to, an existing record's queue changed.
          const denyOwnerWrite = (action: string, userKey: UserFacingDenialKey): never => {
            throw withUserMessage(
              new PermissionDeniedError(
                `[Security] Access denied: 'owner_id' on '${opCtx.object}' is system-managed — ` +
                  `${action} requires the transfer grant (allowTransfer or modifyAllRecords)`,
                refusalDetails,
              ),
              userFacingDenialMessage(ctx, userKey, denialLocalesOf(opCtx.context)),
            );
          };
          // [ADR-0142 D4] A claim or a release the step did not admit names the
          // condition that failed, and still names the grant for everything else.
          const denyOwnershipChange = (condition: string, userKey: UserFacingDenialKey): never => {
            throw withUserMessage(
              new PermissionDeniedError(
                `[Security] Access denied: 'owner_id' on '${opCtx.object}' is system-managed — ${condition}; any ` +
                  'other change of ownership requires the transfer grant (allowTransfer or modifyAllRecords)',
                refusalDetails,
              ),
              userFacingDenialMessage(ctx, userKey, denialLocalesOf(opCtx.context)),
            );
          };
          const denyQueueWrite = (condition: string, userKey: UserFacingDenialKey): never => {
            throw withUserMessage(
              new PermissionDeniedError(
                `[Security] Access denied: 'queue' on '${opCtx.object}' is system-managed — ${condition} ` +
                  '(allowTransfer or modifyAllRecords)',
                refusalDetails,
              ),
              userFacingDenialMessage(ctx, userKey, denialLocalesOf(opCtx.context)),
            );
          };
          // [ADR-0138 D1] The guest branch (see the step's header). Its refusal
          // names no grant to acquire, because none admits a guest's owner.
          const denyGuestOwnerWrite = (): never => {
            throw new PermissionDeniedError(
              `[Security] Access denied: 'owner_id' on '${opCtx.object}' cannot be set by an anonymous caller — ` +
                `a guest never owns a record and never assigns one, whatever it is granted. Leave 'owner_id' out ` +
                `of the request: the owner of a row a guest writes is set by the object's own hooks or ` +
                `record-change flows, and stays unset when none sets it (ADR-0138 D1)`,
              refusalDetails,
            );
          };
          // [ADR-0142 D3] The queue is an ownership anchor too: a guest never
          // routes a row, and no grant changes that.
          const denyGuestQueueWrite = (): never => {
            throw new PermissionDeniedError(
              `[Security] Access denied: 'queue' on '${opCtx.object}' cannot be set by an anonymous caller — a ` +
                `guest never puts a record in a queue, whatever it is granted. Leave 'queue' out of the request: ` +
                `the object's assignment rules or its own hooks route a row a guest writes`,
              refusalDetails,
            );
          };
          // A supplied queue is any own `queue` that is not empty: a value that
          // is not a non-empty string names no queue and is refused as one.
          const suppliesQueue = (r: Record<string, unknown>): boolean =>
            hasQueue && writesQueue(r) && r.queue != null && r.queue !== '';

          if (isInsert) {
            const stampOwner = ownerIsStampable(ql?.getSchema?.(opCtx.object));
            for (const row of rows) {
              if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
              // [ADR-0142 D3] A supplied queue is resolved in the row's
              // organization, then admitted under the grant or for a member of
              // it. The stamp below is unchanged, so a member's insert naming a
              // queue is an OWNED record with a home queue; parking a new row in
              // one write (`owner_id` supplied empty beside the queue) is the
              // grant holder's alone. A supplied owner beside the queue meets
              // the forge rule below as before: the caller's own id is what the
              // stamp would write, any other id needs the grant.
              let park = false;
              if (hasQueue && writesQueue(row) && guest) {
                if (suppliesQueue(row)) denyGuestQueueWrite();
                if (row.queue === '') row.queue = null;
              } else if (suppliesQueue(row)) {
                const organizationId = queueOrganizationOf(row, opCtx.context);
                const name = await assertQueueResolves(queues, opCtx.object, row.queue, organizationId);
                if (hasTransferGrant()) {
                  park = writesOwner(row) && (row.owner_id == null || row.owner_id === '');
                } else if (!(userId != null && queues && (await queues.isMember(String(userId), name, organizationId)))) {
                  denyQueueWrite(INSERT_QUEUE_REFUSAL, 'record_queue_assign_denied');
                }
              }
              if (hasEmptyOwner(row)) {
                // Auto-stamp the acting user, batch rows included; the park
                // leaves it unset, and [ADR-0138 D1 item 5] a guest is
                // stamped with nothing. A federated object with no owner
                // column of its own takes no stamp ({@link ownerIsStampable}).
                if (stampOwner) stampEmptyOwner(row, { userId, guest, park });
              } else if (guest) {
                denyGuestOwnerWrite();
              } else if (
                !(isScalarId(row.owner_id) && userId != null && String(row.owner_id) === String(userId)) &&
                !hasTransferGrant()
              ) {
                // A supplied owner that is not the acting user (or not a valid
                // scalar id) is a forge — denied without the transfer grant.
                denyOwnerWrite('creating a record owned by another user', 'record_owner_assign_denied');
              }
            }
          } else {
            // UPDATE — a supplied owner_id is a transfer/disown, and a supplied
            // queue that differs from the stored one is a MOVE (ADR-0142 D3).
            // Tolerated without the grant: the single-id no-op echo (a form
            // save resending the UNCHANGED anchor), and [ADR-0142 D4] the
            // claim and the release. An array / bulk change-set has no single
            // pre-image to compare and fails CLOSED.
            const single = !Array.isArray(opCtx.data);
            const targetId = single ? this.extractSingleId(opCtx) : null;
            // [ADR-0142 D4] A claim is a BY-ID write, by the engine's own
            // dispatch: only that branch honours the one-owner precondition.
            const claimable = targetId != null &&
              resolveEngineUpdateDispatch(opCtx.data as EngineUpdateDispatchData, opCtx.options).kind === 'by-id';
            // Read the pre-image under the CALLER's context (NOT isSystem): a
            // form echo, a claim and a release only make sense for a row the
            // caller can already see. This threads the caller's open
            // transaction (an in-tx echo isn't spuriously denied) AND closes
            // the owner-enumeration oracle a system read would open (a caller
            // who can't read the row gets null → deny, indistinguishable from
            // a non-owner).
            //
            // [#7505] A throw here is NOT evidence about ownership, so it
            // propagates (the write is still refused — this throws before
            // `next()`): the caller learns the store is down instead of that
            // it tried to steal a record. The oracle is untouched: an absent
            // row, and a row the caller cannot read, both come back `null` and
            // still deny below.
            const preImage = async (): Promise<Record<string, unknown> | null> =>
              targetId != null && this.ql ? this.getCallerPreImage(opCtx, targetId) : null;
            // [ADR-0142 D4] The claim's sharing verdict: the one step 2.7 asked
            // for this row where it asked one, else asked here. Under
            // delegation both principals must be positively admitted.
            // [ADR-0168 D3.1] A default visibility that lets own company change
            // a record opens no change of owner, so the claim is asked without it.
            const claimAdmitted = async (): Promise<boolean> => {
              const recordId = String(targetId);
              const byDefault = defaultVisibilityOf(ql?.getSchema?.(opCtx.object)).companyWrites;
              const asked = <T extends object>(context: T): T => (byDefault ? withOwnCompanyDefaultWithheld(context) : context);
              const own = !byDefault && preImageSharingVerdict && preImageSharingVerdict.id === recordId
                ? preImageSharingVerdict.verdict
                : await this.resolveSharingWriteVerdict('update', opCtx.object, recordId, asked(opCtx.context!), permissionSets);
              if (own !== 'allow') return false;
              if (!delegatorSets) return true;
              return (
                await this.resolveSharingWriteVerdict('update', opCtx.object, recordId, asked(delegatorContext), delegatorSets)
              ) === 'allow';
            };
            for (const row of rows) {
              const ownerWritten = writesOwner(row);
              const queueWritten = hasQueue && writesQueue(row);
              if (!ownerWritten && !queueWritten) continue;
              // [ADR-0138 D1] A guest assigns no ownership — not a transfer,
              // not a disown, not an echo, not a queue — and no grant changes that.
              if (guest) {
                if (ownerWritten) denyGuestOwnerWrite();
                denyGuestQueueWrite();
              }
              if (hasTransferGrant()) {
                // An authorized transfer or move. [ADR-0142 D3] A move still
                // names a queue that resolves in the row's organization; an
                // echo of the stored value is not a move.
                if (queueWritten && suppliesQueue(row)) {
                  const pre = await preImage();
                  if (!(pre && queueName(pre.queue) === row.queue)) {
                    await assertQueueResolves(queues, opCtx.object, row.queue, queueOrganizationOf(pre, opCtx.context));
                  }
                }
                continue;
              }
              const pre = await preImage();
              // [ADR-0142 D3] A changed queue is a move, whatever else the
              // change-set does: denied without the grant.
              if (queueWritten) {
                const echo = !!pre && (row.queue == null || typeof row.queue === 'string') &&
                  queueName(row.queue) === queueName(pre.queue);
                if (!echo) denyQueueWrite(MOVE_REFUSAL, 'record_queue_change_denied');
              }
              if (!ownerWritten) continue;
              const storedOwner = pre?.owner_id;
              // The echo: the unchanged owner resent.
              if (pre && isScalarId(row.owner_id) && storedOwner != null && String(storedOwner) === String(row.owner_id)) continue;
              const self = userId != null ? String(userId) : null;
              // [ADR-0142 D4] CLAIM — an unowned record, to the caller's own id,
              // by id, on a row the sharing model positively admits the caller
              // to (a queue member through the queue basis, an `edit` share,
              // Modify All). The write is made conditional on the owner still
              // being empty, so two claimants produce exactly one owner; the
              // loser's write answers 409 CONCURRENT_UPDATE.
              if (
                pre && (storedOwner == null || storedOwner === '') &&
                self !== null && isScalarId(row.owner_id) && String(row.owner_id) === self
              ) {
                if (claimable && (await claimAdmitted())) {
                  opCtx.writePrecondition = { ...(opCtx.writePrecondition ?? {}), owner_id: null };
                  continue;
                }
                denyOwnershipChange(CLAIM_REFUSAL, 'record_owner_change_denied');
              }
              // [ADR-0142 D4] RELEASE — the owner hands the record back to its
              // home queue (the queue is unchanged: a change was refused above),
              // whether or not the owner is still a member of it. With no home
              // queue it stays what it was: a disown, which needs the grant.
              if (pre && (row.owner_id == null || row.owner_id === '') && self !== null && storedOwner != null && String(storedOwner) === self) {
                if (hasQueue && queueName(pre.queue) !== null) continue;
                denyOwnershipChange(RELEASE_REFUSAL, 'record_owner_remove_denied');
              }
              denyOwnerWrite(
                `changing record ownership on ${opCtx.operation}`,
                row.owner_id == null || row.owner_id === '' ? 'record_owner_remove_denied' : 'record_owner_change_denied',
              );
            }
          }
        }
      }
    }

    // 3.6. [ADR-0058 D4] RLS WRITE `check` — post-image validation.
    //
    // `using` gates which EXISTING rows a write may target (the #1994
    // pre-image, step 2.7). `check` validates the NEW / CHANGED row
    // (post-image) on insert/update — the PostgreSQL WITH CHECK analog. We
    // compile the declared `check` clauses with the canonical compiler and
    // match the resolved FilterCondition against the post-image in-memory
    // (the single-record backend for the same filter shape, ADR-0058 D6). A
    // row that fails the check is DENIED (fail closed, D5) — never silently
    // written. A policy that declares no `check` is held to its `using`
    // (the published default), except when a sibling declares one — the
    // exact composition, and the ownership-floor exception, live on
    // `writeCheckPolicies`.
    //
    // ── [commit a016f08b8] WHICH IMAGE, on an INSERT ──────────────────────
    //
    // Both verbs judge THE ROW THAT WILL EXIST. `update` has a pre-image to
    // merge the change set onto here, though only the change set AS SENT
    // (the [#19989] note below says what that missed). `insert` could not:
    // it has no pre-image, and this middleware runs BEFORE the engine's
    // operation — so `opCtx.data` is the caller's payload as it arrived, and
    // the `beforeInsert` hooks that derive the row's real values have not run.
    //
    // A denormalised scoping field is exactly what an RLS predicate compares
    // (ADR-0055: a predicate cannot traverse a lookup) and exactly what an app
    // stamps in `beforeInsert` so a caller cannot choose it. Judging the raw
    // payload therefore inverted the policy on both sides, measured on 17.3.0:
    //
    //   • the value the app derives is NOT on the image, so the only way to
    //     pass a `check` over it was for the caller to SEND the value the hook
    //     exists to make un-sendable (same identity, same object, same second:
    //     payload with the stamped field 201, payload without it 403, and the
    //     stored row identical either way);
    //   • the value the caller sent IS on the image and is then overwritten,
    //     so an insert naming an in-scope organization on a parent belonging
    //     to ANOTHER organization PASSED the check and stored the parent's
    //     organization — a row whose stored scope the caller does not hold.
    //
    // Ruled 2026-09-07 (maintainer, 「同意」): the insert post-image becomes the
    // hook-mutated payload — the row that will be stored — so insert and
    // update judge the same thing. Mechanically that means the judgement can
    // no longer happen HERE for an insert; it is installed on the operation
    // context and run by the engine once the `beforeInsert` chain is done
    // (`OperationContext.postHookWriteImageCheck`, `@objectstack/objectql`),
    // still ahead of every producer and every statement.
    //
    // ⛔ The alternative — keep the order and write the contract that a
    // checked field must arrive from the caller — is REFUSED, not deferred:
    // it institutionalises the contradiction (the caller sending the value the
    // hook exists to make un-sendable) and needs a permanent lint to keep it.
    //
    // ── [#19950 / #19964] EVERY row a write stores ────────────────────────
    //
    // The check is a guarantee about each stored row, so a write that stores
    // several rows is judged once per row, and ONE failing row refuses the
    // whole write. Two multi-row shapes used to escape it here:
    //
    //   • an ARRAY insert was excluded by a non-array guard, so no judgement
    //     was installed and every row was stored unjudged. The seam already
    //     receives every live row of an array insert, so the guard now admits
    //     an array for `insert` (an `update` still takes one payload);
    //   • a PREDICATE update (no row address) was skipped with a log line,
    //     on the assumption that a `using`-scoped `where` governed it. That
    //     assumption fails twice: a policy that declares only `check` scopes
    //     nothing, and a `where` scoped by `using` still says nothing about
    //     the NEW row. The rows it changes are the ones the COMPOSED AST
    //     selects, known only once every middleware has run, so the same
    //     seam is installed and the engine runs it over each matched row
    //     merged with the final payload.
    //
    // ── [#19989] The BY-ID update, after its hooks ────────────────────────
    //
    // The by-id image formed HERE is the caller's pre-image merged with the
    // change set as sent, and this middleware runs before `next()` runs the
    // `beforeUpdate` chain. A hook that rewrites a checked field (a scoping
    // column stamped from a re-pointed parent, a status derived from another
    // field) therefore produced a row nobody judged, and it was stored. So a
    // by-id update installs the seam too, and the engine runs it on the one
    // row it writes, merged with the final payload.
    //
    // The judgement here STAYS. It refuses a change set whose own values the
    // check refuses, including one a hook would have overwritten with a
    // value the check admits; dropping it would admit writes refused today,
    // and this change only ever refuses more. A by-id update is now judged
    // twice: the change set as sent, here, and the stored row, in the engine.
    if (
      (opCtx.operation === 'insert' || opCtx.operation === 'update') &&
      opCtx.data &&
      typeof opCtx.data === 'object' &&
      (opCtx.operation === 'insert' || !Array.isArray(opCtx.data)) &&
      permissionSets.length > 0 &&
      !!opCtx.context?.userId
    ) {
      const checkFilter = await this.computeWriteCheckFilter(
        permissionSets,
        opCtx.object,
        opCtx.operation,
        opCtx.context,
        // A by-id update is held to step 2.7's floor decision. A predicate
        // update of a `controlled_by_parent` detail the master gate vouched
        // for is held to the check its rows' by-id writes get, the floor
        // handed to that gate (ruling record 7073030861).
        // The engine's referential write is held to a declared `check` alone.
        engineReferentialWrite
          ? { declaredCheckOnly: true }
          : preImageFloorOpts ?? (predicateMasterGateRowIds && !delegatorSets ? { masterGateCoversThisWrite: true } : undefined),
      );
      // [ADR-0090 D10] The post-image must satisfy the delegator's CHECK too —
      // an on-behalf-of write may not produce a row the delegator itself
      // could not have written. The check is the one the delegator's OWN
      // direct write is held to, on the floor decision its own pre-image got
      // (step 2.7, `delegatorPreImageFloorOpts`; the vouch on a predicate
      // write of a detail).
      const delCheckFilter = delegatorSets
        ? await this.computeWriteCheckFilter(
            delegatorSets,
            opCtx.object,
            opCtx.operation,
            delegatorContext,
            engineReferentialWrite
              ? { declaredCheckOnly: true }
              : delegatorPreImageFloorOpts ?? (predicateMasterGateRowIds ? { masterGateCoversThisWrite: true } : undefined),
          )
        : null;
      const checkParts = [checkFilter, delCheckFilter].filter(Boolean) as Record<string, unknown>[];
      if (checkParts.length > 0) {
        // The ONE refusal, shared by every shape — so a write judged inside
        // the engine (an insert, a predicate update) and a by-id update
        // judged here answer a caller identically.
        const denyCheck = (): never => {
          logGateRefusal(
            this.logger,
            opCtx,
            `[Security] RLS check FAILED on ${opCtx.operation} '${opCtx.object}' — write denied (fail-closed)`,
          );
          // [#7451] The third end-user situation, and the only one of the
          // three the user can resolve THEMSELVES: they may edit this record,
          // just not into the state they asked for (showcase authors exactly
          // this — `check: 'owner == current_user.email'`, so a contributor
          // cannot reassign an invoice they own). Hence its own key, and copy
          // that says "change what you entered" rather than "ask an admin".
          //
          // It names nothing for a reason particular to this gate: the
          // post-image failed an authored predicate over the WHOLE row, and
          // the gate does not know which field carried the offending value.
          // Naming the object without the field would send the user hunting.
          const developerMessage =
            `[Security] Access denied: the ${opCtx.operation} would violate a row-level CHECK on '${opCtx.object}'`;
          logGateRefusal(ctx.logger, opCtx, developerMessage, {
            operation: opCtx.operation,
            object: opCtx.object,
            positions,
            userId: opCtx.context?.userId ?? 'unknown',
          });
          throw new PermissionDeniedError(
            userFacingDenialMessage(ctx, 'record_change_not_allowed', denialLocalesOf(opCtx.context)),
            { operation: opCtx.operation, object: opCtx.object, positions, permissionSets: explicitPermissionSets },
            developerMessage,
          );
        };
        // [#20355] The object's declared columns go with every judgement, so
        // the evaluator applies the spec's cross-field comparison class — the
        // rule driver-sql's read applies to the same policy. A comparison
        // between two columns of no shared class (text vs number, text vs a
        // file field, anything vs a formula field) is refused `INVALID_FILTER`
        // / 400 for every image, where it used to be answered by comparing
        // the two raw values and the write admitted and stored. No map (a
        // schema that cannot be loaded) judges values only, as before.
        const checkFieldOptions = await this.writeCheckFieldOptions(opCtx.object);
        // [#21109, ruling A] Every image is judged as the row it will be
        // STORED as: on each declared `date` / `datetime` / `time` column,
        // the image's value and the check's comparands go through
        // `@objectstack/core`'s `temporalStorageForm`, the rule the drivers
        // write and compare that column by, so the write and the read the
        // same policy scopes give one answer for one row. This is the one
        // step for every image this block judges, here and in the engine's
        // seams (`rls-check-stored-form.ts` says what it does and does not
        // carry). A refusal is still attributed to `checkParts`, the
        // compiled policies as they are.
        const judgeStoredForm = storedFormCheckJudge(checkParts, checkFieldOptions);
        // [#35802] `parts` and `judge` name the check a row is held to. Every
        // image is held to `checkParts` except a predicate update's row whose
        // floor step 3 replaced, which is held to the check its by-id write
        // would get (`floorDropJudge` below); a refusal is attributed to the
        // parts that judged it.
        const satisfiesCheck = (
          image: Record<string, unknown>,
          parts: readonly Record<string, unknown>[] = checkParts,
          judge: (image: Record<string, unknown>) => boolean = judgeStoredForm,
        ): boolean => {
          try {
            return judge(image);
          } catch (e) {
            const refusal = crossFieldClassRefusalCarriedBy(e);
            if (refusal && checkFieldOptions?.fields) {
              // The caller's 400 names nothing from the policy; the operator
              // reading this line is told which policy and which columns.
              const fields = checkFieldOptions.fields;
              const policies = parts.flatMap((f) => {
                const members = compiledPolicyNameOf(f) === undefined && Array.isArray((f as { $or?: unknown }).$or)
                  ? ((f as { $or: unknown[] }).$or)
                  : [f];
                return members
                  .filter((m) => findCrossFieldClassRefusal(m as Record<string, unknown>, fields) !== null)
                  .map((m) => compiledPolicyNameOf(m) ?? '(unnamed)');
              });
              ctx.logger.warn(
                `[Security] RLS check REFUSED on ${opCtx.operation} '${opCtx.object}' (INVALID_FILTER): ` +
                  `policy ${[...new Set(policies)].map((p) => `'${p}'`).join(', ') || '(unattributed)'} — ` +
                  `${refusal.diagnostic}. Two columns are compared only within one comparison class; the ` +
                  `read this policy scopes is refused for the same reason.`,
                {
                  operation: opCtx.operation,
                  object: opCtx.object,
                  policies: [...new Set(policies)],
                  field: refusal.field,
                  operator: refusal.operator,
                  reference: refusal.reference,
                  userId: opCtx.context?.userId ?? 'unknown',
                },
              );
            }
            // [#21254] An operator the read refuses on a declared JSON-stored
            // column. The caller's 400 withholds the field and the operator
            // and says the full diagnostic is in the server log: this line.
            const jsonColumnRefusal = jsonColumnCheckRefusalCarriedBy(e);
            if (jsonColumnRefusal) {
              const policy = jsonColumnRefusal.policy ?? '(unattributed)';
              ctx.logger.warn(
                `[Security] RLS check REFUSED on ${opCtx.operation} '${opCtx.object}' (INVALID_FILTER): ` +
                  `policy '${policy}' — At ${jsonColumnRefusal.path}: ${jsonColumnRefusal.diagnostic} The ` +
                  `read this policy scopes is refused for the same reason.`,
                {
                  operation: opCtx.operation,
                  object: opCtx.object,
                  policies: [policy],
                  field: jsonColumnRefusal.field,
                  operator: jsonColumnRefusal.operator,
                  userId: opCtx.context?.userId ?? 'unknown',
                },
              );
            }
            throw e;
          }
        };
        // [insert-check commit a016f08b8a] (the original card no longer resolves)
        // The judgement the engine runs: every image it hands over
        // must pass, and the first that fails refuses the whole write. The
        // compiled filter is captured HERE — while the caller's permission
        // sets, the delegator's, the staged membership and this request's
        // context are all resolved — and only the IMAGES are deferred.
        // Deferring the compilation too would move authorization inputs into
        // the engine's timeline for no gain.
        //
        // [#35802] `floorDropJudge`, when given, is the check a predicate
        // update's row is held to when step 3 replaced that row's platform
        // ownership floor. The row is told by its `id` on the image, against
        // the ids step 3 recorded; an image whose `id` is not one of them (a
        // payload that overwrote it included) keeps `checkParts`, the floor.
        // [#40216] `recordAccessJudge` is its Modify All twin, for a row step 3
        // found record access alone admits for the holder; it is asked first.
        const newWriteImageCheck = (
          floorDropJudge?: (image: Record<string, unknown>) => boolean,
          recordAccessJudge?: (image: Record<string, unknown>) => boolean,
        ): WriteImageCheckSeam => ({
          evaluate: (rows) => {
            for (const row of rows) {
              if (!row || typeof row !== 'object') continue;
              const id = (row as { id?: unknown }).id;
              const byRecordAccess = recordAccessJudge !== undefined && predicateRecordAccessIds?.has(id) === true;
              const floorReplaced = floorDropJudge !== undefined && predicateFloorDropIds?.has(id) === true;
              const passes = byRecordAccess
                ? recordAccessJudge(row)
                : floorReplaced
                  ? floorDropJudge(row)
                  : satisfiesCheck(row);
              if (!passes) denyCheck();
            }
          },
        });

        if (opCtx.operation === 'insert') {
          // [insert-check commit a016f08b8a] (the original card no longer resolves)
          // The engine runs it on the rows the `beforeInsert` chain
          // produced — [#19964] every row of an array insert.
          writeImageCheckSeam = newWriteImageCheck();
          opCtx.postHookWriteImageCheck = writeImageCheckSeam;
          businessCheckSeamInstalled = true;
        } else {
          const targetId = this.extractSingleId(opCtx);
          if (targetId != null) {
            // BY-ID UPDATE, the change set AS SENT. Build the image: the
            // caller's pre-image merged with the change set (so a check on
            // an unchanged field still sees its value). Unchanged by
            // [#19989], which adds the stored-row judgement below rather
            // than replacing this one (see the block note above).
            let postImage: Record<string, unknown> = { ...(opCtx.data as Record<string, unknown>) };
            if (this.ql) {
              // Shares the memoized caller pre-image with the step-3.5 owner
              // echo check — the identical (object, id, caller-context) row.
              // The engine's referential write reads the holder as the platform:
              // a `check` judges the row, whoever may read it.
              const pre = engineReferentialWrite
                ? await readHolderAsPlatform([])
                : await this.getCallerPreImage(opCtx, targetId);
              if (pre) postImage = { ...pre, ...(opCtx.data as Record<string, unknown>) };
            }
            if (!satisfiesCheck(postImage)) denyCheck();
          }
          // [#19989] A FALSY payload id (`''`, `0`) is not a row address to
          // the engine (`resolveEngineUpdateDispatch`), which then binds a
          // truthy scalar `where.id` instead and writes THAT row by id. The
          // image above, and every other by-id gate in this middleware, was
          // formed from the payload id, so what they judged is not the row
          // that would be stored. That write used to reach the driver and be
          // refused only afterwards, by the fail-closed guard below (the
          // seam was installed for a predicate path the engine never took).
          // Now that the engine runs the seam on the by-id path too, that
          // guard would no longer fire, so the write is refused HERE, before
          // anything runs: one row address, or no write. The question is put
          // to the engine's own dispatch predicate, never re-derived.
          if (targetId != null && !targetId) {
            const engineRoute = resolveEngineUpdateDispatch(opCtx.data as EngineUpdateDispatchData, opCtx.options);
            if (engineRoute.kind === 'by-id') {
              const developerMessage =
                `[Security] Access denied: the update on '${opCtx.object}' carries the payload id ` +
                `'${String(targetId)}', which addresses no row, while the engine would write the row ` +
                `'${String(engineRoute.id)}' named by where.id — so the row this gate judged is not the row ` +
                `that would be stored, and the row-level CHECK cannot vouch for it. Address the row with ` +
                `one id: update(object, { id, ...fields }) or update(object, fields, { where: { id } }).`;
              ctx.logger.warn(developerMessage, {
                operation: opCtx.operation,
                object: opCtx.object,
                positions,
                userId: opCtx.context?.userId ?? 'unknown',
              });
              throw new PermissionDeniedError(
                userFacingDenialMessage(ctx, 'record_change_not_allowed', denialLocalesOf(opCtx.context)),
                { operation: opCtx.operation, object: opCtx.object, positions, permissionSets: explicitPermissionSets },
                developerMessage,
              );
            }
          }
          // The stored-row judgement, installed on EVERY update and run by
          // the engine once the payload is final (a write it never runs
          // fails CLOSED after `next()`):
          //
          //   • [#19989] BY-ID — the one row it writes, merged with the
          //     payload the `beforeUpdate` chain left;
          //   • [#19950] PREDICATE — every row the composed AST selects, each
          //     merged with the final payload. That covers a null id and a
          //     falsy one the engine routes to its predicate path, which is
          //     then judged BOTH ways: its by-id image above, and every
          //     matched row. Without the seam a falsy id would carry a bulk
          //     update past the per-row check on a change-set-only image.
          //
          // If no image can be formed the write is not admitted: the engine
          // refuses an update it cannot route, and a seam it never runs
          // fails CLOSED after `next()`.
          //
          // [#35802] A PREDICATE update's row whose platform ownership floor
          // step 3 replaces is held to the check its by-id write would be: the
          // one `computeWriteCheckFilter` composes with the floor replaced
          // (step 2.7 passes the same knob for a by-id `allow`), so the floor's
          // `using` does not refuse on the new row a write it admitted on the
          // old one; so is a row the floor already admitted whose by-id
          // `allow` replaces the floor beside an authored `using` (step 3 of
          // `predicateWriteFloorRelief`). Every other row keeps `checkParts`. On an
          // on-behalf-of write the floor replaced is the delegator's, by the
          // delegator's own decision, and the caller's check stands beside it
          // (`floorHolder`). Not where step 2.7 already
          // decided this write's floor (`preImageFloorOpts`), whose
          // `checkParts` already carry that decision; nor where the master
          // gate vouched for a predicate write (`predicateMasterGateRowIds`),
          // for the same reason.
          let floorDropJudge: ((image: Record<string, unknown>) => boolean) | undefined;
          let recordAccessJudge: ((image: Record<string, unknown>) => boolean) | undefined;
          if (
            !preImageFloorOpts &&
            !predicateMasterGateRowIds &&
            this.addressedPredicateWrite(opCtx, nestedInOperation, engineReferentialWrite)
          ) {
            const besideFloor = delegatorSets && checkFilter ? [checkFilter] : [];
            const floorDropCheck = await this.computeWriteCheckFilter(
              floorHolder.permissionSets,
              opCtx.object,
              opCtx.operation,
              floorHolder.context,
              { dropPlatformOwnershipFloor: true },
            );
            const floorDropParts = [...besideFloor, ...(floorDropCheck ? [floorDropCheck] : [])];
            if (floorDropParts.length > 0) {
              const judgeFloorDrop = storedFormCheckJudge(floorDropParts, checkFieldOptions);
              floorDropJudge = (image) => satisfiesCheck(image, floorDropParts, judgeFloorDrop);
            } else {
              floorDropJudge = () => true;
            }
            // [#40216] The check a holder's row admitted by record access
            // alone gets by id: a declared `check` only, as a member's. Built
            // wherever step 3 may record such rows (it runs after this seam is
            // installed and before the engine hands the images over).
            if (
              asksModifyAllRecordAccess(
                this,
                rlsOperationForVerb(opCtx.operation),
                opCtx.object,
                floorHolder.context,
                floorHolder.permissionSets,
                secMeta.isPrivate,
              )
            ) {
              const recordAccessCheck = await this.computeWriteCheckFilter(
                floorHolder.permissionSets,
                opCtx.object,
                opCtx.operation,
                floorHolder.context,
                { dropPlatformOwnershipFloor: true, modifyAllRecordAccess: true },
              );
              const recordAccessParts = [...besideFloor, ...(recordAccessCheck ? [recordAccessCheck] : [])];
              if (recordAccessParts.length > 0) {
                const judgeRecordAccess = storedFormCheckJudge(recordAccessParts, checkFieldOptions);
                recordAccessJudge = (image) => satisfiesCheck(image, recordAccessParts, judgeRecordAccess);
              } else {
                recordAccessJudge = () => true;
              }
            }
          }
          writeImageCheckSeam = newWriteImageCheck(floorDropJudge, recordAccessJudge);
          opCtx.postHookWriteImageCheck = writeImageCheckSeam;
          businessCheckSeamInstalled = true;
        }
      }
    }

    // 3.7. [ADR-0095 D1 / #2937 / Finding 1] Layer 0 tenant post-image check
    // for INSERT and UPDATE.
    //
    // The tenant wall (Layer 0) is AND-composed onto reads and onto the
    // update/delete PRE-image, but two write paths escaped it because they
    // carry a `organization_id` VALUE that the pre-image/AST scoping never
    // inspects:
    //
    //   • INSERT has no pre-image and builds no AST, so a member could `insert`
    //     a row bearing a FORGED `organization_id` (another org) and land it in
    //     the victim tenant (the enterprise auto-stamp only fills a MISSING
    //     value, never overwrites a supplied one).
    //   • UPDATE (Finding 1 / BLOCKER): the pre-image check (step 2.7) validates
    //     only that the caller may touch the EXISTING row (old org == A); it
    //     never sees the NEW value. `organization_id` is auto-stamp-insert-only,
    //     FLS doesn't protect it, server-side `readonly` isn't enforced, and
    //     business RLS may not govern the column at all — so a member owning a
    //     row R in org A could `update` R with `{organization_id: victim org B}`
    //     and MOVE the row into another tenant, where it becomes visible. This
    //     is a cross-tenant write by any member.
    //
    // Both close identically here: a SUPPLIED (non-empty) `organization_id` in
    // the write payload must satisfy the SAME Layer 0 filter the read side uses
    // (isolation active, tenant object, platform-admin posture exemption,
    // fail-closed on a missing active org). For UPDATE that bounds a re-point
    // by the caller's organization scope, and [#24822] a re-point the wall
    // admits is STORED as sent. Under `isolated` the only value that passes is
    // the caller's active org (which, since the pre-image already scoped the
    // target to that org, equals the row's current org), so a re-point to any
    // OTHER tenant is denied. Under `group` a re-point to another organization
    // of the membership set is admitted and stored there, and one outside the
    // set is denied. On an app object's platform-injected column, the seam
    // below declares `judgesOrganization`, so the engine's static-`readonly`
    // strip leaves the admitted value on the row for this wall's verdict
    // instead of taking it and keeping the row's own organization in silence.
    // A `sys_` or platform-internal object, and an AUTHORED read-only
    // `organization_id`, keep that strip. A bulk update carrying a
    // cross-tenant `organization_id` change-set is caught too (the check
    // inspects the change-set value here, and [#20013] every stored row in the
    // engine).
    //
    // [#22278] The invariant, stated whole: wherever the wall applies to a
    // non-system UPDATE, the row's organization after the write is one the
    // wall admits. So an update that EMPTIES the column (`null` or `''`) is
    // refused as well — a re-point to NO tenant, not only to another one.
    // Judging only a value that NAMES an organization left that move
    // unjudged on both halves below, and an organization-less row is not
    // inert: on an ordinary tenant object it drops out of every reader's
    // scope, and on the organization-scoped grant tables
    // (`sys_user_position`, `sys_user_permission_set`) `@objectstack/core`'s
    // `grantAppliesInTenant` reads it as a grant that applies in EVERY
    // organization. The stored organization is judged on every non-system
    // update path — the payload as sent here, and the row the engine is
    // about to store (by id and by predicate) below.
    //
    // Scope: on INSERT only a SUPPLIED `organization_id` is validated — an
    // ABSENT or empty value is the organizations-plugin auto-stamp's
    // responsibility, and INSERT keeps that rule. On UPDATE nothing stamps an
    // emptied value back, so there the column is judged whenever the write
    // sets it, empty included; an update that doesn't touch `organization_id`
    // carries no value here, so ordinary writes are unaffected. [#20013]
    // "Supplied" includes a value the engine's `beforeInsert` /
    // `beforeUpdate` chain wrote: that half is judged on the stored row,
    // below. A pure plugin-security deployment has no
    // isolation active (Layer 0 → null), so this is ordering-independent w.r.t.
    // the auto-stamp middleware. System / boot writes carry `isSystem` and
    // short-circuited the whole middleware above, so legitimate cross-org moves
    // (import engine, migrations, plugin SYSTEM_CTX) are unaffected. A true
    // platform admin on a posture-permitting object is exempt via Layer 0 (same
    // rule as reads/insert).
    //
    // [ADR-0105 D5] BULK inserts are covered here too. The check previously
    // required a non-array payload, so an `insert` of an ARRAY of rows could
    // carry a forged `organization_id` per row and never meet the wall — the
    // same defect #2937 closed for the single-row shape, one call-site down
    // (AGENTS.md #10: a `case` label is not enforcement, check the call site).
    //
    // This validates SUPPLIED values only; it never fills an absent one.
    // Auto-stamping `organization_id` stays with the enterprise
    // `@objectstack/organizations` runtime (its Middleware A), which is also
    // what ACTIVATES every walled posture — so a deployment that reaches this
    // code with a walled posture always has the stamper installed. Keeping the
    // stamp there means a forged `org-scoping` registration yields NULL-org
    // rows that the wall hides, i.e. a broken deployment rather than a working
    // unlicensed one; validation stays here because it is a security property,
    // not a packaging one.
    if (
      (opCtx.operation === 'insert' || opCtx.operation === 'update') &&
      opCtx.data &&
      typeof opCtx.data === 'object' &&
      !!opCtx.context?.userId
    ) {
      const writeRows: Record<string, unknown>[] = (
        Array.isArray(opCtx.data) ? (opCtx.data as unknown[]) : [opCtx.data as unknown]
      ).filter((r: unknown): r is Record<string, unknown> =>
        !!r && typeof r === 'object' && !Array.isArray(r),
      );

      // [#25062] The wall itself, its scope pre-test, its parts and every
      // judgement of a row, is composed by ONE method,
      // {@link SecurityPlugin.composeWriteTenantWall}, which carries each
      // arm's reasoning; this step throws what it answers. The write PREVIEW
      // asks the same method for each row ({@link SecurityPlugin.writeWallVerdict},
      // which `validate()` reads through `registerWriteWallVerdict`), so the
      // preview and the write hold a row to one spelling of the wall.
      const wall = await this.composeWriteTenantWall(
        opCtx.object,
        opCtx.operation,
        opCtx.context,
        writeRows,
        !Array.isArray(opCtx.data),
        { permissionSets, delegatorSets, delegatorContext },
        { positions, permissionSets: explicitPermissionSets },
      );
      // The scope pre-test first ("you have no active organization" is the
      // actionable half), then the payload as the caller SENT it.
      const payloadRefusal = wall.preTest ?? wall.judgePayload(writeRows);
      if (payloadRefusal) this.raiseWriteWallRefusal(payloadRefusal);

      // ── [#20013] The wall on the STORED row, after the hooks ─────────────
      //
      // Everything above judges `opCtx.data`, the payload as the caller SENT
      // it, and runs before `next()` runs the engine's `beforeInsert` /
      // `beforeUpdate` chain. A hook that writes `organization_id` (derived
      // from another payload field, a parent, a lookup) therefore produced a
      // value the wall never saw, and the row was stored in whatever
      // organization it named. Measured on driver-sql and driver-sqlite-wasm,
      // `isolated` posture: an insert, an array insert, a by-id update and a
      // predicate update were all admitted with the row stored outside the
      // caller's organization scope.
      //
      // So the wall also judges the row the engine is about to store, in the
      // seam the row-level `check` already uses
      // (`OperationContext.postHookWriteImageCheck`): the rows the insert
      // chain produced, the prior row merged with the final payload on a
      // by-id update, and every matched row merged with it on a predicate
      // update. The predicate is the SAME `tenantParts` — composed once above,
      // with this request's caller and delegator contexts — so a stored row is
      // held to exactly the wall a supplied value is. On an update the image
      // carries the row's current organization whenever the final payload
      // leaves the column alone; that row was selected under this same wall
      // (step 2.7's pre-image on the by-id path, the composed AST on the
      // predicate path), so an update that does not touch the column clears
      // it and nothing ordinary moves.
      //
      // The seam is installed whenever the wall applies to the write — a
      // walled posture, a tenant object, a caller Layer 0 does not exempt —
      // and NOT only when a business `check` does: step 3.6 installs its own
      // judgement only when a `check` applies, and the common tenant object
      // declares none. When step 3.6 installed one, the two are composed
      // into the one handle the engine runs, in the order this middleware
      // judges in (the `check`, then the wall).
      //
      // The judgement above STAYS. It refuses a supplied value a hook would
      // have overwritten with an in-scope one; dropping it would admit writes
      // refused today, and this change only ever refuses more.
      //
      // Array UPDATE payloads are left as step 3.6 leaves them: the engine
      // takes one payload per update, so the seam judges a single payload.
      //
      // [#22278] On an UPDATE the stored row is held to the whole invariant:
      // an image whose organization a hook (or the payload) EMPTIED is
      // refused, not skipped as "names no organization". An update that
      // leaves the column alone hands over the row's own organization — the
      // one the pre-image or the composed AST selected it under — so it
      // clears this exactly as before.
      //
      // [#24821] A crossing platform operator's insert with no active
      // organization installs the seam too: its own Layer 0 is `null`, so
      // `tenantParts` can be empty while its rows still need somewhere to
      // land. With no wall part the per-row loop below admits every row.
      if (wall.storedImage) {
        const storedImage = wall.storedImage;
        const businessCheck = writeImageCheckSeam;
        writeImageCheckSeam = {
          evaluate: (rows) => {
            const landing = storedImage.judgeLanding(rows);
            if (landing) this.raiseWriteWallRefusal(landing);
            businessCheck?.evaluate(rows);
            for (const row of rows) {
              if (!row || typeof row !== 'object') continue;
              const refused = storedImage.judgeRow(row);
              if (refused) this.raiseWriteWallRefusal(refused);
            }
          },
          // [#24822 · ADR-0105 D5] Whether the wall JUDGES the write's
          // organization, so the engine leaves a caller's explicit value on
          // the row for this verdict instead of stripping it as `readonly`.
          // Composed with the parts (see `judgesOrganization` there), and
          // set only where it holds, so the strip runs as before elsewhere.
          ...(storedImage.judgesOrganization ? { judgesOrganization: true } : {}),
        };
        opCtx.postHookWriteImageCheck = writeImageCheckSeam;
        tenantWallSeamInstalled = true;
      }
    }

    // 2.9. Field-level predicate guard (anti filter-oracle, objectui#2251).
    // FieldMasker (step 4) only strips hidden fields from RESULTS — a
    // caller could still probe a hidden field's value by filtering /
    // sorting / grouping on it (row presence is the oracle; the objectui
    // /data surface makes URL-driven predicates first-class). Reject such
    // queries outright — silent predicate dropping would change query
    // semantics unpredictably. MUST run against the CALLER's OWN predicate,
    // before the RLS injection below: RLS / sharing filters legitimately
    // reference fields the caller cannot read (e.g. owner_id) and must not be
    // rejected.
    //
    // [ADR-0142 D4] A by-id write's caller precondition (`expect`, the
    // contract's `UpdatePreconditionOptions` and, since #42745, its
    // `DeletePreconditionOptions`) is a predicate over the stored
    // row too: its 409 answers whether the field still holds the value named,
    // so a field the caller cannot read is refused there exactly as in `where`.
    // A by-id write carries no `ast`, so the precondition opens this step on
    // its own.
    const callerExpect = opCtx.operation === 'update' || opCtx.operation === 'delete' || opCtx.operation === 'purge'
      ? (opCtx.options as { expect?: unknown } | undefined)?.expect
      : undefined;
    const hasCallerExpect = callerExpect !== null && typeof callerExpect === 'object';
    if (opCtx.ast || hasCallerExpect) {
      // [ADR-0090 D10] A field readable only by the agent is not queryable on
      // the delegator's behalf, and [#8993] a field this caller sees
      // PARTIALLY MASKED is just as probe-able as a hidden one — both are
      // folded in as non-queryable by the one derivation this guard shares
      // with step 2.5b and the published `getQueryableFields`
      // (computeQueryGuardFieldPerms).
      const guardPerms = this.computeQueryGuardFieldPerms(opCtx.object, secMeta, permissionSets, delegatorSets, await hopWithheld());
      if (Object.keys(guardPerms).length > 0) {
        // [#2982 follow-up] For a bulk WRITE the caller's own predicate is
        // `opCtx.options.where` (untouched); `opCtx.ast.where` may ALREADY
        // carry an owner-match that plugin-sharing's write branch composed in
        // — and plugin-sharing is a SIBLING middleware whose registration
        // order relative to this one is not guaranteed. Guarding the injected
        // AST would 403 a legitimate bulk write on an object whose owner_id is
        // FLS-hidden, purely because a sibling filter mentioned it. Inspect
        // the caller's own predicate so the guard is independent of middleware
        // order and never mistakes an injected filter for a probe. Reads keep
        // guarding the ast: the read seed is the caller's query verbatim and
        // this middleware runs before its own RLS injection.
        const callerWhere = opCtx.options?.where;
        const guardTarget: Record<string, unknown> =
          hasCallerExpect || opCtx.operation === 'update' || opCtx.operation === 'delete'
            ? {
              where: hasCallerExpect
                ? (callerWhere === undefined ? callerExpect : { $and: [callerWhere, callerExpect] })
                : callerWhere,
            }
            : (opCtx.ast as unknown as Record<string, unknown>);
        try {
          assertReadableQueryFields(guardTarget, guardPerms, opCtx.object);
        } catch (e) {
          // [#34699] The guard's `message` names the hidden fields' API names
          // for a developer; the user's half names none of them.
          if (e instanceof PermissionDeniedError) {
            throw withUserMessage(e, userFacingDenialMessage(ctx, 'query_field_not_readable', denialLocalesOf(opCtx.context)));
          }
          throw e;
        }
      }
    }

    // 3. RLS filter injection. The policy collection + field-existence
    // safety + compile (incl. the fail-closed deny sentinel) is shared with
    // the public getReadFilter service via computeRlsFilter, so the engine
    // find-path and the analytics raw-SQL path enforce identical scoping.
    //
    // [#7809] `opCtx.operation` is passed RAW here, and that is safe on two
    // counts. The step runs only for an operation that carries an `ast`, and
    // the engine dispatches the recycle bin's lifecycle verbs (`purge`,
    // `restore`) with none — an invariant pinned in the package that owns it,
    // `packages/objectql/src/engine-middleware-operation-vocabulary.test.ts`.
    // And [#30237] the composition maps a lifecycle verb to its write class
    // itself: `computeLayeredRlsFilter` and the RLS compiler's operation map
    // both read `rlsOperationForVerb` (`lifecycle-verb-rls-operation.ts`), so
    // a verb that ever arrives here is composed as the write it is, never as
    // a read.
    if (opCtx.ast) {
      const extra: Record<string, unknown>[] = [];
      // [#15813] The layered split rather than `computeRlsFilter`, composed
      // here with the SAME `andComposeLayers` that wrapper uses — so the
      // injected predicate is byte-identical to before, and the Layer 0
      // verdict that produced it is in hand to be RECORDED below.
      //
      // [ADR-0055 §3 as amended 2026-11-22 · ruling record 7073030861] A
      // predicate write the master gate vouched for (step 2.8,
      // `predicateMasterGateRowIds`) composes the Layer 1 its rows' by-id
      // writes do: the platform ownership floor handed to that gate, every
      // app-authored policy and the write-visibility derivation as they stand.
      const layered = await this.computeLayeredRlsFilter(
        permissionSets,
        opCtx.object,
        opCtx.operation,
        opCtx.context,
        // [#46586] A person's own read keeps the records a step waits on them for.
        delegatorSets ? undefined : predicateMasterGateRowIds ? { masterGateCoversThisWrite: true } : { pendingApproverReads: true },
      );
      const rlsFilter = andComposeLayers(layered.layer0, layered.layer1);
      // [#35802] Where the caller's scope sits in `extra`: a predicate write
      // re-composes its Layer 1 below, once the rows it matches are known.
      // On an on-behalf-of write the floor that may be replaced is the
      // delegator's (`floorHolder`), so its scope is the one re-composed.
      let floored = { layered, at: extra.length };
      if (rlsFilter) extra.push(rlsFilter);
      // [ADR-0090 D12] The delegated unit read admitted at step 2 sees the
      // units its scopes cover, and only those.
      if (delegatedUnitScope) extra.push(delegatedUnitScope);
      // [#39485] The pending approver's read admitted at step 2 sees the
      // records the approvals service vouches for, and only those.
      if (pendingApproverScope) extra.push(pendingApproverScope);
      let tenantLayer0Verdict = layered.tenantLayer0Verdict;
      // ADR-0055: a controlled_by_parent object derives its read scope from the
      // master record — `masterFK IN (<the master ids this caller may read>)`,
      // AND-ed in as the engine's `ReadableIds` leaf over the master
      // (ADR-0139 D6), which the engine composes at its executor boundary
      // from this very service's `canReadObject` / `getReadFilter` of the
      // master. Nothing for a write verb's predicate (ADR-0139 D1).
      //
      // [#44501] …with the records a pending approval step waits on the caller
      // for, read whatever master they stand under (`controlledByParentReadFilter`).
      const cbpFilter = await this.controlledByParentReadFilter(
        opCtx.object, opCtx.operation, opCtx.context, permissionSets, delegatorSets,
      );
      if (cbpFilter) extra.push(cbpFilter);
      // [ADR-0090 D10] AND the delegator's read RLS (and CBP) into the same
      // where — the delegated principal sees only rows BOTH may see. Computed
      // against the delegator's own context so its userId/tenant substitutions
      // are faithful.
      if (delegatorSets) {
        // [#46791] On a write this is the delegator's OWN composition of it:
        // the vouch of the master gate that judged the rows for the delegator,
        // and the per-row floor decision below.
        const delLayered = await this.computeLayeredRlsFilter(
          delegatorSets,
          opCtx.object,
          opCtx.operation,
          delegatorContext,
          predicateMasterGateRowIds ? { masterGateCoversThisWrite: true } : undefined,
        );
        const delRls = andComposeLayers(delLayered.layer0, delLayered.layer1);
        floored = { layered: delLayered, at: extra.length };
        if (delRls) extra.push(delRls);
        // [#15813] Two Layer 0 walls are AND-ed onto this operation; the
        // recorded verdict is their intersection — what the composed wall
        // decided, not the caller's half alone.
        tenantLayer0Verdict = intersectTenantLayer0Verdicts(tenantLayer0Verdict, delLayered.tenantLayer0Verdict);
        // The delegator's half writes the same leaf over the master; the
        // engine composes it with the request's delegated context, whose
        // scope `getReadFilter` answers as the ADR-0090 D10 intersection
        // (ADR-0139 D5.1 as amended), so both halves carry one subquery,
        // and the engine keeps it once (`repeated-scope-conditions.ts`).
        const delCbp = await this.computeControlledByParentFilter(opCtx.object, opCtx.operation, delegatorContext, delegatorSets);
        if (delCbp) extra.push(delCbp);
      }
      // [#21829] The write doors' rule on the PREDICATE door: a row the
      // caller cannot read is not matched. For the update or delete the
      // caller addressed ({@link addressedPredicateWrite}), the matched set
      // is narrowed to the rows the read door returns for the caller's own
      // predicate ({@link readableRowsScopeForPredicateWrite}): readable ∩
      // writable. Composed here, before `next()`, so it binds the engine's
      // matched-row read, its per-row hook dispatch and the driver write
      // alike — a hidden row is not written, not counted and not refused.
      // [#21829, ruling B] A caller the read door REFUSES is answered that
      // refusal here, thrown by the read question itself before `next()`: it
      // writes none of the object's records, whatever its predicate addresses.
      // The by-id leg (step 2.7) refuses the same caller too.
      if (this.addressedPredicateWrite(opCtx, nestedInOperation, engineReferentialWrite)) {
        // [ruling record 7073030861] Where the master gate vouched for this
        // write, the scope is the gate's own row list, never a second asking
        // of the same read question: the rows the floor is handed over for
        // are then the rows whose masters were judged, and a row that came to
        // match the predicate after the gate read it is not written. The list
        // is the read door's answer for the caller's predicate, under the cap
        // and the refusals the narrowing itself applies
        // (`controlledByParentPredicateWriteMasters`).
        const readableScope = predicateMasterGateRowIds
          ? { id: { $in: [...predicateMasterGateRowIds] } }
          : await this.readableRowsScopeForPredicateWrite(opCtx);
        extra.push(readableScope);
        // [#35802] The #5492 floor composition, per matched row. Step 2.7
        // lets the declared write authority's `allow` replace the platform
        // ownership floor for the ONE row a by-id write names; a predicate
        // write names none, so this Layer 1 used to keep the floor as an
        // unconditional AND, and a Modify All holder or an `edit`-share
        // target matched only the rows they had created — a smaller success,
        // never a refusal. The rows are known here, so each matched row the
        // floor would refuse is given the by-id decision for that row
        // ({@link predicateWriteFloorRelief}): the floor stays where it is
        // decided to stay (`abstain`, `deny`, an unresolvable verdict), and is
        // replaced only where the by-id write of that row would replace it,
        // and only where no authored write-class policy remains once it is
        // (where one does, replacing the floor admits no row and no verdict is
        // asked). Layer 0 is recomposed as it stood. On an on-behalf-of write
        // the decisions are the delegator's, for the delegator's scope, and
        // the caller's scope stands beside it. Not for a write the master gate
        // vouched for, whose Layer 1 carries no floor to replace.
        if (floored.layered.layer1 && !predicateMasterGateRowIds) {
          const relief = await predicateWriteFloorRelief.call(
            this,
            opCtx,
            floorHolder,
            floored.layered.layer1,
            idsOfReadableScope(readableScope),
            secMeta.isPrivate,
          );
          if (relief) {
            if (relief.layer1) extra[floored.at] = andComposeLayers(floored.layered.layer0, relief.layer1) as Record<string, unknown>;
            predicateFloorDropIds = relief.dropIds;
            predicateRecordAccessIds = relief.recordAccessIds;
          }
        }
      }
      // [#48183] A write by a condition that runs inside another operation, on
      // a detail held to its own company or on a detail under one: it takes the
      // rows the person reads, as the one they address does, on the gate's own
      // row list where step 2.8 read one. Nothing else of the addressed write
      // is asked, and a nested write on any other object is left as it was. The
      // engine's own cascade takes the rows under the master it deletes.
      else if (
        nestedInOperation &&
        !opCtx.cascadeDelete &&
        this.addressedPredicateWrite(opCtx, false, engineReferentialWrite) &&
        ((await this.heldToADetailCompany(opCtx.object, opCtx.context, permissionSets)) ||
          (delegatorSets !== null && delegatorSets !== undefined &&
            (await this.heldToADetailCompany(opCtx.object, delegatorContext, delegatorSets))))
      ) {
        const judged = predicateWriteRowIdsJudgedByMasterGate(opCtx);
        extra.push(judged ? { id: { $in: [...judged] } } : await this.readableRowsScopeForPredicateWrite(opCtx));
      }
      // [#15813 / ADR-0131 D8] RECORD the Layer 0 verdict on the operation —
      // the seam ruled on #15706 (option (i)): the wall states what it
      // decided, and the bulk data-event producer in the engine
      // (`publishBulkDataEvent` → `bulkEventOrganizationId`) reads it
      // instead of re-deriving the wall from posture + context + schema,
      // which structurally could not see the deployment's #12699 carve-out
      // and mislabelled that population. Written for every operation whose
      // predicate the wall was composed onto (this branch: reads and
      // predicate writes); a system context exits before this point and a
      // by-id write carries no `ast`, so neither records anything — absence
      // is a distinct, honest state ("no wall was composed"), never `none`.
      // The member is declared on `OperationContext` (`@objectstack/objectql`)
      // and its shape by `TenantLayer0VerdictSchema` (`@objectstack/spec`).
      opCtx.tenantLayer0Verdict = tenantLayer0Verdict;
      // [#8220, A of #7929] This is one of the two read-scope MERGE
      // BOUNDARIES, and the only frame that knows which subtree the caller
      // did not write — so the provenance mark is stamped here, before the
      // shapes blur into one `$and`.
      //
      //  - Every injected scope is marked `'policy'`: a cross-field refusal
      //    raised from inside it keeps the #7929 redaction.
      //  - The caller's own predicate is marked `'author'` — but ONLY when
      //    this middleware can positively vouch for it: `opCtx.ast.where`
      //    still IS `opCtx.options.where`, the caller's verbatim predicate
      //    (the same identity step 2.9 above leans on). If a sibling
      //    middleware (plugin-sharing) already composed its own filter in,
      //    or the engine rewrote the tree (context tokens), identity fails
      //    and NOTHING is vouched — the whole tree stays unmarked, which
      //    withholds. Fail closed: the mark is permission to reveal, never
      //    a guess; a wholesale mark on a tree that might contain another
      //    plugin's policy would disclose it.
      //
      // Marking is on the OBJECTS, so it survives the `$and` wrapper below
      // and any sibling's later wrapping by reference. `markFilterSubtreeProvenance`
      // never overwrites an existing mark and no-ops on frozen input.
      for (const scope of extra) markFilterSubtreeProvenance(scope, 'policy');
      const callerWhere = opCtx.ast.where;
      if (
        callerWhere &&
        typeof callerWhere === 'object' &&
        callerWhere === (opCtx.options as { where?: unknown } | undefined)?.where
      ) {
        markFilterSubtreeProvenance(callerWhere, 'author');
      }
      if (extra.length) {
        opCtx.ast.where = opCtx.ast.where
          ? { $and: [opCtx.ast.where, ...extra] }
          : extra.length === 1
            ? extra[0]
            : { $and: extra };
      }
    }

    // [#33051] The operation's own envelope: the caller's, with step 2.6's
    // stamps for THIS operation on top. A copy, so nothing this operation
    // resolved is written back into the envelope its siblings share; built
    // here rather than at 2.6, so the request-wide memos the steps above
    // staged on the caller's envelope (membership sets, queues) ride along.
    if (operationStamps && Object.keys(operationStamps).length > 0) opCtx.context = { ...opCtx.context, ...operationStamps };
    // [ADR-0095 D1] A write's tenant options never reach past the caller's
    // organization wall: the bag the before-hooks leave is judged where the
    // engine builds the driver's options. See `write-option-tenant-keys-wall.ts`.
    if (bindsWriteOptionTenantKeys(opCtx.operation)) {
      const verdict = await writeOptionTenantKeysVerdict(
        opCtx,
        async () => (await this.computeTenantLayer0Only(async () => permissionSets, opCtx.object, opCtx.operation, opCtx.context)).tenantLayer0Verdict,
        delegatorSets
          ? async () => (await this.computeTenantLayer0Only(async () => delegatorSets, opCtx.object, opCtx.operation, delegatorContext)).tenantLayer0Verdict
          : null,
        intersectTenantLayer0Verdicts,
      );
      installWriteOptionTenantKeysWall(opCtx, verdict);
    }
    await next();

    // [commit a016f08b8] FAIL CLOSED on a seam that was never run. `honoured` is set by
    // the engine immediately before it calls the judgement, so an unset flag
    // means one thing only: the write went past without its stored-row
    // `check` being evaluated at all — an engine that does not implement the
    // seam, or a host that executed the operation itself. Every insert and
    // every update step 3.6 judges is covered ([#19950], [#19989] by-id
    // included). The row may already be
    // stored, which is exactly why this is LOUD: the alternative is a gate
    // that silently stops gating and a deployment that never finds out.
    // ⛔ Do not soften this into a warning: a middleware that cannot say a
    // write was checked must not report that it was.
    if (writeImageCheckSeam && writeImageCheckSeam.honoured !== true) {
      const developerMessage = businessCheckSeamInstalled
        ? `[Security] Access denied: the ${opCtx.operation} on '${opCtx.object}' was executed without the row-level CHECK ` +
          `being evaluated — the engine did not run OperationContext.postHookWriteImageCheck. ` +
          (tenantWallSeamInstalled ? `The Layer 0 tenant wall was not evaluated on the stored row either. ` : '') +
          `The write is NOT vouched for by this gate.`
        : `[Security] Access denied: the ${opCtx.operation} on '${opCtx.object}' was executed without the Layer 0 ` +
          `tenant wall being evaluated on the stored row — the engine did not run ` +
          `OperationContext.postHookWriteImageCheck. The write is NOT vouched for by this gate.`;
      // Contract arg order (#5637): `error(message, error?: Error, meta?)` —
      // the structured fields ride in the THIRD position. There is no `Error`
      // to carry here: nothing threw, the seam simply never ran.
      ctx.logger.error(developerMessage, undefined, {
        operation: opCtx.operation,
        object: opCtx.object,
        positions,
        userId: opCtx.context?.userId ?? 'unknown',
      });
      throw new PermissionDeniedError(
        userFacingDenialMessage(ctx, 'record_change_not_allowed', denialLocalesOf(opCtx.context)),
        { operation: opCtx.operation, object: opCtx.object, positions, permissionSets: explicitPermissionSets },
        developerMessage,
      );
    }

    // 4. Field-level security: mask restricted fields in returned records.
    // Covers reads AND the record echoed back by a write — otherwise a caller
    // with edit-but-not-field-read could PATCH a record and read a
    // read-protected field back out of the mutation response (FLS bypass).
    // Field WRITES are already blocked upstream (detectForbiddenWrites); this
    // closes the read leak on the response image. [#21062] The body is
    // {@link maskOperationResult}, which the ADR-0056 public-form grant
    // branch above reads too — one masker for both.
    this.maskOperationResult(opCtx, permissionSets, secMeta, delegatorSets, await hopWithheld());
  };
  // [ADR-0148 D2] `judgesDelete`: a delete this handler refuses, it refuses
  // before `next()`, and on the way there it only reads. So the engine may ask
  // it about a cascade's rows before the first of them goes.
  ql.registerMiddleware(authzMiddleware, { judgesDelete: true });
  return authzMiddleware;
}

/**
 * [#35802] The ids a predicate write's read question answered, out of the
 * scope {@link SecurityPlugin.readableRowsScopeForPredicateWrite} composes
 * (`{ id: { $in: ids } }`). A scope of any other shape answers none, so the
 * floor stays where it is.
 */
export function idsOfReadableScope(scope: Record<string, unknown>): (string | number | bigint)[] {
  const leaf = scope.id as { $in?: unknown } | undefined;
  const ids = leaf && typeof leaf === 'object' && Array.isArray(leaf.$in) ? leaf.$in : [];
  // The scalar kinds `extractSingleId` takes for a row address, `bigint` included.
  return ids.filter(
    (id): id is string | number | bigint => typeof id === 'string' || typeof id === 'number' || typeof id === 'bigint',
  );
}

/** [#44086] Does this update ask to move a row to another company ({@link asksToMoveOwningCompany}) and name one? */
function movesOwningCompany(options: unknown, rows: readonly unknown[]): boolean {
  return asksToMoveOwningCompany(options)
    && rows.some((row) => Object.prototype.hasOwnProperty.call(row ?? {}, SystemFieldName.OWNING_COMPANY_ID));
}

/** Does this update change what only the transfer grant may: a row's owner, its queue, or its company? */
function asksForTransfer(opCtx: { data?: unknown; options?: unknown }): boolean {
  const rows = (Array.isArray(opCtx.data) ? opCtx.data : [opCtx.data]) as Record<string, unknown>[];
  return movesOwningCompany(opCtx.options, rows)
    || rows.some((row) => !!row && typeof row === 'object' && (writesOwner(row) || writesQueue(row)));
}

/**
 * A valid owner id is a NON-EMPTY SCALAR. Anything else (array / object /
 * boolean / '' ) is neither a stampable self-owner nor a tolerable echo:
 * String()-coercing it would let `owner_id: [selfId]` pass as "self" and
 * corrupt the anchor into an array (self-lockout).
 */
function isScalarId(v: unknown): v is string | number {
  return (typeof v === 'string' && v !== '') || (typeof v === 'number' && Number.isFinite(v));
}

/**
 * [ADR-0168 D3.1] What an update that names a row's owner, queue or company
 * changes of them, as the refusal that says so; `null` where each is the stored
 * value sent back. `stored` is the row as the caller reads it: with none (a
 * write by condition, a row they cannot read) naming one is a change. A column
 * counts as sent back only where the field permissions say the caller reads it
 * (`reads`) and the row carries it. The stored value sent back is the plain id
 * the owner step takes as one (`isScalarId`), or empty where it is empty; a
 * list or an object is a change, whatever it holds.
 */
function changedByTransfer(
  data: unknown, options: unknown, stored: Record<string, unknown> | null, reads: (column: string) => boolean,
): UserFacingDenialKey | null {
  const rows = ((Array.isArray(data) ? data : [data]) as unknown[]).filter((row): row is Record<string, unknown> => !!row && typeof row === 'object');
  const empty = (value: unknown): boolean => value == null || value === '';
  const differs = (row: Record<string, unknown>, column: string): boolean => {
    if (!stored || !reads(column) || !Object.prototype.hasOwnProperty.call(stored, column)) return true;
    const [sent, held] = [row[column], stored[column]];
    if (empty(sent) || empty(held)) return !(empty(sent) && empty(held));
    return !(isScalarId(sent) && isScalarId(held) && String(sent) === String(held));
  };
  if (rows.some((row) => writesOwner(row) && differs(row, OWNER_FIELD))) return 'record_owner_change_denied';
  if (rows.some((row) => writesQueue(row) && differs(row, QUEUE_FIELD))) return 'record_queue_change_denied';
  const company = SystemFieldName.OWNING_COMPANY_ID;
  return movesOwningCompany(options, rows) && rows.some((row) => company in row && differs(row, company)) ? 'record_company_change_denied' : null;
}

/** The principal whose platform ownership floor {@link predicateWriteFloorRelief} decides on. */
interface FloorHolder {
  readonly permissionSets: PermissionSet[];
  readonly context: any;
}

/**
 * [#35802] The predicate write's Layer 1 with the #5492 floor composition
 * applied per matched row, or `null` where nothing changes.
 *
 * `floored` is the Layer 1 step 3 composed for this write — the platform
 * ownership floor kept as an unconditional AND, every authored policy beside
 * it, for the principal `holder` names (the caller, or on an on-behalf-of write
 * the person it is made for). `readableIds` are the rows the caller's predicate matches that the
 * caller can read (step 3's read question, at most
 * `PREDICATE_WRITE_READABLE_ID_CAP`: above it the write was refused before
 * this ran, so the work below is bounded by the same cap and nothing is ever
 * cut off). Four steps:
 *
 * 1. The floor must be in play for this write class at all (the provenance
 *    test {@link resolvePreImageFloorDrop} applies). If not, `null`.
 * 2. The Layer 1 the by-id write of a row composes once its floor is
 *    replaced (`replaced`): `computeLayeredRlsFilter` with
 *    `dropPlatformOwnershipFloor`. `null` where the floor was the OR's last
 *    term, and `null` too beside an authored update or delete policy for a
 *    caller without Modify All, whose `allow` admits the row whole (rulings
 *    of record 7288570890 C and 7403226966 B,
 *    `record-access-beside-authored-update.ts`). For a Modify All holder
 *    beside an authored update or delete policy the floor's term stays in the
 *    OR ([#35917]) and `replaced` carries the holder's owner term beside it
 *    (rulings of record 7403225870 A and 7403226966 B,
 *    `modify-all-owner-delete-term.ts`), which the by-id write of an owned
 *    row is admitted by, so step 4 asks it. Where `replaced` is the same tree
 *    as `floored`, `null` is answered with no verdict asked: replacing the
 *    floor adds no row there and removes none.
 * 3. The rows `floored` already admits are read once, under the caller's
 *    context, and set aside: they are matched whatever any verdict says. A
 *    read the read door refuses keeps the floor (`null`): never wider than the
 *    floor when the question could not be asked. On an update beside an
 *    authored `using`, where the check with the floor replaced differs from
 *    the floored one, each set-aside row gets its by-id decision too, for its
 *    post-image alone: a row whose `allow` replaces the floor is checked as its
 *    by-id write is (no stand-in check without Modify All, the owner term with
 *    it), every other one keeps the floored check.
 * 4. Every other matched row gets the by-id decision for that row,
 *    {@link predicateWriteFloorDropIds} — `resolvePreImageFloorDrop` itself.
 *    Where `replaced` is not `null`, the by-id write of a row whose floor is
 *    replaced is still held to `replaced`, so only the rows `replaced` admits
 *    (one more read, under the caller's context, refused ⇒ `null`) are asked.
 *
 * The Layer 1 answer is `floored OR id IN` the step-4 rows replaced (`null`
 * where none is: `floored` stands). It only ever adds rows to `floored`, and
 * each row it adds is one the by-id pre-image gate admits for the same caller:
 * its verdict replaced the floor, and the Layer 1 the by-id write of it is
 * then held to (`replaced`, or none) admits it. `dropIds` holds the step-3 and
 * step-4 rows replaced: the post-image check reads it per row. The sharing
 * middleware's own bulk scope (the owner/depth set, the `edit` shares and the
 * queue on update only) is ANDed in by that middleware as before, and the
 * readable scope beside this one still binds.
 */
async function predicateWriteFloorRelief(
  this: Pick<AuthzMiddlewareHost, 'companyDepth' | 'collectRLSPolicies' | 'computeLayeredRlsFilter' | 'computeWriteCheckFilter' | 'getObjectSecurityMeta' | 'logger' | 'permissionEvaluator' | 'ql' | 'resolveKernelService' | 'resolvePermissionSetsForContext' | 'resolvePreImageFloorDrop' | 'resolveSharingWriteVerdict' | 'resolveWriteScopeForSharing' | 'tenancyPosture'>,
  opCtx: any,
  { permissionSets, context }: FloorHolder,
  floored: Record<string, unknown>,
  readableIds: readonly (string | number | bigint)[],
  isPrivate?: boolean,
): Promise<{ layer1: Record<string, unknown> | null; dropIds: ReadonlySet<unknown>; recordAccessIds: ReadonlySet<unknown> | null } | null> {
  if (readableIds.length === 0) return null;
  const rlsOperation = rlsOperationForVerb(opCtx.operation);
  const floorCollection = this.collectRLSPolicies(
    permissionSets,
    opCtx.object,
    rlsOperation,
    (context?.positions ?? []) as string[],
    context,
  );
  if (!floorCollection.some(isPlatformOwnershipFloorPolicy)) return null;
  const replaced = (
    await this.computeLayeredRlsFilter(permissionSets, opCtx.object, opCtx.operation, context, {
      dropPlatformOwnershipFloor: true,
    })
  ).layer1;
  // A fresh compile for the read, so nothing the read pipeline does to its
  // own query reaches the tree the write runs with. Marked `'policy'` like the
  // by-id re-read's: the read's caller-predicate guard judges `{ id }`, not a
  // row-level predicate on a field the caller may not query.
  const probe = (await this.computeLayeredRlsFilter(permissionSets, opCtx.object, opCtx.operation, context)).layer1;
  if (!probe) return null;
  // Step 2: an authored term remains and the replacement changed nothing, so
  // no row's by-id write is held to anything but `floored`. Compared as the
  // compiled trees: both come from the same compile of the same inputs, so an
  // unchanged collection is the same tree. A spurious difference only costs
  // the step-4 read, whose answer stays the by-id one.
  const layerMoves = !(replaced && JSON.stringify(replaced) === JSON.stringify(probe));
  // Step 3's post-image half (ADR-0058 D4): beside an authored update `using`,
  // the by-id write of a row whose floor its `allow` replaced is checked
  // against the composition it was admitted by, which is not the floored one
  // (no stand-in check without Modify All, the owner term with it). Asked only
  // where the two checks differ, compared as compiled trees like step 2.
  const checkMoves = rlsOperation === 'update' &&
    floorCollection.some((p) => !isPlatformOwnershipFloorPolicy(p) && policyDeclaresClause(p, 'using')) &&
    JSON.stringify(await this.computeWriteCheckFilter(permissionSets, opCtx.object, opCtx.operation, context, { dropPlatformOwnershipFloor: true })) !==
      JSON.stringify(await this.computeWriteCheckFilter(permissionSets, opCtx.object, opCtx.operation, context));
  // [#40216] A Modify All holder's update beside an authored term: each matched
  // row is also asked whether record access alone admits it (step 5).
  // A change set that writes an ownership anchor (`owner_id`, `queue`), or moves
  // the row to another company, is a transfer or a move, which a member with an
  // `edit` share or the queue makes only under an explicit `allowTransfer`: without one, record access admits
  // no row of it for the holder (the transfer the bit implies does not reach
  // such a row), and the holder's write keeps the composition as it stood.
  // [#40217] A row the holder OWNS is not such a row: the implied transfer
  // reaches it (ruling of record 7879726543), so it is asked either way.
  const movesAnchor = asksForTransfer(opCtx);
  const holderAsks = asksModifyAllRecordAccess(this, rlsOperation, opCtx.object, context, permissionSets, isPrivate);
  const grantedRowsAnswer =
    !movesAnchor || this.permissionEvaluator.hasExplicitTransferGrant(opCtx.object, permissionSets, { isPrivate });
  if (!layerMoves && !checkMoves && !holderAsks) return null;
  const admitted = await readUnlessRefused(() =>
    this.ql.find(opCtx.object, {
      where: { $and: [{ id: { $in: [...readableIds] } }, markFilterSubtreeProvenance({ $and: [probe] }, 'policy')] },
      fields: ['id'],
      limit: readableIds.length + 1,
      context: withoutOperationPrivateKeys((context ?? {}) as Record<string, unknown>),
    }),
  );
  if (admitted.refused) return null;
  const admittedIds = new Set<unknown>(
    (Array.isArray(admitted.value) ? admitted.value : []).map((r: unknown) =>
      r && typeof r === 'object' ? (r as { id?: unknown }).id : undefined,
    ),
  );
  // A falsy id is no row address (`resolveEngineUpdateDispatch`), so it is
  // never one the floor is replaced for.
  const notAdmitted = readableIds.filter((id) => !!id && !admittedIds.has(id));
  let candidates = layerMoves ? notAdmitted : [];
  // Step 5 [#40216]: the rows record access alone admits for a Modify All
  // holder, asked with the bypass withheld, as the by-id write of each asks
  // (`modifyAllRecordAccess`). Every matched row is asked: one the floor
  // already admits is admitted whole all the same, and only its post-image
  // reads the answer. The rows it admits join the answer whole, as a member's
  // record access rows do, beside whatever the floor's replacement adds.
  const byBasis = holderAsks
    ? await modifyAllRecordAccessIds.call(
        this,
        rlsOperation,
        opCtx.object,
        readableIds.filter((id) => !!id),
        context,
        permissionSets,
        isPrivate,
      )
    : { owned: [], granted: [] };
  const recordAccess = grantedRowsAnswer ? [...byBasis.owned, ...byBasis.granted] : byBasis.owned;
  const recordAccessIds = recordAccess.length > 0 ? new Set<unknown>(recordAccess) : null;
  if (recordAccessIds) candidates = candidates.filter((id) => !recordAccessIds.has(id));
  // Step 4's bound where the floor's replacement leaves a Layer 1: the rows it
  // admits, and no other, can be admitted by their by-id verdict.
  if (replaced && candidates.length > 0) {
    const reach = await readUnlessRefused(() =>
      this.ql.find(opCtx.object, {
        where: { $and: [{ id: { $in: [...candidates] } }, markFilterSubtreeProvenance({ $and: [replaced] }, 'policy')] },
        fields: ['id'],
        limit: candidates.length + 1,
        context: withoutOperationPrivateKeys((context ?? {}) as Record<string, unknown>),
      }),
    );
    if (reach.refused) return null;
    const reached = new Set<unknown>(
      (Array.isArray(reach.value) ? reach.value : []).map((r: unknown) =>
        r && typeof r === 'object' ? (r as { id?: unknown }).id : undefined,
      ),
    );
    candidates = candidates.filter((id) => reached.has(id));
  }
  const setAside = checkMoves
    ? readableIds.filter((id) => !!id && admittedIds.has(id) && !recordAccessIds?.has(id))
    : [];
  const dropIds = candidates.length === 0 && setAside.length === 0
    ? []
    : await predicateWriteFloorDropIds.call(
        this,
        rlsOperation,
        opCtx.object,
        [...candidates, ...setAside],
        context,
        permissionSets,
        false,
      );
  if (dropIds.length === 0 && !recordAccessIds) return null;
  const added = new Set<unknown>(candidates);
  const layerIds = [
    ...dropIds.filter((id) => added.has(id)),
    ...notAdmitted.filter((id) => recordAccessIds?.has(id) === true),
  ];
  return {
    layer1: layerIds.length > 0 ? { $or: [floored, { id: { $in: layerIds } }] } : null,
    dropIds: new Set<unknown>(dropIds),
    recordAccessIds,
  };
}
