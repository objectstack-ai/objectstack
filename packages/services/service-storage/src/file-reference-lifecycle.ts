// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { randomUUID } from 'node:crypto';
import { FILE_REFERENCE_TYPES, isFileIdToken, RAW_FILE_VALUES_CONTEXT_KEY } from '@objectstack/spec/data';
import type { IStorageService } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import {
  objectTranslateOptions,
  renderValidationMessage,
  resolveBundleLocale,
  translateObject,
  type ObjectLike,
  type RenderValidationMessageOptions,
  type TranslationBundle,
} from '@objectstack/spec/system';
import { isEmptyForRequired, storedHookRow } from '@objectstack/core';
import { validationFailure } from '@objectstack/types';
import { callerContext } from './attachment-access-hooks.js';
import { isReclaimStampedUpload } from './attachment-lifecycle.js';
import { isHeldByAttachment } from './attachment-held-file.js';
import { buildKey } from './storage-key.js';
import { refusalI18nFaultLog, type RefusalI18nFault, type RefusalI18nFaultLog } from './refusal-i18n-fault-log.js';
import {
  findReferenceableFile,
  unreadableFileMessage,
  type FileReferenceReadAuthorizer,
} from './referenceable-file.js';
import {
  PRE_RECORD_CLAIM_WINDOW_SECONDS,
  preRecordReferenceRefusal,
  type PreRecordReferenceRefusal,
} from './pre-record-upload.js';

export type { FileReferenceReadAuthorizer } from './referenceable-file.js';

/**
 * Field-reference file ownership (ADR-0104 D3 wave 2).
 *
 * A `file`/`image`/`avatar`/`video`/`audio` FIELD holds an opaque `sys_file`
 * id. This module keeps `sys_file.ref_object/ref_id/ref_field` in step with
 * what records actually hold, so the platform always knows which record's
 * field owns a given file.
 *
 * ## Exclusive ownership, not shared reference counting
 *
 * The attachments surface (`sys_attachment`) deliberately SHARES one file
 * across many join rows — Salesforce ContentDocumentLink semantics, where
 * attaching the same document to several records is the point. Field
 * references take the opposite model: at most ONE (object, record, field)
 * slot owns a file. Writing an already-owned id into a second slot COPIES the
 * bytes into a fresh `sys_file` instead of sharing the row.
 *
 * Two properties fall out, and both exist to keep a mistake from becoming
 * unrecoverable:
 *
 *  1. **Release is an observed transition, never an inferred absence.** The
 *     platform learns a file is free because its one owner let go — not
 *     because a count came back zero. A miscount cannot authorise a delete,
 *     because nothing is ever counted.
 *  2. **Read authorisation derives from exactly one parent record**, not the
 *     union of every referrer's. Copying a private record's file id into a
 *     world-readable record — the sort of thing generated code does without
 *     any visible mistake — cannot widen who can read the ORIGINAL, because
 *     the second record gets its own copy.
 *
 * ### A write references only a file its writer may read
 *
 * [#25692] A copy is new bytes the writing record's readers can read, and a
 * claim hands a file to the writing record's readers. So neither may run for
 * a writer who could not read the file in the first place — otherwise holding
 * a file's id would be holding its bytes, which is exactly what ADR-0104 D3's
 * governed download ended. The question is the download door's own, asked of
 * the write's caller: {@link FileReferenceReadAuthorizer}, which the storage
 * plugin binds to the door's verdict rather than restating it here. System
 * writes and context-less programmatic calls carry no caller to ask, and
 * reference files as before.
 *
 * [#26043] A write naming a file its caller may not read is refused at the
 * field, before the driver runs and before any file is copied: one
 * `400 VALIDATION_FAILED` with an ADR-0114 `invalid_value` entry per field,
 * naming the field and nothing about the file ({@link refuseUnreadableFile}).
 * An id the organization-scoped lookup cannot see (`systemReadContext` in `referenceable-file.ts`)
 * gets the same answer, so the write door cannot tell "may not read" from
 * "does not exist". It replaces #25951's quiet answer, which kept the id as
 * written: that left a slot holding a file it does not own, the state
 * ADR-0104's `verify-references` counts as blocking. Constraint verdicts still
 * never run ahead of the read check.
 *
 * ### A write references only a file whose upload was completed
 *
 * [#26479] A presigned upload is a `pending` row until `/upload/complete`
 * commits it, and that door is where the platform learns the backend holds
 * the bytes the row declares (#24548). A write whose caller names a file that
 * was never committed is refused at the field, after the read check, with the
 * same envelope: one `invalid_value` entry per field, naming the field and the
 * file ({@link refuseIncompleteUpload}). Nothing is claimed. A system write and
 * a context-less programmatic write are not judged: the seed loader writes a
 * record over the `pending` row `IFieldFileService.storeFile` made, and
 * commits it with `claimFiles` after.
 *
 * ### An anonymous write carries no file
 *
 * [#25694] Ruling C (record 6384525042), held at every anonymous write door
 * rather than at the public form door alone: a write whose caller has no user
 * (ADR-0138 D2's anonymous write doors: the guest envelope of an
 * `authRequired: false` endpoint, under whatever grants a deployment binds to
 * the guest) may not put a value in a file field. It is refused before the driver runs, naming each
 * field, with the form door's envelope ({@link assertAnonymousWriteCarriesNoFile}).
 * The read verdict above would admit a `public_read` file to such a caller,
 * and keep any other id as written; neither is a file the anonymous caller
 * may provide. An empty or absent file field is written as before.
 *
 * ### A file uploaded before its record goes into one slot
 *
 * [#32686] An upload link that names an object and a file field but no
 * record (ruling A) answers a file id the agent writes when it creates the
 * record. The file carries a binding (`pre-record-upload.ts`): its uploader,
 * the object and field, and a deadline. Asked after the read check, before
 * the completed-upload check: while no record holds the file, only the
 * uploader's write into that object and field, before the deadline, takes
 * it; once a record holds it, no user's write puts it in a second record
 * until the deadline. Every refusal is one `invalid_value` entry at the
 * field, and a writer who is not the uploader gets the unreadable-file words.
 * Once a record has let the file go, the binding no longer applies: the file
 * is that record's released file, judged as the section below says.
 *
 * ### A released file keeps its record's rule
 *
 * [#26046] Releasing a file clears its ownership columns, and the download
 * door reads a file no record owns by the organization's rule. That rule is
 * for a file no record ever held; a file a record let go is still the one that
 * record held. So release keeps the record ({@link releaseOwnership}), the
 * door's verdict judges the file by that record's read access until it is
 * claimed again or collected, and a claim, which asks the same verdict, is
 * open only to a writer who may read that record. A deleted record is read by
 * nobody, so its released files are left to their uploader.
 *
 * ### The one write that cannot honour it, and is refused
 *
 * [#7102] A predicate (`multi: true`) update has ONE payload for N matched
 * rows — `driver.updateMany` takes one `SET` clause — so writing a file id
 * through one lands the SAME id in every matched record. Under exclusive
 * ownership that is not a degraded outcome, it is the property above running
 * backwards: one record owns the file and N−1 reference bytes whose
 * readability is decided by a record they have nothing to do with. Neither
 * hook branch can rescue it — claiming per row hands N−1 records an unowned
 * reference, skipping hands ALL of them a reference nobody owns, which the
 * release/tombstone path may eventually collect.
 *
 * So the write is REFUSED, in `beforeUpdate`, before the driver runs:
 * {@link FileFieldBulkWriteError} (`FILE_FIELD_BULK_WRITE_REFUSED` / 400).
 * The invariant above is a property this module holds, not prose describing
 * the cases where it happens to work out. Refusal is narrow on purpose — it
 * fires only on a file id TOKEN reaching a file-class field through a
 * predicate update, which is exactly the condition that produces the shared
 * id. A bulk CLEAR (`{ avatar: null }`) or a bulk write of a legacy inline
 * blob or external URL owns nothing and stays supported; so does every
 * single-record update, whose behaviour is byte-identical to before.
 *
 * ## What this module does NOT do
 *
 * It records ownership, releases ownership, and — only on a deployment that
 * has verified its file-as-reference migration (#3617) — tombstones a
 * released file so the platform sweep can collect it after the declared
 * grace window. It never deletes bytes itself: reclaiming them stays with the
 * `sys_file` reap guard in `attachment-lifecycle.ts`, whose sweep-time
 * re-verify covers the ownership columns for exactly this lineage. Those two
 * halves — the tombstone here, the re-verify there — shipped in the same
 * change (#3459 PR-5b) and must stay together; see {@link releaseOwnership}.
 * On a deployment that has not migrated, nothing here ever tombstones, so
 * nothing this module does can lead to a deleted byte.
 *
 * ## Dormancy
 *
 * Every path exits before doing I/O unless a file-class field on the written
 * object actually holds an id token. Objects without file-class fields pay a
 * cached-metadata lookup and nothing else; a field holding a legacy inline
 * blob or an external URL is never an id token and costs nothing.
 */

const PACKAGE_ID = 'com.objectstack.service.storage';
// Bookkeeping reads want the STORED form — never the read resolver's expanded
// shape (and skipping resolution also saves a batched sys_file sub-read on
// every internal page). Inert on write contexts.
const SYSTEM_CTX = { isSystem: true, [RAW_FILE_VALUES_CONTEXT_KEY]: true } as const;

/**
 * The bookkeeping context for a `sys_file` write, carrying the acting
 * organization when the triggering write had one (#13547).
 *
 * ## Why the organization has to travel with the copy
 *
 * `sys_file` declares no `tenancy` key, so `isTenancyDisabled()` reads `false`
 * and the registry provisions `organization_id` on it. {@link copyOwnedFile}
 * INSERTS a row on that object, and it did so carrying `isSystem` and nothing
 * else — so `ObjectQLEngine.buildDriverOptions` emitted no
 * `DriverOptions.tenantId`, `SqlDriver.injectTenantOnInsert` had no value to
 * stamp from, and every copied file landed `organization_id = NULL`. The
 * driver's tenant term is `(organization_id = :tenantId OR organization_id IS
 * NULL)`, so those rows are reachable from every organization.
 *
 * ⚠️ Nothing warned. `isSystem` also sets `bypassTenantAudit = true`, which is
 * exactly the guard `SqlDriver.auditMissingTenant` returns at — so the
 * `[tenant-audit]` line that names this defect ("writes will not be
 * tenant-isolated") never fired for it. The absence of the warning was
 * explained, not reassuring.
 *
 * ## The same channel the four repaired doors use
 *
 * This mirrors `StorageMetadataStore`'s `StorageWriteContext` threading
 * (`createFile` #12745, `createSession` #12928, the update/delete halves
 * in commit f087c376f) rather than inventing a second convention: the caller hands the
 * engine the organization it is acting in as an execution context, and the
 * platform's existing insert-side chokepoint decides the rest. ⛔ The
 * organization is NOT written onto the payload here — whether this object has
 * a tenant column at all, and whether an explicit value on the row wins, are
 * `resolveTenantField` / `injectTenantOnInsert`'s answers, and restating them
 * one package away from the schema is how the two answers drift apart.
 *
 * No organization ⇒ the key is absent entirely, and the write proceeds exactly
 * as it did before. `tenantId: undefined` would NOT be the same thing: it is a
 * key the context carries, and `buildDriverOptions` reads presence.
 */
function systemWriteContext(organizationId?: string | null): Record<string, unknown> {
  return typeof organizationId === 'string' && organizationId.length > 0
    ? { ...SYSTEM_CTX, tenantId: organizationId }
    : { ...SYSTEM_CTX };
}

/**
 * The organization the write that triggered this hook is acting in, or `null`.
 *
 * `HookContext.session.organizationId` is the blessed developer-facing name
 * for the caller's active org, and ObjectQL's `buildSession()` copies it
 * verbatim from `ExecutionContext.tenantId` — the same value that would have
 * reached the driver had the caller's own write been the one inserting. So the
 * copy is stamped for the organization whose record triggered it, which is
 * also the organization the `sys_file` organization sweep derives from a
 * file's field-reference holder. ⛔ Never a lookup and never a default: a
 * caller with no active organization yields `null` and the insert stays
 * unstamped rather than being guessed into somebody's tenant.
 */
function actingOrganizationOf(ctx: any): string | null {
  const org = ctx?.session?.organizationId;
  return typeof org === 'string' && org.length > 0 ? org : null;
}

/**
 * The caller to ask {@link FileReferenceReadAuthorizer} about, or `null` when
 * there is none: a context-less programmatic call (no session — a bare kernel,
 * a seed) or a system write (engine self-writes, migrations, a `runAs:
 * 'system'` hook or flow). Neither has a principal whose read could be judged,
 * and the attachment gates exempt both on the same grounds. An anonymous
 * caller IS a caller: a session with no user, refused by the door for every
 * file it does not serve anonymously.
 */
function referencingCallerOf(ctx: any): ExecutionContext | null {
  if (!ctx?.session || ctx.session.isSystem) return null;
  return callerContext(ctx);
}

/**
 * [#25692] The copies copy-on-claim minted for one write, so that write's own
 * claim takes them without asking the read verdict a second time: the verdict
 * was asked of the SOURCE file before its bytes were copied, and the copy is a
 * file only this write has ever named.
 *
 * Keyed by the write's per-write scratch (`dispatch.scope`, one object shared
 * by every dispatch of a write across both phases) or, without one, by the hook
 * context itself (one object for both phases of a single-record write) —
 * weakly, so an entry lives exactly as long as its write. A write whose two
 * phases share neither finds no entry, and its claim then judges the copy as
 * any unclaimed file is judged; a refusal there leaves the copy unclaimed —
 * retained, never collected — which is the safe direction.
 */
const mintedCopies = new WeakMap<object, Set<string>>();

function writeKeyOf(ctx: any): object | null {
  const scope = ctx?.dispatch?.scope;
  if (scope && typeof scope === 'object') return scope;
  return ctx && typeof ctx === 'object' ? ctx : null;
}

function mintedCopiesFor(ctx: any): Set<string> | null {
  const key = writeKeyOf(ctx);
  if (!key) return null;
  let minted = mintedCopies.get(key);
  if (!minted) mintedCopies.set(key, (minted = new Set()));
  return minted;
}

/** The caller a claim of `fileId` asks about: none for a copy this write minted. */
function claimingCallerOf(ctx: any, fileId: string, caller: ExecutionContext | null): ExecutionContext | null {
  const key = writeKeyOf(ctx);
  return key && mintedCopies.get(key)?.has(fileId) ? null : caller;
}

/** One field a file-field judgement refuses: the ADR-0114 entry the form door's envelope carries. */
interface FileFieldRefusal {
  field: string;
  code: 'invalid_value';
  message: string;
  label: string;
}

/**
 * [#41444] The i18n service, as far as an anonymous-write refusal reads it:
 * the bundle `translateObject` translates the field labels with (every locale
 * the service holds), the declared fallback and authored language, and `t`,
 * the deployment's override of the refusal's sentence
 * (`validation.field.anonymous_write_file_refused`). The storage plugin hands
 * it over resolved per refusal (ADR-0029 D8: i18n may register after storage).
 */
export interface FileReferenceLabelI18n {
  t?(key: string, locale: string, params?: Record<string, unknown>): string;
  getLocales(): string[];
  getTranslations(locale: string): unknown;
  getFallbackLocale?(): string | undefined;
  getSourceLocale?(): string | undefined;
  getDefaultLocale?(): string | undefined;
  getPackageSourceLocale?(packageId: string): string | undefined;
}

/** [#41444] Reads the i18n service per refusal; absent ⇒ the declared labels. */
export type FileReferenceLabelI18nResolver = () => FileReferenceLabelI18n | null | undefined;

/**
 * [#41444] The refused fields' labels in `locale`, by the engine's ladder
 * (`resolveFieldLabel`): the translation bundle through `translateObject` (the
 * translator `GET /meta/object/:name` serves labels with, over the same
 * options the engine builds: the locale, the declared fallback, the authored
 * language, the object's packaged base, #45687), else the declared label, else the field's name. An empty map
 * when there is nothing to translate with, and when the service or the
 * translator throws, which is logged: a misbehaving i18n service must not turn
 * a refusal into a 500. A `getLocales()` that throws is the `locales` fault
 * {@link refusalMessageOptions} reports too, so one fault is one line.
 */
function translatedFieldLabels(
  engine: FileReferenceEngine,
  object: string,
  fields: string[],
  locale: string | undefined,
  i18n: FileReferenceLabelI18n | undefined,
  logFault: RefusalI18nFaultLog,
): Map<string, string> {
  const out = new Map<string, string>();
  if (!locale || !i18n || fields.length === 0) return out;
  let fault: RefusalI18nFault = 'locales';
  try {
    if (typeof i18n.getLocales !== 'function' || typeof i18n.getTranslations !== 'function') return out;
    const bundle: Record<string, unknown> = {};
    const codes = i18n.getLocales();
    fault = 'labels';
    for (const code of codes) {
      const data = i18n.getTranslations(code);
      if (data && typeof data === 'object') bundle[code] = data;
    }
    if (Object.keys(bundle).length === 0) return out;
    const options = objectTranslateOptions(i18n, locale, engine.registry, object, engine.getObject?.(object));
    const doc: ObjectLike = {
      name: object,
      fields: Object.fromEntries(fields.map((field) => {
        const declared = fieldDefOf(engine, object, field)?.label;
        return [field, typeof declared === 'string' && declared.trim() ? { label: declared } : {}];
      })),
    };
    const translated = translateObject(doc, bundle as TranslationBundle, options).fields as
      | Record<string, { label?: unknown }>
      | undefined;
    for (const field of fields) {
      const label = translated?.[field]?.label;
      if (typeof label === 'string' && label.trim().length > 0) out.set(field, label.trim());
    }
  } catch (error) {
    logFault(fault, error);
    return new Map();
  }
  return out;
}

/** [#41444] The i18n service for one refusal; a resolver that throws is logged and reads as none. */
function resolvedRefusalI18n(
  getI18n: FileReferenceLabelI18nResolver | undefined,
  logFault: RefusalI18nFaultLog,
): FileReferenceLabelI18n | undefined {
  if (!getI18n) return undefined;
  try {
    return getI18n() ?? undefined;
  } catch (error) {
    logFault('service', error);
    return undefined;
  }
}

/**
 * [#41444] How the refusal's sentence is rendered, as the form door
 * (`doorMessageOptions`) and the engine (`validationMessageContext`) render
 * theirs: in the caller's locale negotiated against the service's
 * `getLocales()` (`resolveBundleLocale`, the requested tag when nothing
 * matches, or when the service throws, which is logged), with the service's `t` as the deployment's
 * override hook (`validation.field.anonymous_write_file_refused`). No `t`:
 * the catalog alone. A `t` that throws is survived by `renderValidationMessage`
 * itself, which then reads the catalog: a refusal never becomes a 500.
 */
function refusalMessageOptions(
  locale: string | undefined,
  i18n: FileReferenceLabelI18n | undefined,
  logFault: RefusalI18nFaultLog,
): RenderValidationMessageOptions {
  let messageLocale = locale;
  if (locale && i18n && typeof i18n.getLocales === 'function') {
    try {
      const available: unknown = i18n.getLocales();
      if (Array.isArray(available) && available.length > 0) {
        const offered: Record<string, true> = {};
        for (const code of available) {
          if (typeof code === 'string' && code.length > 0) offered[code] = true;
        }
        messageLocale = resolveBundleLocale(offered, locale) ?? locale;
      }
    } catch (error) {
      logFault('locales', error);
      messageLocale = locale;
    }
  }
  const t = i18n && typeof i18n.t === 'function' ? i18n.t : undefined;
  return {
    ...(messageLocale ? { locale: messageLocale } : {}),
    ...(t ? { translate: (key: string, at: string) => t.call(i18n, key, at) } : {}),
  };
}

/** A field's declared label, or its name when it declares none. */
function fieldLabelOf(engine: FileReferenceEngine, object: string, field: string): string {
  const def = fieldDefOf(engine, object, field);
  const declared = typeof def?.label === 'string' ? def.label.trim() : '';
  return declared.length > 0 ? declared : field;
}

/**
 * The form door's envelope (`form-routes.ts`, #25572) for a write's refused
 * file fields: one `400 VALIDATION_FAILED` naming every refused field, with
 * the closed ADR-0114 field code `invalid_value`. Throws nothing when none is.
 */
function assertNoFileFieldRefused(refused: FileFieldRefusal[]): void {
  if (refused.length > 0) throw validationFailure(refused.map((f) => f.message).join('; '), refused);
}

/**
 * [#26043] The refusal of a field naming a file its write's caller may not
 * read, or one the acting organization cannot see. It names the field only:
 * the same words for both, and nothing about the file or who holds it.
 */
function refuseUnreadableFile(engine: FileReferenceEngine, object: string, field: string): FileFieldRefusal {
  const label = fieldLabelOf(engine, object, field);
  return {
    field,
    code: 'invalid_value',
    message: unreadableFileMessage(label),
    label,
  };
}

/**
 * [#26479] Did this file's upload complete? `committed` is what
 * `/upload/complete` writes; `deleted` is a committed file a record let go,
 * which a claim within its grace window revives ({@link claimFile}). Anything
 * else is an upload that never completed (`pending`).
 */
function isCompletedUpload(row: Record<string, unknown>): boolean {
  return row.status === 'committed' || row.status === 'deleted';
}

/**
 * [#26479] The refusal of a field naming files whose upload never completed.
 * The caller may read them, so it names them: the remedy is to complete those
 * uploads.
 */
function refuseIncompleteUpload(
  engine: FileReferenceEngine,
  object: string,
  field: string,
  fileIds: string[],
): FileFieldRefusal {
  const label = fieldLabelOf(engine, object, field);
  const named = fileIds.length === 1
    ? `file ${fileIds[0]}: its upload was`
    : `files ${fileIds.join(', ')}: their uploads were`;
  return {
    field,
    code: 'invalid_value',
    message: `${label} cannot reference ${named} never completed. `
      + 'Complete the upload, then save again.',
    label,
  };
}

/** The user a write runs as, or `null` for a system or context-less write. */
function writerUserIdOf(caller: ExecutionContext | null): string | null {
  return caller && typeof caller.userId === 'string' && caller.userId.length > 0 ? caller.userId : null;
}

/**
 * [#32686] The refusal of a field naming a file uploaded before its record
 * exists, by the file's own uploader, for a slot it may not go into: it was
 * uploaded for another field, it is in another record already, or its time to
 * be used ran out. The writer is the uploader, so it names the file and the
 * remedy. (Any other writer gets {@link refuseUnreadableFile}.)
 */
function refusePreRecordFile(
  engine: FileReferenceEngine,
  object: string,
  field: string,
  fileId: string,
  refusal: Exclude<PreRecordReferenceRefusal, { kind: 'not_yours' }>,
): FileFieldRefusal {
  const label = fieldLabelOf(engine, object, field);
  const why =
    refusal.kind === 'other_slot'
      ? `it was uploaded through an upload link for ${refusal.object}.${refusal.field}, and goes into that field only`
      : refusal.kind === 'spent'
        ? 'it was uploaded through an upload link and is already in another record; a file from an upload link goes into one record'
        : `it was uploaded through an upload link, and no record took it within ${PRE_RECORD_CLAIM_WINDOW_SECONDS / 60} minutes of the upload`;
  return {
    field,
    code: 'invalid_value',
    message: `${label} cannot reference file ${fileId}: ${why}. Ask for a new upload link for this field and upload the file again.`,
    label,
  };
}

/**
 * [#25694] Ruling C at every anonymous write door: an anonymous write carries
 * no file. A file is provided by a signed-in caller, through the authenticated
 * upload doors; a caller with no user has none to provide, so a value in a
 * file field of its write is refused, whether it names a platform file (one it
 * may download or not) or anything else. Judged before the driver runs and
 * before any file is looked up, so a refused write leaves nothing behind.
 *
 * The form door's own judgement (`form-routes.ts`, #25572), held at the
 * engine: the same emptiness rule (`isEmptyForRequired`), and the same
 * envelope ({@link assertNoFileFieldRefused}). The form door keeps its own
 * judgement, which answers before anything reaches the engine.
 *
 * `caller` is {@link referencingCallerOf}'s answer, the caller the read
 * verdict is asked about: a system write and a context-less programmatic
 * write have none, and are not judged; a caller with no user is anonymous.
 */
function assertAnonymousWriteCarriesNoFile(
  engine: FileReferenceEngine,
  object: string,
  data: Record<string, unknown>,
  fileFields: string[],
  caller: ExecutionContext | null,
  getI18n: FileReferenceLabelI18nResolver | undefined,
  logI18nFault: RefusalI18nFaultLog,
): void {
  if (!caller || caller.userId) return;
  const locale = typeof caller.locale === 'string' && caller.locale.length > 0 ? caller.locale : undefined;
  // Judged first, worded after: a write that refuses nothing translates nothing.
  const refusedFields = fileFields.filter((field) =>
    Object.prototype.hasOwnProperty.call(data, field)
    && !isEmptyForRequired(fieldDefOf(engine, object, field), data[field]));
  if (refusedFields.length === 0) return;
  // [#41444] The label in the caller's language, as the engine names a field
  // it refuses (`resolveFieldLabel`); else the declared label, else the name.
  const i18n = resolvedRefusalI18n(getI18n, logI18nFault);
  const translatedLabels = translatedFieldLabels(engine, object, refusedFields, locale, i18n, logI18nFault);
  const messageOptions = refusalMessageOptions(locale, i18n, logI18nFault);
  const refused: FileFieldRefusal[] = [];
  for (const field of refusedFields) {
    const label = translatedLabels.get(field) ?? fieldLabelOf(engine, object, field);
    refused.push({
      field,
      code: 'invalid_value',
      // [#41444] Worded by the validation message catalog in the caller's
      // locale, a deployment's override first, as the form door words its own
      // file refusal; with no locale and no override it reads the English
      // sentence this hook always answered.
      message: renderValidationMessage(
        { messageKey: 'anonymous_write_file_refused', label, field, params: {} },
        messageOptions,
      ),
      label,
    });
  }
  assertNoFileFieldRefused(refused);
}

/** Bound on owned files released per record delete. */
const RELEASE_BATCH_LIMIT = 1_000;

/**
 * Key under which `beforeDelete` collects the ids of the records about to die,
 * for `afterDelete` to release in ONE pass.
 *
 * [#6966] It lives on `HookContext.dispatch.scope` — the engine's per-write
 * scratch, one object shared by every dispatch of one caller write across both
 * phases — NOT on the context. This comment used to say "the engine passes the
 * SAME HookContext object to before/after delete"; that has been false for a
 * predicate (`multi: true`) delete since #5574 made the `before*` phase
 * dispatch per row, each row on a freshly built context. The stash died with
 * the row that wrote it, and the guard that decided whether to write one had
 * inverted as well (see the hook below), so this whole path was dead code.
 *
 * Only needed for predicate deletes: a single-id delete's `afterDelete` reads
 * the pre-image's id directly.
 */
const STASH_KEY = '__fileRefDeletedIds';

/**
 * [#6966] Is this dispatch one row of a predicate write's fan-out?
 *
 * Asked of the ENGINE's marker, never inferred from `input.id`. Before #5574 a
 * bulk write dispatched `before*` once with `input.id` present-but-`undefined`,
 * so "no id" was a reliable bulk signal and the guards here were written on it;
 * every per-row context now carries an id, so that inference answers "single
 * write" for every row of a batch. An ABSENT marker reads as `false`, which is
 * the single-write direction these guards already default to.
 */
function perRowDispatch(ctx: any): { index: number; scope: Record<string, unknown> } | null {
  const d = ctx?.dispatch;
  return d?.mode === 'per-row' && d.scope ? { index: d.index, scope: d.scope } : null;
}

/** Engine surface these installers need — duck-typed like the other
 * service-storage seams so tests can fake it. */
export interface FileReferenceEngine {
  registerHook(
    event: string,
    handler: (ctx: any) => void | Promise<void>,
    options?: { object?: string | string[]; packageId?: string; priority?: number; settledRollUps?: boolean },
  ): void;
  getObject(name: string): any | undefined;
  /** The schema registry, for an object's packaged base ({@link translatedFieldLabels}). Optional: without it the catalog names every field. */
  readonly registry?: unknown;
  find(object: string, options: Record<string, unknown>): Promise<Array<Record<string, unknown>>>;
  findOne(object: string, options: Record<string, unknown>): Promise<Record<string, unknown> | null>;
  insert(object: string, data: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
  update(object: string, data: Record<string, unknown>, options: Record<string, unknown>): Promise<unknown>;
  /** Memoized read of this deployment's `adr-0104-file-references` migration
   * flag (#3617) — the gate on tombstoning released files. Optional: an
   * engine without it (an older engine, a test fake) reads as "not verified",
   * so release stays tombstone-free. Fail closed, never open. */
  isFileReferencesMigrationVerified?(): Promise<boolean>;
}

export interface FileReferenceLogger {
  info(msg: string, meta?: unknown): void;
  warn(msg: string, meta?: unknown): void;
  debug?(msg: string, meta?: unknown): void;
}

/** Raised when a file id must be copied to preserve exclusive ownership but
 * the copy fails. The write is failed rather than completed, because a field
 * pointing at bytes it does not own is precisely the state the ownership
 * model exists to make impossible — and the state a later reap would act on. */
export class FileReferenceCopyError extends Error {
  readonly code = 'ERR_FILE_REFERENCE_COPY';
  constructor(fileId: string, cause: unknown) {
    super(
      `Cannot copy file '${fileId}' for a second field reference — ` +
        `refusing the write rather than storing a reference the record does not own ` +
        `(${(cause as Error)?.message ?? cause})`,
    );
  }
}

/** The media-field declaration a {@link FileConstraintError} names as violated. */
export type FileConstraint = 'accept' | 'maxSize';

/**
 * Raised when a referenced file violates its field's declared `accept` /
 * `maxSize`. Fails the write: a stored value that breaks its own field's
 * declaration is the "declared but not enforced" state ADR-0104 removes.
 *
 * ADR-0112 envelope, the same shape as {@link FileFieldBulkWriteError} below:
 * a registered `code` plus a 4xx `status`, so the REST layer's declared-status
 * passthrough answers `400 ERR_FILE_CONSTRAINT` with this message instead of
 * the bare error falling through to the sanitised `500 INTERNAL_ERROR` with
 * the sentence withheld. `400` because the verdict is about the file the
 * CALLER chose — wrong type, too large — and the remedy is the caller's: pick
 * a file the field's declaration permits.
 *
 * `field` and `constraint` carry the two named subjects as members for
 * in-process callers. On the HTTP wire the passthrough forwards `status`, the
 * registered `code` and the bounded message, so there the message is what
 * names both — keep it naming the field and the constraint.
 */
export class FileConstraintError extends Error {
  readonly code = 'ERR_FILE_CONSTRAINT';
  readonly status = 400;
  readonly field: string;
  readonly constraint: FileConstraint;
  constructor(field: string, constraint: FileConstraint, message: string) {
    super(message);
    this.field = field;
    this.constraint = constraint;
  }
}

/**
 * [#7102] Raised when a predicate (`multi: true`) update writes a file id into
 * a file-class field. See the module header for why no hook branch can honour
 * exclusive ownership for that write; this is the refusal that keeps the
 * invariant true rather than aspirational.
 *
 * ADR-0112 envelope: a registered `code` plus a 4xx `status`, so the REST
 * layer answers `400 FILE_FIELD_BULK_WRITE_REFUSED` instead of promoting a
 * bare `Error` to a 500. `400` because the refusal is a verdict about what the
 * CALLER asked for — the write is expressible and permitted, it just cannot be
 * expressed as one payload — and the remedy is the caller's: issue the update
 * per record.
 */
export class FileFieldBulkWriteError extends Error {
  readonly code = 'FILE_FIELD_BULK_WRITE_REFUSED';
  readonly status = 400;
  readonly object: string;
  readonly fields: readonly string[];
  constructor(object: string, fields: readonly string[]) {
    super(
      `Refusing a multi-record update that writes a file id into ` +
        `${fields.map((f) => `'${object}.${f}'`).join(', ')}: one payload writes one id to ` +
        `every matched record, and a file is owned by at most one record's field ` +
        `(ADR-0104 D3 exclusive ownership). Update each record separately, so each ` +
        `one gets a file it owns.`,
    );
    this.object = object;
    this.fields = [...fields];
  }
}

function asIdList(id: unknown): Array<string | number> | null {
  if (typeof id === 'string' || typeof id === 'number') return [id];
  if (id && typeof id === 'object' && Array.isArray((id as any).$in)) {
    return (id as any).$in.filter((v: unknown) => typeof v === 'string' || typeof v === 'number');
  }
  return null;
}

/** `value` as a row, or `undefined`. */
function rowOf(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

/** File-class field names on an object, or `[]`. */
function fileFieldsOf(engine: FileReferenceEngine, objectName: string): string[] {
  const schema: any = engine.getObject(objectName);
  if (!schema?.fields) return [];
  return Object.entries(schema.fields)
    .filter(([, def]: [string, any]) => def && FILE_REFERENCE_TYPES.has(def.type))
    .map(([name]) => name);
}

/** One field's definition, or undefined. */
function fieldDefOf(engine: FileReferenceEngine, objectName: string, field: string): any {
  return (engine.getObject(objectName) as any)?.fields?.[field];
}

/**
 * Does `mime` satisfy one `accept` entry? Accepts the same vocabulary the file
 * picker does: an exact MIME type, a `type/*` wildcard, or a `.ext` suffix
 * (matched against the file NAME, since a browser-supplied extension is what
 * the author is describing).
 */
function matchesAcceptEntry(entry: string, mime: string, name: string): boolean {
  const e = entry.trim().toLowerCase();
  if (!e) return false;
  if (e === '*' || e === '*/*') return true;
  if (e.startsWith('.')) return name.toLowerCase().endsWith(e);
  if (e.endsWith('/*')) return mime.startsWith(e.slice(0, -1));
  return mime === e;
}

/**
 * Enforce a media field's declared `accept` / `maxSize` against the file the
 * record is about to reference.
 *
 * The upload widget checks both before uploading, but that check is a
 * convenience rather than a control — any caller talking to the API directly
 * bypasses it. Now that the platform owns the file, `sys_file` carries the
 * authoritative MIME type and byte size, so the constraint can be re-checked
 * where it actually binds. Throws {@link FileConstraintError}, failing the
 * write, because a stored value violating its own field's declaration is
 * exactly the "declared but not enforced" state ADR-0104 exists to remove.
 *
 * Only checks what the file actually reports: a `sys_file` row with no
 * `mime_type` cannot fail an `accept` test, and one with no `size` cannot fail
 * `maxSize`. Missing metadata is not evidence of a violation.
 */
export function assertFileConstraints(
  fieldDef: any,
  field: string,
  file: Record<string, unknown>,
): void {
  const accept: unknown = fieldDef?.accept;
  const maxSize: unknown = fieldDef?.maxSize;

  if (typeof maxSize === 'number' && maxSize > 0 && typeof file.size === 'number') {
    if (file.size > maxSize) {
      throw new FileConstraintError(
        field,
        'maxSize',
        `File exceeds the maximum size declared for '${field}' ` +
          `(${file.size} bytes > ${maxSize} bytes)`,
      );
    }
  }

  if (Array.isArray(accept) && accept.length > 0) {
    const mime = typeof file.mime_type === 'string' ? file.mime_type.toLowerCase() : '';
    const name = typeof file.name === 'string' ? file.name : '';
    const hasExtension = name.includes('.');

    // An entry can only be judged against metadata the file actually reports:
    // a MIME entry needs a recorded MIME type, an extension entry needs a name
    // carrying an extension. Entries that cannot be evaluated are not failures
    // — rejecting on them would turn "we don't know" into "not permitted".
    const testable = accept.filter((e): e is string => {
      if (typeof e !== 'string' || !e.trim()) return false;
      return e.trim().startsWith('.') ? hasExtension : !!mime;
    });
    if (testable.length === 0) return;

    if (!testable.some((e) => matchesAcceptEntry(e, mime, name))) {
      throw new FileConstraintError(
        field,
        'accept',
        `File type '${mime || name}' is not permitted by the accept list declared for ` +
          `'${field}' (${accept.join(', ')})`,
      );
    }
  }
}

/** The id tokens a field value carries (a `multiple: true` field holds an
 * array). Inline blobs and URL-shaped strings yield nothing. */
function idTokensIn(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((v) => isFileIdToken(v)) as string[];
  return isFileIdToken(value) ? [value] : [];
}

/** Are `tokens` exactly the ids in `held`? */
function sameTokens(held: ReadonlySet<string>, tokens: readonly string[]): boolean {
  const other = new Set(tokens);
  return other.size === held.size && [...other].every((token) => held.has(token));
}

/** Does `row`'s recorded owner name exactly this slot? */
function isSameSlot(
  row: Record<string, unknown>,
  object: string,
  recordId: string,
  field: string,
): boolean {
  return (
    row.ref_object === object && String(row.ref_id) === String(recordId) && row.ref_field === field
  );
}

/**
 * Is this module live for `objectName`? Guards every entry point:
 *  - `sys_file` itself is excluded so the module's own bookkeeping writes
 *    cannot re-enter it,
 *  - a kernel without the storage objects registered stays inert,
 *  - an object with no file-class fields — nearly all of them — exits here.
 */
function activeFileFields(engine: FileReferenceEngine, objectName: string): string[] {
  if (objectName === 'sys_file') return [];
  if (!engine.getObject('sys_file')) return [];
  return fileFieldsOf(engine, objectName);
}

/**
 * Copy a file's bytes into a brand-new `sys_file`, returning the new id.
 *
 * Reached only when a record writes an id already owned by a different field
 * slot. Uses `download` + `upload` from the {@link IStorageService} contract;
 * an adapter with a native server-side copy (S3 `CopyObject`) can shortcut
 * this later without changing the caller.
 */
async function copyOwnedFile(
  engine: FileReferenceEngine,
  storage: IStorageService,
  src: Record<string, unknown>,
  organizationId: string | null,
): Promise<string> {
  const srcKey = typeof src.key === 'string' ? src.key : '';
  if (!srcKey) throw new Error('source file has no storage key');

  const bytes = await storage.download(srcKey);
  const newId = randomUUID();
  const name = typeof src.name === 'string' && src.name ? src.name : newId;
  // A field's copy is a field file: a source an attachment holds lends its
  // bytes, never its `attachments` scope, which says `sys_attachment` governs
  // the file.
  const scope = typeof src.scope === 'string' && src.scope && src.scope !== 'attachments' ? src.scope : 'user';
  const newKey = buildKey(scope, newId, name);

  await storage.upload(newKey, bytes, {
    contentType: typeof src.mime_type === 'string' ? src.mime_type : undefined,
    acl: typeof src.acl === 'string' ? (src.acl as any) : undefined,
  } as any);

  const now = new Date().toISOString();
  // Ownership columns are deliberately left NULL — the after-hook claims the
  // copy for the slot that triggered it, on the same path as any other file.
  //
  // [#13547] The TENANT column is not one of them, and the after-hook does not
  // claim it: `claimFile` patches `ref_object` / `ref_id` / `ref_field` (and
  // `status` / `deleted_at` on a revive) and never names `organization_id`.
  // So the acting organization has to be threaded HERE, on the insert, which
  // is the only point that can still stamp it.
  await engine.insert(
    'sys_file',
    {
      id: newId,
      key: newKey,
      name,
      mime_type: src.mime_type ?? null,
      size: src.size ?? null,
      scope,
      bucket: src.bucket ?? null,
      acl: src.acl ?? null,
      status: 'committed',
      etag: null,
      owner_id: src.owner_id ?? null,
      created_at: now,
      updated_at: now,
    },
    { context: systemWriteContext(organizationId) },
  );
  return newId;
}

/**
 * Rewrite, in place, any id in `data` that is already owned by a different
 * slot so it points at a fresh copy instead, and enforce each referenced
 * file's declared `accept` / `maxSize` on the way past. Runs in the BEFORE
 * hooks, where mutating `input.data` is what the driver goes on to persist —
 * so the record never transiently holds a reference it does not own, and never
 * persists one that violates its field's declaration.
 *
 * The constraint check rides here because this pass already loads every
 * referenced `sys_file` row; enforcing it anywhere else would mean a second
 * read of the same rows.
 *
 * `recordId` is null on insert: a new record can never be the current owner,
 * so every already-owned id is copied. [#25692] `caller` is the write's caller
 * ({@link referencingCallerOf}). [#26043] Every file the write names is judged
 * for that caller before any is copied or held to its field's declaration,
 * and a field naming one it may not read refuses the whole write. [#26479] So
 * does a field naming one whose upload never completed.
 */
async function applyCopyOnClaim(
  engine: FileReferenceEngine,
  getStorage: () => IStorageService | null | undefined,
  logger: FileReferenceLogger,
  object: string,
  recordId: string | null,
  data: Record<string, unknown>,
  fileFields: string[],
  organizationId: string | null,
  caller: ExecutionContext | null,
  authorizeRead: FileReferenceReadAuthorizer | undefined,
  minted: Set<string> | null,
): Promise<void> {
  // [#26043] Judge every file the write names first, so a refused field fails
  // the write before any bytes are copied for another one.
  const named: Array<{ field: string; value: unknown; rows: Array<[string, Record<string, unknown>]> }> = [];
  const refused: FileFieldRefusal[] = [];
  for (const field of fileFields) {
    if (!(field in data)) continue;
    const value = data[field];
    const tokens = idTokensIn(value);
    if (tokens.length === 0) continue;

    const rows: Array<[string, Record<string, unknown>]> = [];
    const incomplete: string[] = [];
    let fieldRefused = false;
    let boundRefusal: FileFieldRefusal | null = null;
    for (const token of [...new Set(tokens)]) {
      const found = await findReferenceableFile(engine, token, organizationId, caller, authorizeRead);
      // [#26043] A file this write's caller may not read, or one the acting
      // organization cannot see: the field is refused.
      if (found === 'refused') {
        fieldRefused = true;
        break;
      }
      // Unknown id, and no caller to judge: not a file this platform manages
      // (external/legacy value), or not one the acting organization can reach
      // (`systemReadContext`). Left verbatim — the read resolver ignores it
      // for the same reason.
      if (!found) continue;
      const held = recordId !== null && isSameSlot(found, object, recordId, field);
      // [#32686] A file uploaded before its record exists goes only into the
      // slot it was uploaded for, by its uploader's write, in time — asked
      // after the read check, so a file the caller may not read is refused
      // with that check's words above. Another writer is answered in the same
      // words, so the refusal says nothing about whose upload it is.
      const bound = preRecordReferenceRefusal(found, { object, field, heldHere: held }, writerUserIdOf(caller), Date.now());
      if (bound?.kind === 'not_yours') {
        fieldRefused = true;
        break;
      }
      if (bound) {
        boundRefusal = refusePreRecordFile(engine, object, field, token, bound);
        break;
      }
      // [#26479] A file the caller may read, whose upload never completed —
      // unless this slot already holds it (an update rewriting the value it
      // has), which claims nothing.
      if (caller && !held && !isCompletedUpload(found)) incomplete.push(token);
      else rows.push([token, found]);
    }
    if (fieldRefused) refused.push(refuseUnreadableFile(engine, object, field));
    else if (boundRefusal) refused.push(boundRefusal);
    else if (incomplete.length > 0) refused.push(refuseIncompleteUpload(engine, object, field, incomplete));
    else if (rows.length > 0) named.push({ field, value, rows });
  }
  assertNoFileFieldRefused(refused);

  // [#33125] Unclaimed files this write names that carry the reclaim stamp of
  // an upload made before its record. Cleared once every field has passed,
  // before the driver writes, so a file a record names never stays a sweep
  // candidate even if the claim after the write fails. A write refused after
  // this point leaves the file unstamped: kept, never lost.
  const stamped: string[] = [];
  for (const { field, value, rows } of named) {
    const replacements = new Map<string, string>();
    for (const [token, row] of rows) {
      // The file is real, this caller may read it, and it is about to be
      // referenced by this field, so its declared constraints bind now —
      // before ownership, before any copy, and [#25692] never ahead of the
      // read check above.
      assertFileConstraints(fieldDefOf(engine, object, field), field, row);

      // Unclaimed: the after-hook will claim it for this slot. Nothing to copy.
      // A file an attachment holds is not unclaimed: it keeps that holder, and
      // the field gets its own copy below, as for a file another field owns.
      if (row.ref_id == null && !(await isHeldByAttachment(engine, token))) {
        if (isReclaimStampedUpload(row)) stamped.push(token);
        continue;
      }
      // Already ours (an update rewriting the same value) — no-op.
      // `recordId` is null on insert, where a brand-new record can never be
      // the current owner — so there, every already-owned id is a copy.
      if (recordId !== null && isSameSlot(row, object, recordId, field)) continue;

      const storage = getStorage();
      if (!storage) {
        // No storage service wired (bare kernel). Copying is impossible, so
        // ownership cannot be maintained for this value — but failing user
        // writes on a kernel that cannot have served an upload in the first
        // place would be worse. Leave the value; `claimFile` refuses to steal,
        // so the original owner is never disturbed.
        logger.warn(
          `[storage] file reference: no storage service — cannot copy already-owned file ${token} ` +
            `for ${object}.${field}; the value is kept but this record will not own it`,
        );
        continue;
      }
      try {
        const copyId = await copyOwnedFile(engine, storage, row, organizationId);
        minted?.add(copyId);
        replacements.set(token, copyId);
        logger.debug?.(
          `[storage] file reference: copied ${token} for ${object}.${field} (exclusive ownership)`,
        );
      } catch (err) {
        throw new FileReferenceCopyError(token, err);
      }
    }

    if (replacements.size === 0) continue;
    data[field] = Array.isArray(value)
      ? value.map((v) => (typeof v === 'string' && replacements.has(v) ? replacements.get(v)! : v))
      : (replacements.get(value as string) ?? value);
  }
  for (const id of new Set(stamped)) {
    await engine.update('sys_file', { id, deleted_at: null }, { context: { ...SYSTEM_CTX } });
  }
}

/**
 * Record that `fileId` is owned by `object`/`recordId`/`field`.
 *
 * NEVER steals: a file already owned by a different slot, or held by an
 * attachment ({@link isHeldByAttachment}), is left alone and logged. Reaching that branch means copy-on-claim could not run (no storage
 * service), and the safe outcome is that the original owner keeps the file —
 * a second record pointing at bytes it does not own is visible to
 * `verify-references`, whereas a silently transferred owner would not be.
 *
 * The file is looked up as copy-on-claim looked it up before the write
 * ({@link findReferenceableFile}): as the acting organization reaches it and,
 * [#25692] when the write has a caller, as that caller may read it. A file
 * outside either is not claimed.
 */
async function claimFile(
  engine: FileReferenceEngine,
  logger: FileReferenceLogger,
  fileId: string,
  object: string,
  recordId: string,
  field: string,
  organizationId: string | null,
  caller: ExecutionContext | null,
  authorizeRead: FileReferenceReadAuthorizer | undefined,
): Promise<void> {
  const row = await findReferenceableFile(engine, fileId, organizationId, caller, authorizeRead);
  // Not a platform-managed file this write may reference — nothing to own.
  // [#26043] Copy-on-claim refused such a write before it ran; a claim that
  // finds one now still takes nothing.
  if (!row || row === 'refused') return;
  if (row.ref_id != null && !isSameSlot(row, object, recordId, field)) {
    logger.warn(
      `[storage] file reference: ${fileId} is already owned by ` +
        `${row.ref_object}/${row.ref_id}.${row.ref_field} — not transferring it to ${object}/${recordId}.${field}`,
    );
    return;
  }
  // A file an attachment holds keeps that holder: a field never takes it.
  // Copy-on-claim gave the field its own copy before the write; reaching
  // here means it could not (no storage service), and the value is kept
  // without being owned, as for a file another field owns.
  if (row.ref_id == null && (await isHeldByAttachment(engine, fileId))) {
    logger.warn(
      `[storage] file reference: ${fileId} is held by an attachment — not transferring it to ${object}/${recordId}.${field}`,
    );
    return;
  }

  const patch: Record<string, unknown> = {
    id: fileId,
    ref_object: object,
    ref_id: String(recordId),
    ref_field: field,
  };
  // A file re-referenced within its grace window comes back to life, mirroring
  // the attachment re-attach path.
  if (row.status === 'deleted') {
    patch.status = 'committed';
    patch.deleted_at = null;
  }
  // [#33125] A file uploaded before its record, taken by the record it was
  // uploaded for: the reclaim stamp goes with the claim.
  if (isReclaimStampedUpload(row)) patch.deleted_at = null;
  // [#26046] The claiming record's rule replaces the one the file kept from
  // the record that let it go.
  if (row.released_ref_object != null || row.released_ref_id != null) {
    patch.released_ref_object = null;
    patch.released_ref_id = null;
  }
  await engine.update('sys_file', patch, { context: { ...SYSTEM_CTX } });
}

/**
 * May a released file enter collection on this deployment? True only when the
 * engine attests the file-as-reference migration verified (#3617). Every way
 * of not knowing — no such engine method, a read failure — answers false and
 * keeps release tombstone-free: absent evidence is not permission. The engine
 * memoizes the underlying flag read (one query per process; a flag recorded
 * by a separate `os migrate` process is picked up on restart or via
 * `invalidateDataMigrationFlags()`).
 */
async function collectionOpen(engine: FileReferenceEngine): Promise<boolean> {
  if (typeof engine.isFileReferencesMigrationVerified !== 'function') return false;
  try {
    return (await engine.isFileReferencesMigrationVerified()) === true;
  } catch {
    return false;
  }
}

/**
 * Give up ownership of `rows` — the single seam through which a field-owned
 * file becomes unreferenced.
 *
 * On a deployment that has verified its file-as-reference migration
 * (`os migrate files-to-references --apply`, #3617), a released committed
 * file is also tombstoned — `status='deleted'` + `deleted_at` — which starts
 * the `sys_file` lifecycle's declared grace window and, at its end, hands the
 * row to the reap guard. That guard's sweep-time re-verify covers the
 * ownership columns for exactly this lineage, and the two halves shipped in
 * the same change (#3459 PR-5b) deliberately: tombstoning released files
 * while the guard still re-verified only `sys_attachment` — always empty for
 * a field file — would turn every release into a guaranteed byte delete
 * rather than a risky one. Do not separate them.
 *
 * On a deployment that has NOT verified (or where the engine cannot say),
 * this only clears the ownership columns and the file stays exactly as
 * retained as it was. A release the memoized flag read lets through after a
 * recorded regression still cannot delete anything: the guard re-reads the
 * flag fresh at sweep time and vetoes while the gate is closed.
 *
 * Only a `committed` file is tombstoned: `pending` rows already carry their
 * own never-completed reap policy, and re-tombstoning a `deleted` row would
 * reset its grace clock.
 *
 * [#26046] Every release keeps the record that let the file go
 * (`released_ref_object` / `released_ref_id`), whether or not it tombstones:
 * the file is read by that record's rule until a writer who may read it
 * claims it again ({@link claimFile} clears them), or it is collected. Without
 * them a released file would read as one no record ever held, whose rule is
 * the organization's, which is weaker than the record's was.
 */
export async function releaseOwnership(
  engine: FileReferenceEngine,
  logger: FileReferenceLogger,
  rows: Array<Record<string, unknown>>,
): Promise<void> {
  if (rows.length === 0) return;
  const collect = await collectionOpen(engine);
  for (const row of rows) {
    const id = row?.id;
    if (id == null) continue;
    const tombstone = collect && row.status === 'committed';
    try {
      const patch: Record<string, unknown> = {
        id,
        ref_object: null,
        ref_id: null,
        ref_field: null,
        released_ref_object: row.ref_object ?? null,
        released_ref_id: row.ref_id ?? null,
      };
      if (tombstone) {
        patch.status = 'deleted';
        patch.deleted_at = new Date().toISOString();
      }
      await engine.update('sys_file', patch, { context: { ...SYSTEM_CTX } });
      logger.debug?.(
        `[storage] file reference: released ownership of sys_file ${String(id)}` +
          (tombstone ? ' (tombstoned — grace window started)' : ''),
      );
    } catch (err) {
      // Bookkeeping must never break a user's write. A missed release only
      // means the file stays owned — it lingers rather than being collected,
      // which is the safe direction.
      logger.warn(
        `[storage] file reference: failed to release sys_file ${String(id)} ` +
          `(${(err as Error)?.message ?? err})`,
      );
    }
  }
}

/** Files currently owned by a specific slot. */
export async function ownedBySlot(
  engine: FileReferenceEngine,
  object: string,
  recordId: string,
  field: string,
): Promise<Array<Record<string, unknown>>> {
  return (
    (await engine.find('sys_file', {
      where: { ref_object: object, ref_id: String(recordId), ref_field: field },
      limit: RELEASE_BATCH_LIMIT,
      context: { ...SYSTEM_CTX },
    })) ?? []
  );
}

/**
 * Install the ownership hooks. Global (no object filter): any object may
 * declare a file-class field, and {@link activeFileFields} exits immediately
 * for those that do not.
 *
 * [#25692] `authorizeRead` is the download door's read verdict, bound by the
 * storage plugin: with it, a write references only a file its caller may read
 * (see the module header). Absent — a bare kernel, a test of the bookkeeping
 * alone — no caller is asked, which is also where the door itself binds no
 * gate and serves every file.
 *
 * [#41444] `getI18n` is the i18n service, read per refusal, for the field
 * label the anonymous-write refusal names in the caller's language and the
 * deployment's override of its sentence. Absent, or holding no translation:
 * the label as the field declares it, in the catalog's sentence.
 */
export function installFileReferenceHooks(
  engine: FileReferenceEngine,
  getStorage: () => IStorageService | null | undefined,
  logger: FileReferenceLogger,
  authorizeRead?: FileReferenceReadAuthorizer,
  getI18n?: FileReferenceLabelI18nResolver,
): void {
  const logI18nFault = refusalI18nFaultLog(logger);
  // ── beforeInsert / beforeUpdate: copy-on-claim ────────────────────
  // Runs before the driver write so the persisted value is already the id
  // this record will own.
  engine.registerHook(
    'beforeInsert',
    async (ctx: any) => {
      const object: string = ctx?.object;
      const data = ctx?.input?.data;
      if (!object || !data || typeof data !== 'object') return;
      const fileFields = activeFileFields(engine, object);
      if (fileFields.length === 0) return;
      const caller = referencingCallerOf(ctx);
      assertAnonymousWriteCarriesNoFile(engine, object, data, fileFields, caller, getI18n, logI18nFault);
      await applyCopyOnClaim(
        engine, getStorage, logger, object, null, data, fileFields,
        actingOrganizationOf(ctx), caller, authorizeRead, mintedCopiesFor(ctx),
      );
    },
    { packageId: PACKAGE_ID },
  );

  engine.registerHook(
    'beforeUpdate',
    async (ctx: any) => {
      const object: string = ctx?.object;
      const data = ctx?.input?.data;
      if (!object || !data || typeof data !== 'object') return;
      const fileFields = activeFileFields(engine, object);
      if (fileFields.length === 0) return;
      // [#25694] Before the predicate refusal below: an anonymous write is
      // refused for what it carries, whichever shape the write takes.
      const caller = referencingCallerOf(ctx);
      assertAnonymousWriteCarriesNoFile(engine, object, data, fileFields, caller, getI18n, logI18nFault);
      // [#6966] "Is this a multi-update?" is the engine's marker, not the shape
      // of `input.id`. A per-row context names ITS row, so the old
      // `ids.length === 1` test answered "single update" on every row of a
      // batch — and then ran N times over ONE batch-scoped payload, aiming a
      // row-conditioned rewrite at a shared SET clause, which ADR-0058
      // Addendum II D3 names as out of contract. Both halves are fixed by
      // asking the right question once: rows after the first have nothing left
      // to do, because the payload they would inspect is the same object the
      // first row already reconciled.
      const perRow = perRowDispatch(ctx);

      // [#7102] The refusal. This hook is the last point that can see BOTH the
      // predicate nature of the write (the engine's marker) and the payload,
      // before `driver.updateMany` puts one `SET` clause across N rows — and a
      // throw here propagates: `dispatchPerRowBeforeHooks` runs outside
      // `update()`'s try block, so the ADR-0112 envelope reaches the caller
      // intact and nothing is written. It fires on the FIRST row, so the
      // remaining N−1 dispatches never happen either.
      //
      // The condition is `isFileIdToken`, the same single arbiter copy-on-claim
      // and the read resolver ask — so the refusal covers exactly the writes
      // this module would otherwise have to own, and nothing else. A bulk
      // clear, a legacy inline blob and an external URL all own nothing and
      // pass; see the module header.
      if (perRow) {
        const written = fileFields.filter(
          (field) => field in data && idTokensIn(data[field]).length > 0,
        );
        if (written.length > 0) throw new FileFieldBulkWriteError(object, written);
      }

      if (perRow && perRow.index !== 0) return;
      const ids = perRow ? null : asIdList(ctx?.input?.id);
      const recordId = ids && ids.length === 1 ? String(ids[0]) : null;
      // [#7102] On a per-row dispatch this call is now provably a no-op, and
      // deliberately left in place rather than branched around: copy-on-claim
      // only ever acts on an id token, and the refusal above has just
      // established the payload holds none. Keeping one unconditional
      // copy-on-claim pass is what makes "the before hook always reconciles the
      // payload it is given" a property of this handler instead of a case
      // analysis a later edit has to re-derive.
      await applyCopyOnClaim(
        engine, getStorage, logger, object, recordId, data, fileFields,
        actingOrganizationOf(ctx), caller, authorizeRead, mintedCopiesFor(ctx),
      );
    },
    // [#46908] It acts on file fields alone, and a recompute of a roll-up writes none.
    { packageId: PACKAGE_ID, settledRollUps: true },
  );

  // ── afterInsert: claim ────────────────────────────────────────────
  // The three `after*` handlers act on the record as stored (`storedHookRow`),
  // whatever an app's hook put into the write's answer or its `ctx.input`.
  engine.registerHook(
    'afterInsert',
    async (ctx: any) => {
      const object: string = ctx?.object;
      if (!object) return;
      const fileFields = activeFileFields(engine, object);
      if (fileFields.length === 0) return;
      const row = rowOf(storedHookRow(ctx).result);
      const recordId = row?.id;
      if (!row || recordId == null) return;
      const organizationId = actingOrganizationOf(ctx);
      const caller = referencingCallerOf(ctx);
      for (const field of fileFields) {
        for (const token of [...new Set(idTokensIn(row[field]))]) {
          try {
            await claimFile(
              engine, logger, token, object, String(recordId), field, organizationId,
              claimingCallerOf(ctx, token, caller), authorizeRead,
            );
          } catch (err) {
            logger.warn(
              `[storage] file reference: failed to claim ${token} for ${object}/${String(recordId)}.${field} ` +
                `(${(err as Error)?.message ?? err})`,
            );
          }
        }
      }
    },
    { packageId: PACKAGE_ID },
  );

  // ── afterUpdate: release what left the slot, claim what arrived ───
  engine.registerHook(
    'afterUpdate',
    async (ctx: any) => {
      const object: string = ctx?.object;
      if (!object) return;
      const fileFields = activeFileFields(engine, object);
      if (fileFields.length === 0) return;
      const stored = storedHookRow(ctx);
      const row = rowOf(stored.result);
      const previous = rowOf(stored.previous);
      const data = rowOf(ctx?.input?.data);
      const ids = asIdList(previous?.id ?? row?.id ?? ctx?.input?.id);
      // [#6966] Deliberately NOT switched to the dispatch marker, unlike its
      // `beforeUpdate` twin. This test no longer means what its old comment
      // ("see beforeUpdate — no definite owner") said — since #5038 a predicate
      // write's `afterUpdate` fires per row with one bound id, so this passes
      // per row instead of skipping — but the reconciliation it now performs is
      // the SAFER of the two outcomes, and restoring the skip would regress:
      // the first row claims the copy `beforeUpdate` made, later rows leave it
      // alone (`claimFile` never steals, it warns), whereas skipping would
      // leave that copy owned by NOBODY while N records still reference it —
      // exactly the unreferenced-but-referenced state the sweep may collect.
      //
      // [#7102] The defect that comment named — a predicate update giving N
      // records one file id, so N−1 reference bytes they do not own whichever
      // branch is taken — is CLOSED, and not here: it is refused in
      // `beforeUpdate`, before the driver write, so no such payload reaches
      // this hook any more. What a predicate write can still deliver is a bulk
      // CLEAR or a bulk write of a non-token value, and reconciling THOSE per
      // row is exactly right — each row releases the file its own slot owned.
      // Which is why this test stays as it is: it is what lets a per-row
      // dispatch through to that release, and the `claimFile` half it also
      // permits is now unreachable on the predicate path.
      if (!ids || ids.length !== 1) return;
      const recordId = String(ids[0]);
      const organizationId = actingOrganizationOf(ctx);
      const caller = referencingCallerOf(ctx);

      for (const field of fileFields) {
        // Only a field the write actually TOUCHED can have changed ownership;
        // a PATCH that omits the field leaves its file alone. A hook may have
        // taken the field off the payload since: the two stored sides still
        // tell. The value is the stored one, and the payload's where the
        // answer has no such column (or there is none).
        const inRow = row !== undefined && field in row;
        const named = data !== undefined && field in data;
        const incoming = new Set(idTokensIn(inRow ? row[field] : data?.[field]));
        if (!named && !(inRow && previous && !sameTokens(incoming, idTokensIn(previous[field])))) continue;
        try {
          const current = await ownedBySlot(engine, object, recordId, field);
          const stale = current.filter((r) => !incoming.has(String(r.id)));
          await releaseOwnership(engine, logger, stale);
          const held = new Set(current.map((r) => String(r.id)));
          for (const token of incoming) {
            if (held.has(token)) continue; // already ours
            await claimFile(
              engine, logger, token, object, recordId, field, organizationId,
              claimingCallerOf(ctx, token, caller), authorizeRead,
            );
          }
        } catch (err) {
          logger.warn(
            `[storage] file reference: failed to reconcile ${object}/${recordId}.${field} ` +
              `(${(err as Error)?.message ?? err})`,
          );
        }
      }
    },
    // [#46908] It acts on file fields alone, and a recompute of a roll-up writes none.
    { packageId: PACKAGE_ID, settledRollUps: true },
  );

  // ── beforeDelete: collect the batch's ids for a predicate delete ──
  //
  // A delete keyed by id needs nothing here — `afterDelete` reads the pre-image's id.
  //
  // [#6966] A predicate delete used to need a QUERY here: the batch dispatched
  // once with no id, so the only way to learn which rows were about to die was
  // to re-run the caller's `where` before the write landed. It does not any
  // more. The engine has already matched the doomed set and hands it over one
  // row at a time (#5574), so this collects what it is given and issues no
  // query at all.
  //
  // What was here before was dead on every path: its guard was
  // `if (asIdList(ctx?.input?.id)) return;`, and a per-row context HAS an id,
  // so it returned before doing anything — and had it not, the stash it wrote
  // went onto a per-row context the `after` phase never sees.
  engine.registerHook(
    'beforeDelete',
    async (ctx: any) => {
      const object: string = ctx?.object;
      if (!object) return;
      if (activeFileFields(engine, object).length === 0) return;
      const perRow = perRowDispatch(ctx);
      if (!perRow) return; // single-id delete — afterDelete reads it directly
      const rowIds = asIdList(ctx?.input?.id);
      if (!rowIds) return;
      const collected = (perRow.scope[STASH_KEY] ??= []) as Array<string | number>;
      for (const rowId of rowIds) collected.push(rowId);
    },
    { packageId: PACKAGE_ID },
  );

  // ── afterDelete: release everything the dead records owned ────────
  // Keyed off the ownership index, so the deleted records' field values never
  // have to be read back (they are already gone).
  engine.registerHook(
    'afterDelete',
    async (ctx: any) => {
      const object: string = ctx?.object;
      if (!object) return;
      if (activeFileFields(engine, object).length === 0) return;
      // [#6966] One release pass per WRITE, not per row. A predicate delete
      // fires this per matched row (#5038); releasing on each of them meant N
      // `sys_file` queries of one id apiece, where the whole batch fits in one
      // `$in`. The first row's dispatch does the work for all of them, because
      // by then `beforeDelete` has collected every id onto the shared scope.
      //
      // The fallback is not decoration: it covers a per-row dispatch whose
      // `beforeDelete` never ran (this object gained file fields between the
      // two phases is impossible, but a directly-invoked handler in a test has
      // no `before` half) and it keeps the answer per row rather than empty.
      const perRow = perRowDispatch(ctx);
      if (perRow && perRow.index !== 0) return;
      const collected = perRow && Array.isArray(perRow.scope[STASH_KEY])
        ? (perRow.scope[STASH_KEY] as Array<string | number>)
        : null;
      const ids = (collected?.length ? collected : null)
        ?? asIdList(rowOf(storedHookRow(ctx).previous)?.id ?? ctx?.input?.id);
      if (!ids || ids.length === 0) return;
      try {
        const owned = await engine.find('sys_file', {
          where: { ref_object: object, ref_id: { $in: ids.map((id) => String(id)) } },
          limit: RELEASE_BATCH_LIMIT,
          context: { ...SYSTEM_CTX },
        });
        if (owned?.length) await releaseOwnership(engine, logger, owned);
      } catch (err) {
        logger.warn(
          `[storage] file reference: failed to release files owned by deleted ${object} records ` +
            `(${(err as Error)?.message ?? err})`,
        );
      }
    },
    { packageId: PACKAGE_ID },
  );
}
