// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { randomUUID } from 'node:crypto';
import type { IHttpServer, IHttpRequest, IHttpResponse, IStorageService, RouteHandler } from '@objectstack/spec/contracts';
import type { ErrorCode, RegisteredErrorCode, StandardErrorCode } from '@objectstack/spec/api';
// [#22470] The ONE upload-scope list — the upload requests' `scope` and the
// `sys_file.scope` select read it too. A value import: the doors ask it.
// [#27549] The chunked-upload init door parses its whole body with the
// declared request schema, so declared is enforced.
import { InitiateChunkedUploadRequestSchema, UploadScopeSchema } from '@objectstack/spec/api';
// The declared envelope is written in ONE place for the whole platform (#3973).
// [#23174] A catch-all 5xx answers through `sendServerFault`: the route's
// generic text on the wire, the caught error with its stack in the fault log.
import { sendOk, sendError, sendServerFault } from '@objectstack/types';
// The commit door's attach arm relays the attach verb's declared refusals as
// the print door relays its service's: the producer's code and status.
import { declaredRefusalMessage, demotedDeclaredCode, noActiveOrganizationRefusal, resolveThrownHttpError } from '@objectstack/types';
// [#32712] The upload-link `PUT` relays a refusal for a person: the producer's
// own code prefix off its text, the `/api/v1/data` door's rule, and a text the
// producer marked for the user kept verbatim.
import { declaredUserMessage, withoutDeclaredCodePrefix } from '@objectstack/types';
// [#32712] The request's language, read as every other door reads it.
import { preferredLocaleFromHeader } from '@objectstack/spec/system';
// [#15999] The BRAND predicate, never `instanceof` — this error crosses package
// boundaries and a monorepo resolves the same module through more than one path
// (`src` under vitest aliases, `dist` under the published `exports`), so two
// copies of the class make `instanceof` answer FALSE for a genuine instance.
// See `packages/core/src/security/authz-store-unavailable.ts`.
import { isAuthzStoreUnavailableError, isApiKeyLifecycleRefusalError, extractApiKey } from '@objectstack/core';
// ADR-0069 — the authentication-policy gate's ONE decision, asked at this
// family's door (`registerStorageFamily`), never re-derived here.
import { evaluateAuthGate } from '@objectstack/core';
import type {
  StorageMetadataStore,
  FileRecord,
  UploadSessionRecord,
  StorageWriteContext,
} from './metadata-store.js';
// [#22175] Whether a door's scoped by-id write can reach the row it names —
// the store's own answer, asked before the write. [#22332] And the chunk
// door's conditional progress write.
import { StorageMetadataStoreError, organizationOutOfWriteReach, releasingRecordOf, updateSessionProgressIfUnchanged } from './metadata-store.js';
import type { LocalStorageAdapter } from './local-storage-adapter.js';
// The ONE refusal `verifyToken` throws, recognised by its brand — never by
// reading the message, which once let a genuine fault whose text said
// "expired" answer as a refused token.
import { isStorageTokenRefusal, STORAGE_TOKEN_REFUSAL_MESSAGE } from './local-storage-adapter.js';
// [#22046] The ONE upload ownership rule. Declared in its own module and only
// CALLED here — the three doors below share it rather than each carrying a
// copy of the comparison.
import {
  isFileUploader,
  NOT_UPLOADER_CODE,
  NOT_UPLOADER_MESSAGE,
  NOT_UPLOADER_STATUS,
} from './upload-ownership.js';
// Type only. The PREDICATE is never re-implemented in this file (#10246): it
// arrives through `opts.resolveFileHolder`, which the plugin binds to the reap
// guard's own `findFileHolder`.
import type { FileHolder } from './attachment-lifecycle.js';
import { isInlineContentType, servedBytesHeaders } from './served-bytes-policy.js';
import { buildKey } from './storage-key.js';
// [#23306] Re-exported so the server-side attach verbs, which import it from
// here, lay their keys out exactly as the upload doors do.
export { buildKey };
// [#30892] The upload-link doors: the service verbs they call, the one
// refusal an unusable link gets, and the page a link opens.
import type { UploadLinkDoor, UploadLinkUpload, UploadLinkView } from './record-file-access.js';
import type { StorageUploadKeyCaller } from './upload-key-caller.js';
import { MAX_VERSION_NOTE_LENGTH } from './attachment-new-version.js';
import {
  UPLOAD_LINK_FORM_COUNT_FIELD,
  UPLOAD_LINK_FILE_COUNT_CODE,
  UPLOAD_LINK_FILE_COUNT_STATUS,
  UPLOAD_LINK_FORM_FILE_PREFIX,
  UPLOAD_LINK_FORM_HEADER,
  UPLOAD_LINK_FORM_HEADER_VALUE,
  UPLOAD_LINK_SEGMENT,
  UPLOAD_LINK_UNUSABLE_CODE,
  UPLOAD_LINK_UNUSABLE_MESSAGE,
  UPLOAD_LINK_UNUSABLE_STATUS,
  uploadLinkFileCountMessage,
} from './upload-link-wire.js';
import { sendUnusableUploadLinkPage, sendUploadLinkPage } from './upload-link-page.js';
import { uploadLinkCopy, uploadLinkRefusalText, type UploadLinkCopy } from './upload-link-copy.js';
import { describeConverterUrl, resolvePreviewConverter, type StoragePreviewOptions } from './preview-converter.js';
import { createPreviewDoor, previewRefusal, type PreviewGenerating, type PreviewRefusal, type PreviewTruncation } from './preview-door.js';
import { previewRefusalText } from './preview-copy.js';
// [#46319] The watermarked copy's door: what it marks, what it refuses, and its words.
import {
  incompleteCopyHeader,
  INCOMPLETE_COPY_HEADER,
  markedFormOf,
  refusalOfPreview,
  watermarkedCopyName,
  watermarkedCopyRefusal,
  type WatermarkedCopyRefusal,
  type WatermarkedCopySource,
} from './watermarked-copy.js';
// Which served link is a download, and the ledger row it leaves.
import { declaredPurpose, DOWNLOAD_PURPOSES, type DownloadPurpose, type ServedFileRecorder } from './file-download-record.js';

/**
 * Who a door admitted before the download gate: a signed-in session (or open
 * mode), a request carrying only an API key, or ([#46319]) the signed-in person
 * a watermarked copy names, whom the gate must therefore resolve every time.
 */
type PreviewCaller = 'session' | 'key' | 'person';
// [#22283] The `storage` settings namespace's Limits group — read and resolved
// in ONE module, called per request by the doors below.
// [#23306] The size refusal itself lives there too, beside the limit it
// enforces, because a second door asks it: the server-side attach verb.
import {
  announceUploadBound,
  parseHostMaxUploadMb,
  resolveStorageLimits,
  uploadSizeRefusal,
  UPLOAD_TOO_LARGE_CODE,
  UPLOAD_TOO_LARGE_STATUS,
  type HostMaxUploadMb,
  type ResolvedStorageLimits,
  type StorageLimitsSnapshot,
} from './storage-limits.js';

/**
 * Authorization verdict for an attachments-scope download (#2970 item 2).
 *
 * `'view'` ([#46121]): the caller may read the file and may not take a copy of
 * it, because the organization restricts downloads and they only view the
 * record that holds it. The download doors refuse it
 * `403 FILE_DOWNLOAD_NOT_PERMITTED`; the preview doors show it.
 */
export type FileReadVerdict = 'allow' | 'view' | 'deny' | 'unauthenticated';

/** [#46121] What an admitted caller may have: a link this long, to take away or only to look at. */
interface FileAdmission {
  ttl: number;
  viewOnly: boolean;
}

/** [#46121] The types an `<img>` draws, which the file's own address keeps serving to a person who may only view it. */
const isInlineImage = (file: FileRecord): boolean =>
  isInlineContentType(file.mime_type) && /^image\//i.test(String(file.mime_type));

/**
 * [#46121] The types the Console's preview draws itself from the bytes, and a
 * browser never renders in place: a CSV as a table, an SVG through an `<img>`,
 * which runs no script. A `.csv` counts whatever type it was uploaded under,
 * as it does in the Console.
 */
const isDrawnByConsole = (file: FileRecord): boolean =>
  /^(image\/svg\+xml|(text|application)\/csv|text\/x-csv|text\/comma-separated-values)\s*(;|$)/i.test(String(file.mime_type ?? '')) ||
  /\.csv$/i.test(String(file.name ?? ''));

/**
 * [#22175] The answer the commit and chunked-completion doors give an uploader
 * whose active organization is no longer the one the upload was started in —
 * see `requireStartingOrganization` inside {@link registerStorageRoutes}.
 * [#22218] The chunk door gives it too, and so does the progress door when the
 * session's expiry stamp is due.
 *
 * `409` / `RESOURCE_CONFLICT`, the standard-catalog member HTTP 409 derives
 * (ADR-0112; no storage extension code is registered for this): the request
 * conflicts with where the upload stands, and the caller can resolve it — the
 * same call succeeds once they switch back. Not `403 PERMISSION_DENIED`: that
 * code is the ownership rule's one refusal, and this caller IS the uploader.
 */
const ORGANIZATION_CHANGED_STATUS = 409;
const ORGANIZATION_CHANGED_CODE: StandardErrorCode = 'RESOURCE_CONFLICT';
/**
 * Constant, and naming no organization: it tells the uploader what changed and
 * what finishes the upload. The organization ids go to the operator log only.
 */
const ORGANIZATION_CHANGED_MESSAGE =
  'This upload was started in a different organization than your active one. ' +
  'Switch your active organization back to the one the upload was started in, then finish the upload.';

/**
 * [#22313] The answer the chunked-completion door gives an upload that does
 * not hold the file it declared — a declared chunk it never received, a chunk
 * beyond the declared count, bytes that do not add up to the declared total
 * size — or a request whose parts list names a chunk the upload does not hold,
 * or names it with another eTag. Nothing is assembled and the session stays in
 * flight, so the uploader can send what it lacks and complete again.
 *
 * `409` / `RESOURCE_CONFLICT`, the standard-catalog member HTTP 409 derives
 * (ADR-0112; no storage extension code is registered for this): the request
 * conflicts with where the upload stands, and the caller can resolve it. Not
 * `400`: the request can be well formed and still be refused here, because
 * what is missing is bytes the server does not hold. The `details` carry the
 * chunk indexes, so a client can re-send exactly those.
 *
 * [#24548] The single-shot commit door gives the same answer to a file whose
 * bytes the storage backend does not hold — see {@link heldBytesRefusal}.
 */
const INCOMPLETE_UPLOAD_STATUS = 409;
const INCOMPLETE_UPLOAD_CODE: StandardErrorCode = 'RESOURCE_CONFLICT';

/**
 * [#33027] The chunk door's answer to a chunk sent to an upload that has
 * already completed: the file is committed and the backend multipart is gone,
 * so the chunk would be stored for no file. `409` / `RESOURCE_CONFLICT`, as
 * for an incomplete upload above: the request conflicts with where the upload
 * stands. The remedy is a new upload, so the message names it.
 */
const COMPLETED_SESSION_STATUS = 409;
const COMPLETED_SESSION_CODE: StandardErrorCode = 'RESOURCE_CONFLICT';
const COMPLETED_SESSION_CHUNK_MESSAGE =
  'This chunked upload has already completed and its file is committed, so it takes no more chunks. ' +
  'To send another file, start a new chunked upload.';

/**
 * [#22470] The answer both upload-starting doors (presigned, chunked) give a
 * request naming a scope outside the upload-scope vocabulary — before the size
 * check, before any row is written and before any URL or backend upload is
 * started.
 *
 * The vocabulary is `UploadScopeSchema` (`@objectstack/spec/api`), the one list
 * the upload requests' `scope` and the `sys_file.scope` select read too, and
 * the message names its values read off that enum. Without this gate a value
 * outside it reached the `sys_file` insert, which the data engine refused as an
 * invalid option, and the door answered that caller error as `500 INTERNAL`
 * telling the operator to restore the data engine. The `500` path stays for a
 * real engine fault. An omitted scope is the default `user`, as in the request
 * schemas; an explicit `null` is not a scope and is refused.
 *
 * [#22443] `public` is one such value and its refusal keeps its remedy. The
 * scope never made a file public: since #22431 the download doors judge a file
 * by `acl: 'public_read'`, the attachments scope and field ownership alone, so
 * a `public`-scoped upload was stored as a private file under a name promising
 * what the runtime does not do. ADR-0104 makes `acl: 'public_read'` the one
 * opt-in for anonymous download; the scope is refused rather than enforced,
 * because enforcing it would hand every uploader a second door to anonymity
 * (the triage ruling on #22443). So its message also says where the opt-in
 * lives — on the stored file record, because the upload request carries no
 * `acl` (every upload is stored `acl: 'private'`), so a caller adding one to
 * this request would get a private file again.
 *
 * `400` / `INVALID_REQUEST`: the code these doors already answer a request
 * they cannot take with, registered under this package in the ADR-0112
 * ledger. One gate, one status, one code for every off-vocabulary scope.
 */
const UPLOAD_SCOPE_REFUSED_STATUS = 400;
const UPLOAD_SCOPE_REFUSED_CODE: RegisteredErrorCode = 'INVALID_REQUEST';
const RETIRED_PUBLIC_SCOPE = 'public';

function uploadScopeRefusalMessage(scope: unknown): string {
  const named = typeof scope === 'string' ? `'${scope}'` : String(JSON.stringify(scope));
  const allowed =
    `The upload scopes are ${UploadScopeSchema.options.join(', ')}: name one of them, ` +
    "or omit scope for the default 'user'.";
  if (scope === RETIRED_PUBLIC_SCOPE) {
    return (
      `scope ${named} is not accepted: a storage scope never made a file publicly readable. ${allowed} ` +
      "A file is served without sign-in only when its stored file record carries acl 'public_read' (ADR-0104): " +
      'set it on the stored file record of each file that must be readable before sign-in. The upload request ' +
      'carries no acl: every upload is stored private.'
    );
  }
  return `scope ${named} is not accepted: it is not an upload scope. ${allowed}`;
}

/**
 * [#27413] The presigned door's declared `size`: a whole, non-negative JSON
 * number, the byte count `GetPresignedUrlRequestSchema.size` declares
 * (`int().min(0)`). A string (even a numeric one), `NaN`, an infinity, a
 * negative count or [#27598] a fraction is refused `400` / `INVALID_REQUEST`
 * before the pending `sys_file` row is written — the code the door already
 * answers a request missing its size with. A fraction used to mint a URL and
 * a pending row no upload could complete: the held byte count is whole, so
 * the complete door's size check never matched it. `0` is a legal empty file.
 */
function isDeclaredByteCount(size: unknown): size is number {
  return typeof size === 'number' && Number.isInteger(size) && size >= 0;
}

const PRESIGNED_SIZE_REFUSAL_MESSAGE =
  'size must be the file size in bytes: a non-negative whole number, sent as a JSON number';

/**
 * [#27549] The chunked-upload init door's refusal for a body that does not
 * parse with `InitiateChunkedUploadRequestSchema`: every failing field named
 * with the schema's own words. `totalSize` is a whole number of bytes, at
 * least 1, and `chunkSize` (when sent) a whole number at or above the
 * declared 5 MiB minimum — a smaller one is refused, never clamped up.
 */
function chunkedInitRefusalMessage(issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>): string {
  const named = issues.map((issue) => `${issue.path.map(String).join('.') || '(body)'}: ${issue.message}`);
  return `The chunked upload request does not match its declared shape. ${named.join('; ')}`;
}

/**
 * [#27412] The chunk door's `chunkIndex` path segment, read strictly: decimal
 * digits only, so `-1`, `0.5`, `1e2` and `0x1` are not indexes. `null` ⇒ not
 * a whole number. The range half — below the upload's declared
 * `total_chunks` — is judged against the session row by the caller, because
 * a chunk stored outside that range is counted in the progress and then
 * blocks the completion door for good (no door removes a chunk).
 */
function parseChunkIndex(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : null;
}

function chunkIndexRefusalMessage(totalChunks: number): string {
  const range = totalChunks === 1 ? 'must be 0' : `must be a whole number from 0 to ${totalChunks - 1}`;
  return (
    `chunkIndex ${range}: this upload declared ${totalChunks} chunk${totalChunks === 1 ? '' : 's'}, ` +
    'indexed from zero.'
  );
}

/**
 * Hand the backend the object key of chunked upload `uploadId`, read from the
 * upload session row, before every backend call that names the upload.
 *
 * S3 addresses a multipart upload by key AND upload id, but the
 * `IStorageService` chunk and completion methods carry the upload id alone, so
 * the S3 adapter answers the key from what `setUploadKey` gave it. That record
 * lives in one process: a chunk or a completion served by another replica, or
 * after a restart or an adapter swap, finds nothing there. The durable record
 * is `sys_upload_session.key`, which the init door writes and every later door
 * already reads, so each door hands it down again rather than trusting
 * whichever process happened to start the upload.
 *
 * Off the `IStorageService` contract: reached by name, on the swappable proxy
 * (which forwards it) or on a bare adapter. A no-op for a backend without it —
 * the local adapter records the key beside the parts itself.
 */
function handUploadKeyToBackend(storage: IStorageService, uploadId: string, key: string): void {
  const keyed = storage as IStorageService & { setUploadKey?: (uploadId: string, key: string) => void };
  if (typeof keyed.setUploadKey === 'function') keyed.setUploadKey(uploadId, key);
}

/**
 * [#22332] How many times the chunk door tries to record a stored chunk in the
 * upload's progress before it refuses.
 *
 * The record is written with a compare-and-set
 * (`updateSessionProgressIfUnchanged`), and a write only loses to a write
 * that landed between the door's read and its own — so each lost attempt is
 * another chunk recorded, and a chunk loses at most once per chunk recorded
 * alongside it. Sixteen covers parallel uploaders well beyond the four to ten
 * lanes they commonly run; past it the door refuses rather than spin.
 *
 * The refusal is `409` / `RESOURCE_CONFLICT` (ADR-0112's standard member for
 * HTTP 409, the code the completion door answers too): the chunk's bytes are
 * stored but the upload does not record it, and sending the chunk again
 * resolves it — a re-sent chunk replaces its slot. ⛔ Never a `200`: a chunk
 * answered as stored and missing from the record is the loss this guards.
 */
export const CHUNK_RECORD_ATTEMPTS = 16;
const CHUNK_NOT_RECORDED_STATUS = 409;
const CHUNK_NOT_RECORDED_CODE: StandardErrorCode = 'RESOURCE_CONFLICT';

/**
 * The request's declared `content-length`, or `undefined` when it carries none
 * that parses. A pre-check only, so an oversized body is refused before it is
 * read into memory: the bytes actually read are judged again after.
 */
function declaredContentLength(req: IHttpRequest): number | undefined {
  const raw = (req.headers ?? {})['content-length'];
  const first = Array.isArray(raw) ? raw[0] : raw;
  if (first === undefined || first === null || String(first).trim() === '') return undefined;
  const n = Number(first);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

/**
 * A byte door's read of its body, held to the door's own bound: `rawBody`
 * gets `maxBytes`, so a body with no declared length is counted against the
 * bound as it is read and refused once it passes it, exactly as a declared
 * length is (`IHttpRequest.rawBody`). `{ over: true }` when the read was
 * refused for passing the `maxBytes` this door stated; any other failure,
 * a size refusal on a read that stated no bound included, is thrown. With no bound
 * (only a host's explicit `maxUploadMb: 'unlimited'`) the whole body is read.
 *
 * `null` when the request offers no raw bytes and its body is not a buffer:
 * the door answers that it needs a binary body.
 */
async function readDoorBytes(
  req: IHttpRequest,
  maxBytes: number | undefined,
  opts: { arrayBufferBody?: boolean } = {},
): Promise<{ bytes: Buffer; over?: undefined } | { bytes?: undefined; over: true } | null> {
  if (req.rawBody) {
    try {
      return { bytes: await req.rawBody(maxBytes === undefined ? undefined : { maxBytes: Math.max(0, maxBytes) }) };
    } catch (err) {
      // `over` is this door's own refusal, so only for a bound it stated. A
      // size refusal from a read it stated none for is the host's, and is
      // thrown on as before.
      if (maxBytes !== undefined && isBodyTooLarge(err)) return { over: true };
      throw err;
    }
  }
  if (Buffer.isBuffer(req.body)) return { bytes: req.body };
  if (opts.arrayBufferBody && req.body instanceof ArrayBuffer) return { bytes: Buffer.from(req.body) };
  return null;
}

/**
 * The answer a `/files/:fileId` read gives a throw. [#46607] An id the database
 * cannot compare (a NUL character, on PostgreSQL) is the driver's declared
 * `400 INVALID_FILTER`, answered as the `/data` doors answer it. Anything else
 * is a genuine fault and stays `500 INTERNAL`.
 */
function sendFileReadFailure(res: IHttpResponse, err: unknown): void {
  // The metadata store wraps what its engine threw; the declaration is on the cause.
  const thrown = err instanceof StorageMetadataStoreError ? err.cause : err;
  const { code, status, message } = (thrown ?? {}) as { code?: unknown; status?: unknown; message?: unknown };
  if (code === 'INVALID_FILTER' && status === 400) {
    sendError(res, 400, 'INVALID_FILTER', String(message ?? 'Invalid file id'));
    return;
  }
  sendServerFault(res, 500, 'INTERNAL', 'Internal error', err);
}

/**
 * The answer a `_local/raw/:token` byte route gives a throw. A token
 * `verifyToken` refused — malformed, forged, minted for the other verb, or
 * expired — is the caller's to fix: `401 INVALID_TOKEN`, with one message for
 * every case so the answer never says which check failed. Anything else is a
 * genuine fault and stays `500 INTERNAL`, whatever its text says.
 *
 * The fault's own text never reaches the caller: the 500 answers through the
 * shared caught-fault writer `sendServerFault` (`@objectstack/types`), which
 * writes the route's generic `fallbackMessage` and hands the original error,
 * stack included, to the server-fault log as the fault's one line. `route` is
 * the mounted PATTERN, never the request URL, whose last segment is a live
 * signed token.
 */
function sendRawByteRouteFailure(
  res: IHttpResponse,
  err: unknown,
  fallbackMessage: string,
  route: { method: 'PUT' | 'GET'; path: string },
): void {
  if (isStorageTokenRefusal(err)) {
    sendError(res, 401, 'INVALID_TOKEN', STORAGE_TOKEN_REFUSAL_MESSAGE);
    return;
  }
  sendServerFault(res, 500, 'INTERNAL', fallbackMessage, err, route);
}

/**
 * What the upload routes need to know about the caller (#2755, widened #12745).
 *
 * `organizationId` is the session's ACTIVE organization — the scope the upload
 * is happening in, and the value threaded into `createFile` so the new
 * `sys_file` row is stamped rather than landing NULL, and (since #12928) into
 * `createSession` so the chunked door's `sys_upload_session` row is stamped
 * for the same reason. It is optional in both directions on purpose: a
 * resolver that only knows the user (every pre-#12745 implementation, and
 * every single-tenant deployment) keeps type-checking and keeps working, and a
 * session with no active organization resolves to `undefined` rather than to a
 * guess.
 *
 * ⚠️ Since commit f087c376f the same value also travels on this door's `updateFile` /
 * `updateSession` calls, where it does something DIFFERENT — it scopes the
 * statement instead of stamping a column, so a row belonging to another
 * organization is no longer reachable (see `StorageWriteContext`). Two
 * handlers had the session in hand and discarded it (`if ((await
 * requireUploadSession(req, res)) === false) return;`); they now bind it, for
 * the same reason #12745 bound it here — the value was already resolved, and
 * dropping it was the whole defect.
 */
export interface StorageUploadSession {
  userId?: string;
  organizationId?: string;
}

/**
 * Options for the storage route registration helper.
 */
export interface StorageRoutesOptions {
  basePath?: string;
  /**
   * Default presigned URL TTL in seconds (3600 when unset). A SAVED
   * `storage.presigned_ttl` wins over it; the namespace's own default does not
   * (see {@link StorageRoutesOptions.limitsSnapshot}).
   */
  presignedTtl?: number;
  /**
   * Default chunked upload session TTL in seconds (86400 when unset). A SAVED
   * `storage.session_ttl` wins over it; the namespace's own default does not.
   */
  sessionTtl?: number;
  /**
   * The host's upload bound, in MB (counted as MiB), or `'unlimited'` to
   * accept uploads of any size. A SAVED `storage.max_upload_mb` wins over it;
   * it wins over the namespace's own default; left out, the namespace default
   * or else the built-in 100 MB applies. Anything but a positive number or
   * `'unlimited'` is refused when the routes are registered.
   */
  maxUploadMb?: HostMaxUploadMb;
  /**
   * [#22283] The `storage` settings namespace's Limits group as last read —
   * `presigned_ttl`, `session_ttl` and `max_upload_mb` — asked once per
   * request, so a save reaches the next upload without a remount. Resolved
   * against `presignedTtl` / `sessionTtl` above by `resolveStorageLimits`
   * (`storage-limits.ts`): a saved value wins over these options, these options
   * win over the namespace default.
   *
   * Absent, or answering `undefined` (no settings namespace bound): the
   * options above apply, else the built-in defaults — the upload bound
   * included, which is never unset. `composeStorageRoutes` binds it from
   * the `storage` service the plugin registers, for both mounts.
   */
  limitsSnapshot?: () => StorageLimitsSnapshot | undefined;
  /**
   * Session resolver for the UPLOAD entry points (#2755). When wired, the
   * presigned/complete/chunked upload routes reject anonymous requests with
   * 401 `AUTH_REQUIRED` (the composed mounts also admit an API key there, as
   * its owner), and new sys_file rows are stamped with
   * `owner_id = session.userId` and — since #12745 — with the session's active
   * `organizationId`. Since #22046 the commit, chunked-completion and
   * progress doors also refuse a caller who is not the file's uploader
   * (`isFileUploader`, `403 PERMISSION_DENIED`). When absent (bare kernels,
   * tests), the routes stay open — back-compat, logged once — and there is no
   * caller identity for the ownership rule to compare.
   *
   * [#22431] The two DOWNLOAD routes ask it too, for one file class: a file
   * with neither an attachments scope nor a field owner (an upload no record
   * has claimed — an avatar or an organization logo stored as a URL, a pick
   * not yet saved, a released file). Such a file has no parent record to
   * derive access from, so its download first requires a signed-in caller;
   * none ⇒ `401 AUTH_REQUIRED`, the answer the upload routes give. [#25693]
   * A signed-in caller is then judged by
   * {@link StorageRoutesOptions.authorizeFileRead} when one is wired: the
   * file is served only within its organization. A file marked
   * `acl: 'public_read'` stays anonymous
   * (ADR-0104). A browser's `<img src>` / `<a href>` reaches this resolver
   * with the session cookie its sign-in set, which reads the same as a bearer
   * header, so a signed-in page keeps rendering these files. Absent: these
   * downloads stay open as before — logged once.
   */
  resolveSession?: (req: IHttpRequest) => Promise<StorageUploadSession | null | undefined>;
   /**
   * Authorize a DOWNLOAD of a private file (#2970 item 2, extended by
   * ADR-0104 D3 wave 2 and #25693). When wired, the download endpoints
   * (`/files/:fileId` and `/files/:fileId/url`) consult this for
   * `scope==='attachments'` files, for field-owned files (`ref_object` set)
   * AND for the unclaimed files below, excluding `public_read` ones:
   *   - `unauthenticated` → 401 (no session)
   *   - `deny` → 403 (session, but cannot read the parent record the file
   *     belongs to / is attached to, and is not the owner)
   *   - `allow` → a short-lived signed URL is issued
   * A THROW is not a verdict: since #15999 an `AuthzStoreUnavailableError`
   * raised by this authorizer is relayed as its declared `503`
   * `SERVICE_UNAVAILABLE` rather than flattened into the `deny` 403 — the
   * store was unreadable, so no verdict was ever reached. Every other throw
   * still fails closed to `deny`.
   * [#25693] A file with neither an attachments scope nor a field owner has
   * no parent record. It first needs a signed-in caller
   * ({@link StorageRoutesOptions.resolveSession}, #22431), and then this
   * authorizer judges it too: such a file is served only within its
   * organization, as every other organization-scoped row is read. Its
   * `deny` answers `403 FILE_DOWNLOAD_DENIED`, naming no record.
   * Any file explicitly marked `acl: 'public_read'` keeps the stable
   * anonymous capability URL (ADR-0104: the opt-in for genuinely public
   * embedding, which no sign-in precedes).
   * When absent (bare kernels, tests), parent-governed downloads stay open
   * (back-compat), and an unclaimed file needs only the signed-in caller.
   */
  authorizeFileRead?: (file: FileRecord, req: IHttpRequest) => Promise<FileReadVerdict>;
  /**
   * "Is anything still holding this file?" for a TOMBSTONED row (#10246).
   *
   * A `sys_file` tombstone (`status: 'deleted'` + `deleted_at`) is recoverable
   * state, not a delete: re-pointing a `sys_attachment` join row onto it, or
   * re-claiming it through the `ref_*` ownership columns, makes it live again
   * — and the sweep already honours that, un-tombstoning and vetoing the reap
   * instead of reclaiming the bytes. But the sweep is the only thing that ever
   * asks, and it asks only AFTER the declared 30d TTL expires, so inside the
   * grace window a live attachment pointed at a tombstone downloaded as 404
   * for up to 30 days and then silently started working.
   *
   * ⛔ This does NOT add a second revival mechanism. Revival stays solely the
   * sweep guard's; nothing on the read path writes to the row. What moves here
   * is the JUDGEMENT — the download path stops treating the tombstone as the
   * last word and asks the same question the guard asks.
   *
   * ⚠️ Wire this to `findFileHolder` (`attachment-lifecycle.ts`) and to
   * nothing else. That function is the ONE definition of "still held", a
   * deliberate union of the two surfaces that can hold a `sys_file` —
   * `sys_attachment` join rows AND the `ref_*` ownership columns — and it is
   * what decides whether the next sweep reaps this row. A read side that
   * re-derived a narrower question (join rows only, say) would refuse files
   * the sweep refuses to reap: the same defect, one limb over.
   *
   * Absent (bare kernels, no data engine, tests that don't wire it): tombstones
   * stay refused, exactly as before this option existed.
   */
  resolveFileHolder?: (file: FileRecord) => Promise<FileHolder>;
  /**
   * TTL (seconds) for the signed URL minted on a download governed by a
   * record's rule: an attachments-scope file, a field-owned file, and
   * [#26046] a file a record let go. Short by design — the link is followed
   * immediately after an explicit click. Default 300 (5 min). Every other
   * download keeps `presignedTtl`.
   */
  downloadTtl?: number;
  /**
   * The Office preview converter (`GET /files/:fileId/preview` and
   * `…/preview/url`), host configuration only: each key wins over its
   * `OS_STORAGE_PREVIEW_*` environment variable (`preview-converter.ts`).
   * Neither set: the preview doors answer `404 PREVIEW_NOT_CONFIGURED` and read
   * no byte; nothing else about storage changes. ⛔ Never bound to the
   * `storage` settings namespace — an administrator who could set the address
   * could send every file to a host of their choosing.
   */
  preview?: StoragePreviewOptions;
  /**
   * Optional logger for the one-time notices (open mode, and on
   * `registerStorageRoutes` the upload bound in force). Without one, an
   * explicit `maxUploadMb: 'unlimited'` is still announced, on `console.warn`.
   */
  logger?: { info(msg: string): void; warn(msg: string): void };
}

/**
 * Register `/api/v1/storage/*` REST routes with the HTTP server.
 *
 * Implements the contract defined in `packages/spec/src/api/storage.zod.ts`
 * (`StorageApiContracts`). This function follows the "autonomous plugin route
 * registration" pattern used by `I18nServicePlugin`, `AuthPlugin`, etc.
 *
 * Routes:
 * - POST   /storage/upload/presigned               → get presigned upload URL
 * - POST   /storage/upload/complete                → mark upload as committed (and, with
 *                                                   `attachTo`, attach it to a record as the caller)
 * - POST   /storage/upload/chunked                 → initiate chunked upload
 * - PUT    /storage/upload/chunked/:uploadId/chunk/:chunkIndex → upload a chunk
 * - POST   /storage/upload/chunked/:uploadId/complete          → complete chunked
 * - GET    /storage/upload/chunked/:uploadId/progress          → get upload progress
 * - GET    /storage/files/:fileId/url              → get download URL
 * - GET    /storage/files/:fileId/preview/url      → get the PDF preview URL of an Office file
 * - GET    /storage/files/:fileId/preview          → 302 to the same PDF preview
 * - PUT    /storage/_local/raw/:token              → local adapter raw upload
 * - GET    /storage/_local/raw/:token              → local adapter raw download
 */
export function registerStorageRoutes(
  httpServer: IHttpServer,
  storage: IStorageService,
  store: StorageMetadataStore,
  opts: StorageRoutesOptions = {},
): void {
  registerStorageFamily(httpServer, storage, store, opts, undefined);
  // The direct registrar is a host door too: the upload bound in force is said
  // once, and no bound (an explicit `'unlimited'`) at `warn` with or without a
  // logger. The two composed mounts say it themselves (the plugin's boot hook,
  // `mountStorageRoutes`), so it is said here and not in the family.
  announceUploadBound(
    'registerStorageRoutes',
    resolveStorageLimits(opts.limitsSnapshot?.(), { maxUploadMb: opts.maxUploadMb as HostMaxUploadMb | undefined }),
    opts.logger,
  );
}

/**
 * Package-internal (not re-exported from `index.ts`, and the package's
 * `exports` map publishes `"."` alone): the session user of a request, read
 * for the ADR-0069 authentication-policy gate, or `undefined` when there is no
 * session or no gate feature is active. It throws only the branded
 * authorization-store outage, when a gate the deployment declared active
 * cannot read the session (`AuthzStoreUnavailableError`), which the door
 * relays as its declared `503`.
 *
 * Bound by `composeStorageRoutes` (`storage-service-plugin.ts`), the one place
 * every storage gate is bound — so the plugin's own mount and the host door
 * `mountStorageRoutes` both carry it.
 */
export type StorageGatedSessionReader = (req: IHttpRequest) => Promise<unknown>;

/**
 * [#32712] The workspace's default locale for a signed-in caller of the
 * upload-link doors (the `localization` settings), or `undefined` for none.
 * Asked only when the request names no language of its own; bound by
 * `composeStorageRoutes`, absent on a mount that composes no settings read.
 */
export type UploadLinkWorkspaceLocale = (caller: StorageUploadSession) => Promise<string | undefined>;

/** What the commit door's `attachTo` names: the upload, and the record it is attached to. */
export interface StorageUploadAttachment {
  fileId: string;
  parentObject: string;
  parentId: string;
  eTag?: string;
}

/** What the commit door's `newVersionOf` names: the upload, and the attachment it is the next version of. */
export interface StorageUploadNewVersion {
  fileId: string;
  attachmentId: string;
  note?: string;
  expectedFileId?: string;
  eTag?: string;
}

/**
 * Package-internal: attach the request's caller's own pending upload to a
 * record and commit it, as that caller — the commit door's `attachTo` arm.
 * Resolves the request's FULL execution context (the one request-to-context
 * composition, as the download authorizer does) and hands it to the
 * file-attachments service's caller-scoped `attachUploadAs`, which asks every
 * check and vouches for that one file. It throws what that verb throws, with
 * its declared `code` and `status`.
 *
 * Bound by `composeStorageRoutes` alone, like every other storage gate, and a
 * parameter of {@link registerStorageFamily} rather than a
 * `StorageRoutesOptions` key, so no exported declaration moves and no host can
 * hand the door an attacher of its own. `undefined` (no `auth` service, or no
 * data engine): the door refuses an `attachTo` with `501`, and a completion
 * without one is unchanged.
 *
 * An upload that names an `attachmentId` is the door's `newVersionOf` arm: the
 * same caller, the service's `uploadNewVersionAs`, and the new version's number
 * in the answer.
 */
export type StorageUploadAttacher = (
  req: IHttpRequest,
  upload: StorageUploadAttachment | StorageUploadNewVersion,
) => Promise<{ attachmentId: string; versionNumber?: number }>;

/** The body keys of `attachTo` — `CompleteUploadRequestSchema.attachTo` (`@objectstack/spec/api`). */
const ATTACH_TO_FIELDS = ['parentObject', 'parentId'] as const;

/**
 * The commit door's `attachTo`: `null` when the request carries none, the
 * target when it is well formed, or the sentence a `400` answers.
 */
function attachTargetOf(value: unknown): { parentObject: string; parentId: string } | null | string {
  if (value === undefined) return null;
  const shape =
    `attachTo is an object with the fields ${ATTACH_TO_FIELDS.join(' and ')}, each a non-empty string: ` +
    'the record the upload is attached to.';
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return shape;
  const fields = value as Record<string, unknown>;
  const known = new Set<string>(ATTACH_TO_FIELDS);
  const unknown = Object.keys(fields).filter((key) => !known.has(key));
  if (unknown.length > 0) {
    return `${unknown.map((k) => `'${k}'`).join(', ')} ${unknown.length === 1 ? 'is not a field' : 'are not fields'} of attachTo. ${shape}`;
  }
  const { parentObject, parentId } = fields;
  if (typeof parentObject !== 'string' || parentObject.length === 0) return shape;
  if (typeof parentId !== 'string' || parentId.length === 0) return shape;
  return { parentObject, parentId };
}

/** The body keys of `newVersionOf` — `CompleteUploadRequestSchema.newVersionOf` (`@objectstack/spec/api`). */
const NEW_VERSION_OF_FIELDS = ['attachmentId', 'note', 'expectedFileId'] as const;

/** The commit door's `newVersionOf`, answered as {@link attachTargetOf} answers `attachTo`. */
function newVersionTargetOf(value: unknown): Omit<StorageUploadNewVersion, 'fileId' | 'eTag'> | null | string {
  if (value === undefined) return null;
  const shape =
    'newVersionOf is an object with the field attachmentId, a non-empty string: the attachment the upload is the next ' +
    `version of. It may also carry note, a string of at most ${MAX_VERSION_NOTE_LENGTH} characters, and expectedFileId, ` +
    'a non-empty string: the file last seen as the current one.';
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return shape;
  const fields = value as Record<string, unknown>;
  const known = new Set<string>(NEW_VERSION_OF_FIELDS);
  const unknown = Object.keys(fields).filter((key) => !known.has(key));
  if (unknown.length > 0) {
    return `${unknown.map((k) => `'${k}'`).join(', ')} ${unknown.length === 1 ? 'is not a field' : 'are not fields'} of newVersionOf. ${shape}`;
  }
  const { attachmentId, note, expectedFileId } = fields;
  if (typeof attachmentId !== 'string' || attachmentId.length === 0) return shape;
  if (note !== undefined && (typeof note !== 'string' || note.length > MAX_VERSION_NOTE_LENGTH)) return shape;
  if (expectedFileId !== undefined && (typeof expectedFileId !== 'string' || expectedFileId.length === 0)) return shape;
  return {
    attachmentId,
    ...(note !== undefined ? { note } : {}),
    ...(expectedFileId !== undefined ? { expectedFileId } : {}),
  };
}

/**
 * Package-internal: register the storage family through ONE door, which asks
 * the ADR-0069 gate before any route runs (see `mountFamilyRoute` below).
 *
 * {@link registerStorageRoutes} delegates here with no reader, so a direct
 * caller of the public registrar mounts the family exactly as before: like the
 * other storage gates, this one is bound by the package's composition, whose
 * reader is built from the kernel it is handed. `readGatedSessionUser` is a
 * parameter here rather than a `StorageRoutesOptions` key so that no exported
 * declaration moves.
 */
export function registerStorageFamily(
  httpServer: IHttpServer,
  storage: IStorageService,
  store: StorageMetadataStore,
  opts: StorageRoutesOptions,
  readGatedSessionUser: StorageGatedSessionReader | undefined,
  attachUpload: StorageUploadAttacher | undefined = undefined,
  getUploadLinkDoor?: () => UploadLinkDoor | undefined,
  uploadLinkWorkspaceLocale?: UploadLinkWorkspaceLocale,
  recordServedFile?: ServedFileRecorder,
  watermarkedCopySource?: WatermarkedCopySource,
  readUploadKeyCaller?: StorageUploadKeyCaller,
): void {
  const basePath = opts.basePath ?? '/api/v1/storage';
  const downloadTtl = opts.downloadTtl ?? DEFAULT_DOWNLOAD_TTL;

  // The Office preview converter, read once from the host (options, then the
  // environment). A configuration that cannot be read is said once, here, and
  // every preview request is then answered as not configured.
  const previewConverter = resolvePreviewConverter(opts.preview, process.env);
  if (previewConverter.state === 'misconfigured') {
    (opts.logger ?? console).warn(
      `[storage] the preview converter is misconfigured, so Office files stay download-only: ${previewConverter.reason}`,
    );
  } else if (previewConverter.state === 'configured') {
    opts.logger?.info(
      `[storage] Office preview enabled: converter ${describeConverterUrl(previewConverter.resolved.url)}, ` +
        `source cap ${Math.round(previewConverter.resolved.maxSourceBytes / (1024 * 1024))} MB, ` +
        `timeout ${previewConverter.resolved.timeoutMs / 1000} s`,
    );
  }
  const previewDoor = createPreviewDoor({ storage, store, converter: previewConverter, logger: opts.logger });

  // [#22283] The limits THIS request is served under — the saved Limits group
  // resolved against this mount's own options, asked per request (never
  // hoisted to registration) so a settings save reaches the next request.
  // The host's upload bound is judged once, here: a malformed one refuses the
  // mount rather than leave a door with a guessed bound.
  const hostMaxUploadMb = parseHostMaxUploadMb(opts.maxUploadMb, 'registerStorageRoutes');
  const currentLimits = (): ResolvedStorageLimits =>
    resolveStorageLimits(opts.limitsSnapshot?.(), {
      presignedTtl: opts.presignedTtl,
      sessionTtl: opts.sessionTtl,
      maxUploadMb: hostMaxUploadMb,
    });

  // [#22283] The size gate every upload door asks before it stores a byte or
  // writes a row. `false` ⇒ the 413 was already sent and the handler must stop.
  // `bytes` that is not a finite number cannot be judged and passes — the
  // byte-carrying doors judge what they actually receive.
  const requireWithinUploadLimit = (
    bytes: number,
    maxUploadBytes: number | undefined,
    measured: (bytes: number) => string,
    res: IHttpResponse,
  ): boolean => {
    const refusal = uploadSizeRefusal(bytes, maxUploadBytes, measured);
    if (refusal === null) return true;
    sendError(res, UPLOAD_TOO_LARGE_STATUS, UPLOAD_TOO_LARGE_CODE, refusal);
    return false;
  };

  // [#22470] The scope gate the two upload-starting doors ask before the size
  // gate: an omitted scope (the default `user`) or a member of the spec's
  // upload-scope enum, judged by that enum itself. `false` ⇒ the 400 was
  // already sent and the handler must stop.
  const requireAcceptedUploadScope = (scope: unknown, res: IHttpResponse): boolean => {
    if (scope === undefined || UploadScopeSchema.safeParse(scope).success) return true;
    sendError(res, UPLOAD_SCOPE_REFUSED_STATUS, UPLOAD_SCOPE_REFUSED_CODE, uploadScopeRefusalMessage(scope));
    return false;
  };

  // ── Download session gate (#22431) ───────────────────────────────────
  // The one refusal both download doors give a caller with no session —
  // for a file of the unclaimed class below, and for a parent-governed file
  // whose authorizer answers `unauthenticated`. `401` / `AUTH_REQUIRED`, the
  // pair the upload gate answers too, so a client branches on one answer.
  const refuseAnonymousDownload = (res: IHttpResponse): false => {
    sendError(res, 401, 'AUTH_REQUIRED', 'Authentication required to download this file');
    return false;
  };

  // `true` ⇒ the caller is signed in, or no resolver is wired (bare kernels,
  // tests: open, as before — said once, here, because the upload gate's own
  // notice names only the upload routes). `false` ⇒ the 401 was already sent.
  // A resolver that throws fails closed, exactly as the upload gate does.
  let warnedOpenDownloads = false;
  const requireDownloadSession = async (req: IHttpRequest, res: IHttpResponse): Promise<boolean> => {
    if (!opts.resolveSession) {
      if (!warnedOpenDownloads) {
        warnedOpenDownloads = true;
        opts.logger?.info(
          '[storage] no session resolver wired — a file with neither an attachments scope nor a field owner ' +
            'downloads without a signed-in caller (bare-kernel mode)',
        );
      }
      return true;
    }
    let session: StorageUploadSession | null | undefined;
    try {
      session = await opts.resolveSession(req);
    } catch {
      session = null;
    }
    return session?.userId ? true : refuseAnonymousDownload(res);
  };

  // ── Preview caller gate (ADR-0138 D2) ────────────────────────────────
  // The preview doors are not one of D2's anonymous door classes — the
  // `public_read` download is, the preview of the same file is not — so an
  // unauthenticated request is answered 401 BEFORE anything is read: no file
  // lookup, no servability, no converter, type or size judgement. Admitted
  // here: a signed-in session, or a request carrying an API key when the
  // download authorizer is wired to judge it (it then judges the key per file,
  // `public_read` included, exactly as it judges a governed download). No
  // resolver wired is open mode, as for the download. A resolver that throws
  // fails closed, as the session gate does.
  const requirePreviewCaller = async (req: IHttpRequest, res: IHttpResponse): Promise<PreviewCaller | false> => {
    if (!opts.resolveSession) return 'session';
    let session: StorageUploadSession | null | undefined;
    try {
      session = await opts.resolveSession(req);
    } catch {
      session = null;
    }
    if (session?.userId) return 'session';
    if (opts.authorizeFileRead && extractApiKey(req.headers ?? {})) return 'key';
    sendError(res, 401, 'AUTH_REQUIRED', 'Authentication required to preview this file');
    return false;
  };

  // ── Download authorization gate (#2970 item 2, ADR-0104 D3 wave 2) ───
  // Two kinds of file are gated, both deriving access from a PARENT record:
  //   - `attachments`-scope files, via their sys_attachment join rows;
  //   - field-owned files, via the single record whose field owns them
  //     (`ref_object`/`ref_id`, ADR-0104 D3 wave 2).
  // [#22431] Every OTHER file — neither an attachments scope nor a field
  // owner: an upload no record has claimed — has no parent record to derive
  // access from, and needs a signed-in caller first
  // (`requireDownloadSession` below). It used to be the one class still
  // served as an anonymous capability URL by default. [#25693] The same
  // authorizer then judges it within its organization, as every other
  // organization-scoped row is read (`StorageRoutesOptions.authorizeFileRead`).
  // `acl: 'public_read'` opts any file back out to the stable anonymous
  // capability URL — the explicit declaration for genuinely public
  // embedding, which no sign-in precedes (ADR-0104). A signed-in browser
  // needs no such opt-out: its `<img src>` carries the session cookie.
  //
  // Dual-mode safe: a legacy field holds an inline blob or an external URL,
  // never a `sys_file` id, so no legacy file has `ref_object` set and none of
  // them start being gated by the parent-derived arm.
  //
  // Returns the signed-URL TTL to use and whether the caller may only view the
  // file ([#46121], each door's to act on), or `false` if a response was already
  // sent (401/403, and since #15999 the `503 SERVICE_UNAVAILABLE` an
  // authorization-store OUTAGE is answered with) and the handler must stop.
  //
  // `previewCaller` is set only by the preview doors, which have already
  // answered an anonymous request 401 (`requirePreviewCaller`): `'session'`
  // is a signed-in caller (or open mode), so the session gate is not read
  // twice; `'key'` is a request that carries only an API key, which the
  // `public_read` shortcut must not admit unjudged — that shortcut is ADR-0138
  // D2's anonymous download door, and the preview is no door. `'person'` is the
  // watermarked copy's caller, signed in; the shortcut would leave them unnamed.
  const authorizeDownload = async (
    file: FileRecord,
    req: IHttpRequest,
    res: IHttpResponse,
    previewCaller?: PreviewCaller,
  ): Promise<FileAdmission | false> => {
    const admitted = (ttl: number, viewOnly = false): FileAdmission => ({ ttl, viewOnly });
    if (file.acl === 'public_read' && previewCaller !== 'key' && previewCaller !== 'person') return admitted(currentLimits().presignedTtl);
    const fieldOwned = !!file.ref_object && file.ref_id != null && file.ref_id !== '';
    const gated = file.scope === 'attachments' || fieldOwned;
    // [#22431] The unclaimed class asks for a signed-in caller first, with the
    // session gate's own 401. [#25693] Then, like every other private file, it
    // is judged by the download authorizer below: it is served only within its
    // organization (see `StorageRoutesOptions.authorizeFileRead`). It keeps the
    // presigned TTL it was always minted with.
    if (!gated && previewCaller !== 'session' && previewCaller !== 'person' && !(await requireDownloadSession(req, res))) return false;
    if (!opts.authorizeFileRead) {
      return admitted(currentLimits().presignedTtl);
    }
    let verdict: FileReadVerdict;
    try {
      verdict = await opts.authorizeFileRead(file, req);
    } catch (err) {
      // [#15999, ruling item 3] An UNREADABLE authorization store is an outage,
      // not a verdict. `buildFileReadAuthorizer` already re-raises the brand
      // rather than returning `'deny'` (commit 6a180e42d) — and until now this `catch`
      // absorbed that re-raise one frame up and rendered it as this gate's own
      // `403`, which is precisely the confusion commit 6a180e42d was made to prevent: an
      // outage answered as a capability denial, indistinguishable on the wire
      // from a genuine refusal.
      //
      // RELAYED here rather than re-raised. A bare re-raise escapes into the
      // route's own outer `catch`, which answers `500 INTERNAL` — no longer
      // wrong-but-informative, merely opaque — and the shared render that would
      // give an escaped envelope its declared status does not exist yet
      // (#16545). A relay answers the DECLARED envelope before the throw
      // escapes, so it is correct today and stays correct once #16545 lands;
      // the same shape `badRequest` in `service-datasource`'s `admin-routes.ts`
      // has used for a service-thrown `503`/`SERVICE_UNAVAILABLE` since #6504.
      //
      // `status` / `code` are read OFF the error rather than written as digits:
      // the envelope this answers is the one the producer declared.
      //
      // ⛔ Scoped to the brand on purpose. Every other fault still falls to
      // `'deny'` below — this door must never fall open, and widening the arm
      // to "anything that carries a status" would let an unrelated coded throw
      // decide the answer.
      if (isAuthzStoreUnavailableError(err)) {
        sendError(res, err.status, err.code, err.message);
        return false;
      }
      // [#23367, ruling A item 3] An API key its own lifecycle refused
      // (revoked, expired, inactive), re-raised by brand by the authorizer:
      // relayed the same way, as its declared 403 and ledger code — the answer
      // REST gives the same key. Scoped to its brand like the arm above.
      if (isApiKeyLifecycleRefusalError(err)) {
        sendError(res, err.status, err.code, err.message);
        return false;
      }
      verdict = 'deny'; // a failed authz check must never fall open
    }
    if (verdict === 'unauthenticated') return refuseAnonymousDownload(res);
    if (verdict === 'deny') {
      if (fieldOwned) {
        sendError(res, 403, 'FILE_DOWNLOAD_DENIED', 'You do not have access to the record this file belongs to');
      } else if (gated) {
        sendError(res, 403, 'ATTACHMENT_DOWNLOAD_DENIED', 'You do not have access to a record this file is attached to');
      } else {
        // [#25693] An unclaimed file belongs to no record, so the refusal names
        // none: the status and code the door gives every other file the caller
        // may not read, and nothing about whose file it is.
        sendError(res, 403, 'FILE_DOWNLOAD_DENIED', 'You do not have access to this file');
      }
      return false;
    }
    // [#26046] A file a record let go is judged by that record's rule, so its
    // link gets the record-governed lifetime too. Who is served stays the
    // verdict's alone: the session gate above asks it, as for any file no
    // record owns.
    return admitted(gated || releasingRecordOf(file) ? downloadTtl : currentLimits().presignedTtl, verdict === 'view');
  };

  // ── View only (#46121) ───────────────────────────────────────────────
  // A caller admitted to look at a file and not to take a copy. The refusal
  // names no record and says what the caller can still do.
  const refuseDownloadOfViewOnlyFile = (res: IHttpResponse): void =>
    sendError(res, 403, 'FILE_DOWNLOAD_NOT_PERMITTED', 'You can view this file, but you do not have permission to download it');

  // Showing a file on screen is for a person in the Console. A request that
  // carries only an API key has no screen, so for it a view-only file is a
  // refused download. No resolver wired is open mode, as at every gate above.
  const isSignedInSession = async (req: IHttpRequest): Promise<boolean> => {
    if (!opts.resolveSession) return true;
    try {
      return !!(await opts.resolveSession(req))?.userId;
    } catch {
      return false;
    }
  };

  // ── Download servability (#10246) ────────────────────────────────────
  // Written ONCE and called by both download endpoints. They used to carry a
  // copy each of `file.status !== 'committed'`, which is how a rule that needs
  // to widen turns into two rules that drift; `/files/:fileId/url` and
  // `/files/:fileId` are the same decision reached through two doors.
  //
  //   - `committed` → servable, unconditionally and unchanged.
  //   - `pending`   → refused, unconditionally and unchanged: an upload that
  //                   was never completed has no bytes to promise.
  //   - `deleted`   → servable for exactly as long as something still holds
  //                   it. The tombstone is NOT the last word; it is a claim
  //                   about the future (this row is reapable when the grace
  //                   window ends) that the sweep re-checks and often
  //                   withdraws. Asking the guard's own question here makes
  //                   the two agree by construction: a file this returns
  //                   `true` for is a file the next sweep would un-tombstone
  //                   rather than reap, and the moment the last holder goes it
  //                   returns `false` again — same instant the sweep starts
  //                   reaping it.
  //
  // The row is never written to. Revival remains the sweep guard's alone
  // (triage's ruling on this card: 复活机制仍唯一归 sweep guard,判断移到读侧,
  // 不新增生命周期动词).
  const isServableForDownload = async (file: FileRecord): Promise<boolean> => {
    if (file.status === 'committed') return true;
    if (file.status !== 'deleted' || !opts.resolveFileHolder) return false;
    try {
      return (await opts.resolveFileHolder(file)) !== null;
    } catch {
      // Unreadable evidence is not evidence of a holder. Refuse — the same
      // answer this route gave before #10246, and the same direction the reap
      // guard fails in (it vetoes rather than reaps when it cannot tell).
      return false;
    }
  };

  // ── ADR-0069 authentication-policy gate: the family's ONE door ────────
  // A session the policy HOLDS (an expired password, enforced MFA not yet
  // enrolled) is gated out of every protected resource until it remediates,
  // and every route of this family is one — the two raw-transfer routes
  // included: a capability token is not on the allow-list, and a held
  // session is refused there too. Every route below is mounted through
  // `mountFamilyRoute`, so the gate is asked once for the family, before the
  // route's own logic, and a route registered on `httpServer` directly would
  // skip it — which is why the gate's pins enumerate the routes off the
  // registration itself.
  //
  // The answer is REST's `enforceAuth`: `403` with the gate's own `code` and
  // `message`, in this family's declared envelope. `code` is a
  // member of the closed posture vocabulary (`AuthGateCodeSchema`), every
  // member of which is registered in the error-code vocabulary.
  //
  // No request path is passed. The allow-list exempts remediation and
  // bootstrap routes, and none of this family is one; its base path is the
  // host's option, so passing it would let a family mounted under an
  // allow-listed prefix inherit an exemption it never declared. An empty path
  // earns no exemption (the predicate is fail-closed on it, #7898).
  //
  // `true` ⇒ the refusal (or the outage relay) was already sent.
  const refuseHeldSession = async (
    readSessionUser: StorageGatedSessionReader,
    req: IHttpRequest,
    res: IHttpResponse,
  ): Promise<boolean> => {
    let sessionUser: unknown;
    try {
      sessionUser = await readSessionUser(req);
    } catch (err) {
      // A gate the deployment declared active whose session read FAILED is
      // an outage, not a healthy session: REST answers it `503` (#13906
      // decision 2 option B), and so does this door, in its own envelope.
      if (isAuthzStoreUnavailableError(err)) {
        sendError(res, err.status, err.code, err.message);
        return true;
      }
      throw err;
    }
    const gate = evaluateAuthGate(sessionUser, '');
    if (!gate) return false;
    sendError(res, 403, gate.code as ErrorCode, gate.message);
    return true;
  };

  const mountFamilyRoute = (verb: 'get' | 'post' | 'put', path: string, handler: RouteHandler): void => {
    httpServer[verb](path, (async (req, res) => {
      if (readGatedSessionUser && (await refuseHeldSession(readGatedSessionUser, req, res))) return;
      return handler(req, res);
    }) satisfies RouteHandler);
  };

  // ── Upload auth gate (#2755) ─────────────────────────────────────────
  // `false` ⇒ the 401 was already sent and the handler must stop.
  // `null` ⇒ open mode (no resolver wired) — proceed unauthenticated.
  //
  // The session answers first. A request it names nobody on is then asked for
  // an API key, whose owner uploads as they would signed in
  // (`upload-key-caller.ts`).
  let warnedOpenUploads = false;
  const requireUploadSession = async (
    req: IHttpRequest,
    res: IHttpResponse,
  ): Promise<StorageUploadSession | null | false> => {
    if (!opts.resolveSession) {
      if (!warnedOpenUploads) {
        warnedOpenUploads = true;
        opts.logger?.info(
          '[storage] no session resolver wired — upload routes accept anonymous requests (bare-kernel mode)',
        );
      }
      return null;
    }
    let session: StorageUploadSession | null | undefined;
    try {
      session = await opts.resolveSession(req);
    } catch {
      session = null;
    }
    if (!session?.userId && readUploadKeyCaller) {
      try {
        session = await readUploadKeyCaller(req);
      } catch (err) {
        // Relayed as on the download gate: an unreadable authorization store is
        // an outage (`503`), and a key its own lifecycle refused (revoked,
        // expired, inactive) says which. Any other fault fails closed.
        if (isAuthzStoreUnavailableError(err) || isApiKeyLifecycleRefusalError(err)) {
          sendError(res, err.status, err.code, err.message);
          return false;
        }
        session = null;
      }
    }
    if (!session?.userId) {
      sendError(res, 401, 'AUTH_REQUIRED', 'Authentication required to upload files');
      return false;
    }
    return session;
  };

  // ── Upload ownership gate (#22046, ruling B) ─────────────────────────
  // The commit, chunked-completion and progress doors act on an id the
  // caller NAMES. Each calls this right after its by-id read and before any
  // write or disclosure; `false` ⇒ the refusal was already sent and the
  // handler must stop. The rule itself is `isFileUploader`
  // (`upload-ownership.ts`) — the caller must be the file's uploader, an
  // empty owner and a missing file row are refused, no administrator
  // exception — and the answer is the same body whoever is refused.
  //
  // `authSession === null` is the OPEN mode `requireUploadSession` returns
  // when no session resolver is wired (bare kernels, tests): there is no
  // caller identity to compare, every upload in that mode lands with no
  // owner, and the routes stay open exactly as `resolveSession` declares.
  // Any wired resolver yields a session with a user id, and the rule then
  // applies without exception.
  const requireUploader = (
    authSession: StorageUploadSession | null,
    file: FileRecord | null,
    res: IHttpResponse,
  ): boolean => {
    if (authSession === null) return true;
    if (isFileUploader(authSession.userId, file)) return true;
    sendError(res, NOT_UPLOADER_STATUS, NOT_UPLOADER_CODE, NOT_UPLOADER_MESSAGE);
    return false;
  };

  // ── Starting-organization gate (#22175, #22218) ──────────────────────
  // The commit, chunked-completion and chunk doors write by id under the
  // ACTING organization (`StorageWriteContext`), and so does the progress
  // door's expiry stamp. On an engine-backed store that write is SCOPED to
  // it: the driver's statement reaches a row stamped for the acting
  // organization or for none, and no other. An uploader who switched their
  // active organization after starting an upload therefore names a row the
  // write cannot reach, and that scoped miss used to surface as `500
  // INTERNAL` carrying the store's outage text ("Restore the data engine…") —
  // an organization change diagnosed, to the caller and to the operator, as a
  // data-engine fault.
  //
  // Each door asks this right after the check that proves the caller may act
  // on the upload — the ownership rule, or on the chunk door the resume token
  // — so only that caller ever learns of it, and BEFORE its first write: the
  // expiry stamp, and on the chunk door the backend chunk as well. The
  // progress door asks only when the stamp is due, because a progress read
  // writes nothing else and has no reach to miss. `false` ⇒ the 409 was
  // already sent and the handler must stop.
  //
  // The question is the write's own reach and nothing wider, and the store
  // answers it (`organizationOutOfWriteReach`) for the write context the door
  // is about to pass: open mode and a session with no active organization
  // thread no scope; a row stamped with no organization stays in reach; the
  // engine-absent stand-in does not scope at all, so it never refuses here and
  // its answers are unchanged. Every row the door is about to write is asked —
  // the chunked door writes the upload session AND its file, and either one
  // out of reach means the write misses.
  //
  // ⛔ It changes nothing about where an upload belongs: it asks, it never
  // re-stamps, and the write context the doors pass is untouched — switching
  // back finishes the upload in the organization it was started in.
  // ⛔ It is not a `catch`: a real engine failure on a row in the caller's own
  // organization still reaches the door's outer `catch` and its `500`.
  const requireStartingOrganization = (
    writeContext: StorageWriteContext,
    rows: ReadonlyArray<{ organization_id?: string | null } | null>,
    door: string,
    upload: string,
    res: IHttpResponse,
  ): boolean => {
    for (const row of rows) {
      const started = organizationOutOfWriteReach(store, row, writeContext);
      if (started === null) continue;
      // The operator log names the cause — a `4xx` is otherwise quiet in the
      // server-fault log, which used to carry the misleading outage line.
      opts.logger?.warn(
        `[storage] ${door}: refused upload '${upload}' with ${ORGANIZATION_CHANGED_STATUS} ` +
          `${ORGANIZATION_CHANGED_CODE} — it was started in organization '${started}', and the ` +
          `uploader's active organization is now '${writeContext.organizationId}'. The door writes by ` +
          'id under the active organization, which cannot reach a row stamped for another one: an ' +
          `organization change, not a data-engine fault. Switching back to '${started}' finishes the upload.`,
      );
      sendError(res, ORGANIZATION_CHANGED_STATUS, ORGANIZATION_CHANGED_CODE, ORGANIZATION_CHANGED_MESSAGE);
      return false;
    }
    return true;
  };

  // ── No active organization (#46591) ──────────────────────────────────
  // The two init doors store the file row under the session's organization.
  // When the session has none, a walled posture refuses the insert, and the
  // caller gets what the record door answers. Read from the error the engine
  // threw, so any other failure stays the door's 500. `true` ⇒ answered.
  const refuseNoActiveOrganization = (err: unknown, door: string, res: IHttpResponse): boolean => {
    const refusal = noActiveOrganizationRefusal(err);
    if (!refusal) return false;
    opts.logger?.warn(`[storage] ${door}: refused with ${refusal.status} ${refusal.code}. ${refusal.message}`);
    sendError(res, refusal.status, refusal.code, refusal.message);
    return true;
  };

  // ── Terminal upload-session statuses (#7667) ─────────────────────────────
  // `sys_upload_session.status` declares `failed` and `expired`, the retention
  // backstop reaps on them (`onlyWhen: { status: { $in: ['completed',
  // 'failed', 'expired'] } }`), and `UploadProgressSchema`
  // (packages/spec/src/api/storage.zod.ts) publishes both to every client that
  // reads the contract. Until #7667 NOTHING wrote either one — a declaration
  // with no producer, which ADR-0049 treats as enforce-or-remove. Both are
  // enforced here rather than removed, because the two failure states are real
  // and were previously invisible:
  //
  //  - `failed`: a completion whose backend `completeChunkedUpload` threw left
  //    the row at `completing` FOREVER. That is a non-terminal status, so the
  //    retention backstop never reaped it, and a progress poller read "still
  //    assembling" for a session that had already given up.
  //  - `expired`: a session past its own `expires_at` kept answering
  //    `in_progress` and kept accepting chunks, until the TTL sweep deleted the
  //    row out from under the caller — so the deadline the init response
  //    already announced (`expiresAt`) was advisory on the way in and abrupt on
  //    the way out.
  //
  // The reap guard (`createUploadSessionReapGuard`) already handled both — it
  // aborts the backend multipart for any non-`completed` row with a
  // `backend_upload_id` — so this closes the loop rather than opening one.

  /** Statuses no longer in flight — never re-statused by the expiry guard. */
  const TERMINAL_SESSION_STATUSES = new Set(['completed', 'failed', 'expired']);

  /**
   * Whether an in-flight session is past its own `expires_at`, so that the
   * `expired` stamp is due.
   *
   * A row with no `expires_at` (or an unparseable one) has no declared deadline
   * and is left alone: this enforces the deadline the session itself carries,
   * it does not invent one. Terminal rows are never due — a `completed` upload
   * does not become `expired` by sitting around.
   */
  const expiryStampDue = (session: UploadSessionRecord): boolean => {
    if (TERMINAL_SESSION_STATUSES.has(session.status)) return false;
    const deadline = session.expires_at ? Date.parse(session.expires_at) : NaN;
    return Number.isFinite(deadline) && deadline <= Date.now();
  };

  /**
   * Status the session `expired` — the write {@link expiryStampDue} says is
   * due — and hand back the row as it now stands.
   */
  const stampExpired = async (
    session: UploadSessionRecord,
    context?: StorageWriteContext,
  ): Promise<UploadSessionRecord> => {
    const updated = await store.updateSession(session.id, { status: 'expired' }, context);
    // `updateSession` answers null only when the row went away under us (the
    // TTL sweep, most likely) — the caller is refused either way.
    return updated ?? { ...session, status: 'expired' };
  };

  /**
   * Status an in-flight session `expired` once it is past its own `expires_at`,
   * and hand back the row as it now stands.
   */
  const expireIfPastDeadline = async (
    session: UploadSessionRecord,
    context?: StorageWriteContext,
  ): Promise<UploadSessionRecord> =>
    expiryStampDue(session) ? stampExpired(session, context) : session;

  /**
   * Best-effort `failed` stamp for a completion that threw.
   *
   * Deliberately swallowing-but-loud: the caller is already on its way to a
   * 500 carrying the REAL cause, and letting the status write replace that
   * cause would trade a diagnosable backend error for a metadata-store one.
   * The row staying at `completing` is the pre-#7667 behaviour, so the warn
   * names the consequence rather than pretending nothing happened.
   */
  const markSessionFailed = async (
    uploadId: string,
    context?: StorageWriteContext,
  ): Promise<void> => {
    try {
      // Another completion of the same upload may have finished it meanwhile.
      if ((await store.getSession(uploadId))?.status === 'completed') return;
      await store.updateSession(uploadId, { status: 'failed' }, context);
    } catch (statusErr: any) {
      opts.logger?.warn(
        `[storage] upload session ${uploadId} failed to complete, and the 'failed' status could not be ` +
          `persisted (${statusErr?.message ?? statusErr}) — the row stays at 'completing', so the 7d ` +
          'retention backstop will not reap it and progress reads will overstate it. Restore the data ' +
          'engine; the reap guard still aborts the backend multipart when the TTL sweep reaches the row.',
      );
    }
  };

  /**
   * The chunked-completion door's `200` body. One builder for the completion
   * that assembles the file and for a retry of it after it succeeded
   * (#33027), so both answer the same file the same way. The key is the one
   * the file row was committed with: the backend may assemble under another
   * key than the session started with.
   */
  const completedUploadBody = (session: UploadSessionRecord, file: Pick<FileRecord, 'key'> | null) => ({
    fileId: session.file_id,
    key: file?.key ?? session.key,
    size: session.total_size,
    mimeType: session.mime_type ?? 'application/octet-stream',
    url: `${basePath}/files/${session.file_id}/url`,
  });

  // ---------------------------------------------------------------------------
  // POST /storage/upload/presigned
  // ---------------------------------------------------------------------------
  mountFamilyRoute('post', `${basePath}/upload/presigned`, async (req: IHttpRequest, res: IHttpResponse) => {
    let session: StorageUploadSession | null | false = false;
    try {
      session = await requireUploadSession(req, res);
      if (session === false) return;
      const { filename, mimeType, size, scope, bucket } = req.body ?? {};
      if (!filename || !mimeType || size == null) {
        sendError(res, 400, 'INVALID_REQUEST', 'filename, mimeType, and size are required');
        return;
      }
      // The storage key's extension is read from `filename`, so a name that
      // is not a string is refused here, as the declared request schema
      // refuses it: a number or an object used to throw while the key was
      // built (a 500), and an array was stored as the file's name.
      if (typeof filename !== 'string') {
        sendError(res, 400, 'INVALID_REQUEST', 'filename must be a string');
        return;
      }
      // [#27413] Not a byte count ⇒ refused before anything is stored: a
      // non-numeric size otherwise failed the `sys_file` insert as a 500, and
      // a negative one was stored on a pending row.
      if (!isDeclaredByteCount(size)) {
        sendError(res, 400, 'INVALID_REQUEST', PRESIGNED_SIZE_REFUSAL_MESSAGE);
        return;
      }
      // [#22470] A scope outside the upload vocabulary is refused before
      // anything is stored or minted.
      if (!requireAcceptedUploadScope(scope, res)) return;
      // [#22283] The declared size against the saved limit — before the
      // pending row and before any URL is minted. On the local adapter the
      // bytes are judged again at `_local/raw`; an S3 URL takes them straight
      // to the bucket, so this is the platform's one look at that upload.
      const { presignedTtl, maxUploadBytes } = currentLimits();
      if (!requireWithinUploadLimit(size, maxUploadBytes, (n) => `The declared file size is ${n} bytes`, res)) return;

      const fileId = randomUUID();
      const key = buildKey(scope ?? 'user', fileId, filename);

      // Persist pending file record.
      //
      // [#12745] The acting organization travels with the write. It was
      // already in the caller's hand — `session` is read for `owner_id` on the
      // line below — and dropping it is what left every `sys_file` row NULL on
      // a tenancy-ENABLED object.
      await store.createFile(
        {
          id: fileId,
          key,
          name: filename,
          mime_type: mimeType,
          size,
          scope: scope ?? 'user',
          bucket,
          acl: 'private',
          status: 'pending',
          owner_id: session?.userId,
        },
        { organizationId: session?.organizationId },
      );

      // If adapter supports presigned upload, use it; otherwise build a local stub URL
      let uploadUrl: string;
      let method: 'PUT' | 'POST' = 'PUT';
      let headers: Record<string, string> = { 'content-type': mimeType };
      let expiresIn = presignedTtl;

      if (storage.getPresignedUpload) {
        const desc = await storage.getPresignedUpload(key, presignedTtl, { contentType: mimeType });
        uploadUrl = desc.uploadUrl;
        method = desc.method;
        if (desc.headers) headers = desc.headers;
        expiresIn = desc.expiresIn;
      } else {
        // Fallback — caller should PUT to the standard raw endpoint
        uploadUrl = `${basePath}/_local/raw/${fileId}`;
      }

      sendOk(res, {
        uploadUrl,
        method,
        headers,
        fileId,
        expiresIn,
        downloadUrl: `${basePath}/files/${fileId}/url`,
      });
    } catch (err: any) {
      if (session && refuseNoActiveOrganization(err, 'presigned upload', res)) return;
      sendServerFault(res, 500, 'INTERNAL', 'Internal error', err);
    }
  });

  // ---------------------------------------------------------------------------
  // POST /storage/upload/complete
  // ---------------------------------------------------------------------------
  mountFamilyRoute('post', `${basePath}/upload/complete`, async (req: IHttpRequest, res: IHttpResponse) => {
    try {
      // [commit f087c376f] Bound, not discarded: this handler already resolved the
      // session and threw the value away, which is what left the commit
      // statement unscoped and raising `[tenant-audit]`.
      const session = await requireUploadSession(req, res);
      if (session === false) return;
      const { fileId, eTag, attachTo, newVersionOf } = req.body ?? {};
      if (!fileId) {
        sendError(res, 400, 'INVALID_REQUEST', 'fileId is required');
        return;
      }
      // The attach arm's target, judged before anything is read.
      const attach = attachTargetOf(attachTo);
      if (typeof attach === 'string') {
        sendError(res, 400, 'INVALID_REQUEST', attach);
        return;
      }
      const newVersion = newVersionTargetOf(newVersionOf);
      if (typeof newVersion === 'string') {
        sendError(res, 400, 'INVALID_REQUEST', newVersion);
        return;
      }
      if (attach && newVersion) {
        sendError(
          res,
          400,
          'INVALID_REQUEST',
          'attachTo and newVersionOf cannot be sent together: a file is attached as a new attachment, or as the next version of one.',
        );
        return;
      }

      const file = await store.getFile(fileId);
      if (!file) {
        sendError(res, 404, 'FILE_NOT_FOUND', 'File not found');
        return;
      }
      // [#22046] Only the uploader commits — before the write below and
      // before anything about the row is answered.
      if (!requireUploader(session, file, res)) return;
      // [#22175] …and only while the scoped write below can reach the row —
      // asked of the SAME write context that write is about to carry.
      const writeContext: StorageWriteContext = { organizationId: session?.organizationId };
      if (!requireStartingOrganization(writeContext, [file], 'commit', fileId, res)) return;
      // [#24548] …and only once the storage backend holds the file's bytes:
      // `committed` is what the download doors serve. Asked after the two
      // gates above, so only the uploader learns where the bytes stand, and
      // before the write, so a refused file stays `pending` and completing
      // again after the bytes land commits it.
      const notHeld = await heldBytesRefusal(storage, file);
      if (notHeld !== null) {
        sendError(res, INCOMPLETE_UPLOAD_STATUS, INCOMPLETE_UPLOAD_CODE, notHeld);
        return;
      }

      // The attach arm: the record attachments surface's attach verb. The
      // commit and the `sys_attachment` insert are one unit, run as the caller
      // by the file-attachments service (`attachUploadAs`), which asks the
      // ownership rule again, the upload's state and scope, the permission to
      // create an attachment, the parent-EDIT attach rule and the parent read,
      // and vouches for this one file on its own insert — so a member who may
      // attach need not read `sys_file`. ⛔ The generic data door gets no such
      // mark: a `sys_attachment` create through it naming a file the caller
      // cannot read is still refused `reference_not_found`.
      //
      // The `newVersionOf` arm takes the same road: the same caller, through
      // the service's `uploadNewVersionAs`, with the same checks.
      const target = attach ?? newVersion;
      if (target) {
        if (!attachUpload || session === null) {
          sendError(
            res,
            501,
            'NOT_IMPLEMENTED',
            'This storage mount cannot attach an upload as its caller: the kernel composes no auth service or no ' +
              `data engine. Complete the upload without ${attach ? 'attachTo' : 'newVersionOf'}.`,
          );
          return;
        }
        let attached: { attachmentId: string; versionNumber?: number };
        try {
          attached = await attachUpload(req, {
            fileId: String(fileId),
            ...target,
            ...(eTag !== undefined && eTag !== null ? { eTag } : {}),
          });
        } catch (err) {
          relayAttachFailure(res, err, `${basePath}/upload/complete`);
          return;
        }
        const attachedFile = (await store.getFile(fileId)) ?? file;
        sendOk(res, {
          ...committedFileMetadata(attachedFile, fileId),
          attachmentId: attached.attachmentId,
          ...(attached.versionNumber !== undefined ? { versionNumber: attached.versionNumber } : {}),
        });
        return;
      }

      const updated = await store.updateFile(
        fileId,
        {
          status: 'committed',
          etag: eTag ?? undefined,
        },
        writeContext,
      );

      sendOk(res, committedFileMetadata(updated!, fileId));
    } catch (err: any) {
      sendServerFault(res, 500, 'INTERNAL', 'Internal error', err);
    }
  });

  // ---------------------------------------------------------------------------
  // POST /storage/upload/chunked
  // ---------------------------------------------------------------------------
  mountFamilyRoute('post', `${basePath}/upload/chunked`, async (req: IHttpRequest, res: IHttpResponse) => {
    let session: StorageUploadSession | null | false = false;
    try {
      session = await requireUploadSession(req, res);
      if (session === false) return;
      const body = req.body ?? {};
      // [#27801] The presence check refuses nothing the schema parse below
      // accepts: `InitiateChunkedUploadRequestSchema` declares `filename` and
      // `mimeType` non-empty. It stays ahead of the scope gate so a missing
      // field keeps this answer whatever `scope` says.
      if (!body.filename || !body.mimeType || body.totalSize == null) {
        sendError(res, 400, 'INVALID_REQUEST', 'filename, mimeType, and totalSize are required');
        return;
      }
      // [#22470] Same scope gate as the presigned door — before the file row,
      // the backend multipart and the session row. Asked before the parse
      // below so an off-vocabulary scope keeps its own remedy.
      if (!requireAcceptedUploadScope(body.scope, res)) return;
      // [#27549] Declared is enforced: the body must parse with the declared
      // request schema, before anything is stored or minted. A total that is
      // not a positive whole number used to mint a session no chunk could
      // complete, and a `chunkSize` under the minimum was clamped up.
      const parsed = InitiateChunkedUploadRequestSchema.safeParse(body);
      if (!parsed.success) {
        sendError(res, 400, 'INVALID_REQUEST', chunkedInitRefusalMessage(parsed.error.issues));
        return;
      }
      const { filename, mimeType, totalSize, chunkSize, scope, bucket, metadata } = parsed.data;
      // [#22283] The declared total against the saved limit — before the file
      // row, the backend multipart and the session row. The chunk door judges
      // the bytes as they arrive.
      const { sessionTtl, maxUploadBytes } = currentLimits();
      if (!requireWithinUploadLimit(totalSize, maxUploadBytes, (n) => `The declared total size is ${n} bytes`, res)) return;

      const totalChunks = Math.ceil(totalSize / chunkSize);

      const fileId = randomUUID();
      const key = buildKey(scope ?? 'user', fileId, filename);

      // Create pending file — same organization threading as the presigned
      // door above (#12745).
      await store.createFile(
        {
          id: fileId,
          key,
          name: filename,
          mime_type: mimeType,
          size: totalSize,
          scope: scope ?? 'user',
          bucket,
          acl: 'private',
          status: 'pending',
          metadata: metadata ? JSON.stringify(metadata) : undefined,
          owner_id: session?.userId,
        },
        { organizationId: session?.organizationId },
      );

      // Initiate chunked upload in backend
      let backendUploadId: string | undefined;
      if (storage.initiateChunkedUpload) {
        backendUploadId = await storage.initiateChunkedUpload(key, { contentType: mimeType, metadata });
      }

      const uploadId = backendUploadId ?? randomUUID().replace(/-/g, '');
      const resumeToken = randomUUID();
      const expiresAt = new Date(Date.now() + sessionTtl * 1000).toISOString();

      // The session row is stamped from the SAME session value the
      // `createFile` above already threads (#12928). `sys_upload_session` is a
      // tenancy-enabled object too, so an insert with no context lands
      // `organization_id` NULL — invisible to its own tenant under a walled
      // posture, since both walled Layer 0 predicates exclude NULL.
      await store.createSession(
        {
          id: uploadId,
          file_id: fileId,
          key,
          filename,
          mime_type: mimeType,
          total_size: totalSize,
          chunk_size: chunkSize,
          total_chunks: totalChunks,
          resume_token: resumeToken,
          backend_upload_id: backendUploadId,
          scope: scope ?? 'user',
          bucket,
          metadata: metadata ? JSON.stringify(metadata) : undefined,
          status: 'in_progress',
          expires_at: expiresAt,
        },
        { organizationId: session?.organizationId },
      );

      sendOk(res, {
        uploadId,
        resumeToken,
        fileId,
        totalChunks,
        chunkSize,
        expiresAt,
      });
    } catch (err: any) {
      if (session && refuseNoActiveOrganization(err, 'chunked upload', res)) return;
      sendServerFault(res, 500, 'INTERNAL', 'Internal error', err);
    }
  });

  // ---------------------------------------------------------------------------
  // PUT /storage/upload/chunked/:uploadId/chunk/:chunkIndex
  // ---------------------------------------------------------------------------
  mountFamilyRoute('put', `${basePath}/upload/chunked/:uploadId/chunk/:chunkIndex`, async (req: IHttpRequest, res: IHttpResponse) => {
    try {
      // [commit f087c376f] Bound rather than discarded — see the commit door above.
      // Named `authSession` because `session` below is the sys_upload_session
      // ROW; these are two different things and the handler needs both.
      const authSession = await requireUploadSession(req, res);
      if (authSession === false) return;
      const writeContext: StorageWriteContext = { organizationId: authSession?.organizationId };
      const { uploadId, chunkIndex: chunkIndexStr } = req.params;
      if (!uploadId || !chunkIndexStr) {
        sendError(res, 400, 'INVALID_REQUEST', 'uploadId and chunkIndex are required');
        return;
      }

      const session = await store.getSession(uploadId);
      if (!session) {
        sendError(res, 404, 'UPLOAD_SESSION_NOT_FOUND', 'Upload session not found');
        return;
      }

      // Verify resume token
      const token = (req.headers['x-resume-token'] ?? '') as string;
      if (session.resume_token && token !== session.resume_token) {
        sendError(res, 403, 'INVALID_RESUME_TOKEN', 'Invalid resume token');
        return;
      }

      // [#22218] This door writes the session row — the expiry stamp below,
      // then the progress after the chunk — so that row must be in the scoped
      // writes' reach. Asked after the resume token, for the same reason the
      // expiry check is, and before the expiry stamp and the backend chunk, so
      // a refused chunk lands nowhere.
      if (!requireStartingOrganization(writeContext, [session], 'chunk', uploadId, res)) return;

      // Expiry is checked AFTER the resume token: a caller who cannot prove it
      // owns the session learns nothing about its state (#7667).
      const live = await expireIfPastDeadline(session, writeContext);
      if (live.status === 'expired') {
        sendError(
          res,
          410,
          'UPLOAD_SESSION_EXPIRED',
          `Upload session expired at ${live.expires_at}; start a new chunked upload`,
        );
        return;
      }

      // [#33027] A completed upload takes no more bytes. Its backend multipart
      // is already assembled and gone, so a chunk stored now belongs to no
      // file, and recording it would rewrite the parts of a finished upload.
      // Asked after the resume token, so only the uploader learns the status,
      // and before a byte is read or stored.
      if (live.status === 'completed') {
        sendError(res, COMPLETED_SESSION_STATUS, COMPLETED_SESSION_CODE, COMPLETED_SESSION_CHUNK_MESSAGE);
        return;
      }

      // [#27412] The index must name a chunk this upload declared: a whole
      // number in [0, total_chunks). Judged here — after the resume token
      // (a caller who cannot prove it owns the session learns nothing of its
      // chunk count) and before a byte is read, stored or counted. An index
      // outside the range used to be stored and counted in the progress, then
      // refused for good by the completion door; `-1` reached the backend as
      // part number 0 and answered 500.
      const totalChunks = Number(session.total_chunks);
      const chunkIndex = parseChunkIndex(chunkIndexStr);
      if (chunkIndex === null || !(chunkIndex < totalChunks)) {
        sendError(res, 400, 'INVALID_REQUEST', chunkIndexRefusalMessage(totalChunks), {
          details: { chunkIndex: chunkIndexStr, totalChunks },
        });
        return;
      }

      // [#22283] The bytes received so far plus this chunk, against the saved
      // limit — the declared length first, so an oversized chunk is refused
      // before it is read, then the bytes actually read, before the backend
      // stores them and before the progress write. "So far" is what the
      // upload will hold: a RETRIED chunk index replaces its earlier bytes in
      // both backends, so those bytes are not counted twice (see
      // `bytesHeldByOtherChunks`).
      const { maxUploadBytes } = currentLimits();
      const currentParts: StoredChunkPart[] = JSON.parse(session.parts ?? '[]');
      const receivedSoFar = bytesHeldByOtherChunks(currentParts, chunkIndex, session.uploaded_size ?? 0);
      const reaches = (n: number) => `This chunk would bring the upload to ${n} bytes`;
      const declaredChunk = declaredContentLength(req);
      if (declaredChunk !== undefined && !requireWithinUploadLimit(receivedSoFar + declaredChunk, maxUploadBytes, reaches, res)) return;

      // Get raw body (binary data), held to what the limit leaves this chunk:
      // a chunk with no declared length is refused once it passes that, read
      // no further, exactly as a declared one is.
      const read = await readDoorBytes(req, maxUploadBytes === undefined ? undefined : maxUploadBytes - receivedSoFar, {
        arrayBufferBody: true,
      });
      if (read === null) {
        sendError(res, 400, 'INVALID_REQUEST', 'Binary body required');
        return;
      }
      if (read.over) {
        requireWithinUploadLimit(maxUploadBytes! + 1, maxUploadBytes, () => `This chunk would bring the upload to more than ${maxUploadBytes} bytes`, res);
        return;
      }
      const data = read.bytes;
      if (!requireWithinUploadLimit(receivedSoFar + data.byteLength, maxUploadBytes, reaches, res)) return;

      // Upload the chunk (S3 uses 1-based part numbers)
      let eTag = '';
      if (storage.uploadChunk) {
        handUploadKeyToBackend(storage, uploadId, session.key);
        try {
          eTag = await storage.uploadChunk(uploadId, chunkIndex + 1, data);
        } catch (chunkErr) {
          // The upload may have completed while this chunk's body was still
          // arriving: the backend takes no more chunks then, and the answer is
          // the one given above.
          if ((await store.getSession(uploadId))?.status !== 'completed') throw chunkErr;
          sendError(res, COMPLETED_SESSION_STATUS, COMPLETED_SESSION_CODE, COMPLETED_SESSION_CHUNK_MESSAGE);
          return;
        }
      }

      // Update session progress — each part records its size (#22283), so
      // the limit above can tell a retried chunk from a new one. [#22313] A
      // chunk index sent again REPLACES its slot in the record, exactly as it
      // replaces its bytes in the backend, so a retry is counted once in
      // `uploaded_chunks` and `uploaded_size` — the counts `resumeUpload`
      // resumes from (see `recordChunk`).
      //
      // [#22332] The record is merged from the row this door READ, so it is
      // written only while the row still holds that progress: a chunk PUT
      // running alongside this one may have recorded its part in between, and
      // an unconditional write erased it — both answered `200` and the upload
      // held one chunk. When the write does not land, the door re-reads the
      // row and merges again, up to CHUNK_RECORD_ATTEMPTS.
      const part = { chunkIndex, eTag, size: data.byteLength };
      let seen = session;
      let parts = currentParts;
      for (let attempt = 1; ; attempt++) {
        const progress = recordChunk(parts, part, seen.uploaded_size ?? 0);
        const landed = await updateSessionProgressIfUnchanged(
          store,
          uploadId,
          seen,
          {
            uploaded_chunks: progress.uploadedChunks,
            uploaded_size: progress.uploadedSize,
            parts: JSON.stringify(progress.parts),
          },
          writeContext,
        );
        if (landed) break;
        if (attempt >= CHUNK_RECORD_ATTEMPTS) {
          sendError(
            res,
            CHUNK_NOT_RECORDED_STATUS,
            CHUNK_NOT_RECORDED_CODE,
            `Chunk ${chunkIndex} was stored, but recording it in the upload's progress lost to another write on each of ` +
              `${CHUNK_RECORD_ATTEMPTS} attempts, so the upload does not hold it: send this chunk again.`,
            { details: { chunkIndex, attempts: CHUNK_RECORD_ATTEMPTS } },
          );
          return;
        }
        const fresh = await store.getSession(uploadId);
        if (!fresh) {
          sendError(res, 404, 'UPLOAD_SESSION_NOT_FOUND', 'Upload session not found');
          return;
        }
        // A write that did not land on a row still holding the progress it
        // was conditioned on lost to no other write: it cannot reach the row.
        // Trying again would answer the same, and a `409` would tell the
        // uploader to retry what cannot succeed.
        if (sameProgress(fresh, seen)) {
          throw new Error(
            `Chunk ${chunkIndex} was stored, but its progress write to upload session '${uploadId}' matched no row ` +
              'although the row still holds the progress the write was conditioned on: the write cannot reach the ' +
              'row, and the upload does not hold the chunk.',
          );
        }
        seen = fresh;
        parts = JSON.parse(fresh.parts ?? '[]');
      }

      sendOk(res, {
        chunkIndex,
        eTag,
        bytesReceived: data.byteLength,
      });
    } catch (err: any) {
      sendServerFault(res, 500, 'INTERNAL', 'Internal error', err);
    }
  });

  // ---------------------------------------------------------------------------
  // POST /storage/upload/chunked/:uploadId/complete
  // ---------------------------------------------------------------------------
  mountFamilyRoute('post', `${basePath}/upload/chunked/:uploadId/complete`, async (req: IHttpRequest, res: IHttpResponse) => {
    try {
      // [commit f087c376f] Bound rather than discarded — see the commit door above.
      const authSession = await requireUploadSession(req, res);
      if (authSession === false) return;
      const writeContext: StorageWriteContext = { organizationId: authSession?.organizationId };
      const { uploadId } = req.params;
      const session = await store.getSession(uploadId);
      if (!session) {
        sendError(res, 404, 'UPLOAD_SESSION_NOT_FOUND', 'Upload session not found');
        return;
      }
      // [#22046] The session row names no user; it reaches its uploader
      // through `file_id`. Asked before the expiry stamp, the status writes
      // and the completion answer below.
      const file = await store.getFile(session.file_id);
      if (!requireUploader(authSession, file, res)) return;
      // [#22175] Both rows this door writes must be in the scoped writes'
      // reach — asked before the expiry stamp, which is the first of them.
      if (!requireStartingOrganization(writeContext, [session, file], 'chunked completion', uploadId, res)) return;

      const live = await expireIfPastDeadline(session, writeContext);
      if (live.status === 'expired') {
        sendError(
          res,
          410,
          'UPLOAD_SESSION_EXPIRED',
          `Upload session expired at ${live.expires_at}; start a new chunked upload`,
        );
        return;
      }

      // [#22313] The server is the guard, whatever the client lists. The
      // backend assembles the parts the SESSION holds — its own record of
      // every chunk the chunk door stored, with the eTag the backend answered
      // for it — never the request's list: a resuming client lists only the
      // chunks its own pass sent, and assembling that list completed a short
      // file with a `200`. The list is CHECKED against the record (a listed
      // chunk the upload does not hold, or holds with another eTag, is
      // refused), and the record against the declared size. Asked after the
      // expiry check and before the `completing` write, so a refused upload is
      // left in flight to be finished.
      const listed = listedParts(req.body?.parts);
      if (listed === null) {
        sendError(
          res,
          400,
          'INVALID_REQUEST',
          'parts must be an array of { chunkIndex, eTag } entries: chunkIndex a whole number, eTag the string the chunk upload answered',
        );
        return;
      }
      const verdict = judgeCompletion(session, listed);
      if (!verdict.ok) {
        sendError(res, INCOMPLETE_UPLOAD_STATUS, INCOMPLETE_UPLOAD_CODE, verdict.message, { details: verdict.details });
        return;
      }

      // [#33027] A completion sent again after one that succeeded (a client
      // retrying after it lost the `200`, as `resumeUpload` does) answers the
      // same `200` for the same file. It writes nothing and does not reach the
      // backend: the multipart was assembled and discarded by the first
      // completion, so the backend answered "session not found", the catch
      // below stamped `failed` over `completed`, and the uploader was told a
      // committed, downloadable file had failed. The request is still judged
      // above against the parts the upload holds, so a retry naming a chunk
      // the upload never held is refused as before.
      if (live.status === 'completed') {
        sendOk(res, completedUploadBody(session, file));
        return;
      }

      await store.updateSession(uploadId, { status: 'completing' }, writeContext);

      const partsForBackend = verdict.parts.map(p => ({
        partNumber: p.chunkIndex + 1,
        eTag: p.eTag,
      }));

      let finalKey = session.key;
      try {
        if (storage.completeChunkedUpload) {
          handUploadKeyToBackend(storage, uploadId, session.key);
          finalKey = await storage.completeChunkedUpload(uploadId, partsForBackend);
        }

        // Update file + session
        await store.updateFile(
          session.file_id,
          { status: 'committed', key: finalKey },
          writeContext,
        );
        await store.updateSession(uploadId, { status: 'completed' }, writeContext);
      } catch (completionErr) {
        // Terminal for THIS attempt, not a lock: nothing here reads `failed` as
        // a refusal, so a client that retries the same uploadId after a
        // transient backend blip runs the happy path again and overwrites it
        // with `completed`. What the stamp buys is that an attempt which is
        // NOT retried stops claiming to be in flight (#7667).
        await markSessionFailed(uploadId, writeContext);
        throw completionErr;
      }

      sendOk(res, completedUploadBody(session, { key: finalKey }));
    } catch (err: any) {
      sendServerFault(res, 500, 'INTERNAL', 'Internal error', err);
    }
  });

  // ---------------------------------------------------------------------------
  // GET /storage/upload/chunked/:uploadId/progress
  // ---------------------------------------------------------------------------
  mountFamilyRoute('get', `${basePath}/upload/chunked/:uploadId/progress`, async (req: IHttpRequest, res: IHttpResponse) => {
    try {
      // [commit f087c376f] Bound rather than discarded — the progress door can WRITE
      // (`expireIfPastDeadline` statuses the row `expired`), so it owes the
      // same context the other two write doors do.
      const authSession = await requireUploadSession(req, res);
      if (authSession === false) return;
      const writeContext: StorageWriteContext = { organizationId: authSession?.organizationId };
      const { uploadId } = req.params;
      const stored = await store.getSession(uploadId);
      if (!stored) {
        sendError(res, 404, 'UPLOAD_SESSION_NOT_FOUND', 'Upload session not found');
        return;
      }
      // [#22046] Same rule, same place: after the by-id read, before the
      // expiry write below and before the progress answer discloses the row.
      if (!requireUploader(authSession, await store.getFile(stored.file_id), res)) return;

      // [#22218] The expiry stamp is this door's only write, so the session
      // row must be in its reach only when the stamp is due. A read with
      // nothing to stamp has no reach to miss, and keeps answering the
      // uploader from any organization. Decided ONCE, so the question and the
      // stamp cannot disagree about the deadline.
      const due = expiryStampDue(stored);
      if (due && !requireStartingOrganization(writeContext, [stored], 'progress', uploadId, res)) return;

      // Progress REPORTS the expiry rather than refusing it: `expired` is a
      // declared member of `UploadProgressSchema.status`, and a resuming client
      // (the SDK's `resumeUpload` polls this first) needs to be told the
      // session is gone, not handed a 410 it has to interpret (#7667).
      const session = due ? await stampExpired(stored, writeContext) : stored;

      const uploadedChunks = session.uploaded_chunks ?? 0;
      const uploadedSize = session.uploaded_size ?? 0;
      const percentComplete = session.total_size > 0
        ? Math.min(100, Math.round((uploadedSize / session.total_size) * 100))
        : 0;

      sendOk(res, {
        uploadId: session.id,
        fileId: session.file_id,
        filename: session.filename,
        totalSize: session.total_size,
        uploadedSize,
        totalChunks: session.total_chunks,
        uploadedChunks,
        percentComplete,
        status: session.status,
        startedAt: session.started_at,
        expiresAt: session.expires_at,
      });
    } catch (err: any) {
      sendServerFault(res, 500, 'INTERNAL', 'Internal error', err);
    }
  });

  // The download doors' `purpose`: is this link taken away, or only shown
  // (`file-download-record.ts`)? `false`: the 400 was already sent.
  const purposeOf = (req: IHttpRequest, res: IHttpResponse): DownloadPurpose | undefined | false => {
    const purpose = declaredPurpose(req.query);
    if (purpose !== null) return purpose;
    sendError(res, 400, 'VALIDATION_ERROR', `purpose is one of ${DOWNLOAD_PURPOSES.map((p) => `'${p}'`).join(', ')}.`);
    return false;
  };

  // ---------------------------------------------------------------------------
  // GET /storage/files/:fileId/url
  //
  // The link is the same whatever `purpose` says; a download also leaves a
  // `download` row in the audit log, written after the answer.
  // ---------------------------------------------------------------------------
  mountFamilyRoute('get', `${basePath}/files/:fileId/url`, async (req: IHttpRequest, res: IHttpResponse) => {
    try {
      const purpose = purposeOf(req, res);
      if (purpose === false) return;
      const { fileId } = req.params;
      const file = await store.getFile(fileId);
      if (!file || !(await isServableForDownload(file))) {
        sendError(res, 404, 'FILE_NOT_FOUND', 'File not found or not downloadable');
        return;
      }

      const admission = await authorizeDownload(file, req, res);
      if (admission === false) return;
      if (admission.viewOnly) {
        refuseDownloadOfViewOnlyFile(res);
        return;
      }

      const url = await mintDownloadUrl(storage, file, admission.ttl);
      if (url === null) {
        // See the sibling branch on `GET /files/:fileId`: no adapter capability
        // means no download URL, and handing back an unmounted one is worse
        // than admitting it (#3641).
        sendError(res, 501, 'NOT_IMPLEMENTED', 'This storage adapter cannot issue download URLs');
        return;
      }

      // `{ success: true, data: { url } }` since #3689 — this route used to
      // answer a bare `{ url }`, the one success body on the surface that
      // carried no envelope at all.
      sendOk(res, { url });
      await recordServedFile?.(req, file, { door: 'json', purpose });
    } catch (err: any) {
      sendFileReadFailure(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // GET /storage/files/:fileId — stable redirect to the actual bytes.
  //
  // Frontend widgets (`ImageField`, `<img src>`, user avatars, org logos)
  // need a URL that:
  //   - is stable (won't expire — records may live for years)
  //   - serves the bytes directly when followed
  // The `/url` endpoint above returns JSON. This sibling endpoint resolves
  // to the same short-lived signed URL and 302-redirects so it can be used
  // verbatim in any browser context. It answers exactly as `/url` does
  // (`authorizeDownload`): a browser following it is judged by the session
  // cookie it carries, and only an `acl: 'public_read'` file is served to
  // a caller with none (#22431).
  // ---------------------------------------------------------------------------
  mountFamilyRoute('get', `${basePath}/files/:fileId`, async (req: IHttpRequest, res: IHttpResponse) => {
    try {
      const purpose = purposeOf(req, res);
      if (purpose === false) return;
      const { fileId } = req.params;
      const file = await store.getFile(fileId);
      if (!file || !(await isServableForDownload(file))) {
        sendError(res, 404, 'FILE_NOT_FOUND', 'File not found or not downloadable');
        return;
      }

      const admission = await authorizeDownload(file, req, res);
      if (admission === false) return;
      // [#46121] A picture on the page is its file's own address in an
      // `<img>`, so a person who may only view the file is still served an
      // image here. Every other type is viewed through the preview doors.
      if (admission.viewOnly && !(isInlineImage(file) && (await isSignedInSession(req)))) {
        refuseDownloadOfViewOnlyFile(res);
        return;
      }

      const url = await mintDownloadUrl(storage, file, admission.ttl);
      if (url === null) {
        // An adapter with neither `getPresignedDownload` nor `getSignedUrl`
        // cannot produce a download URL. This used to redirect to
        // `${basePath}/_local/file/<key>`, which no registrar mounts — a 302
        // straight into a 404 (#3641). Say so instead: the caller learns the
        // adapter is the limitation, rather than chasing a broken link.
        sendError(res, 501, 'NOT_IMPLEMENTED', 'This storage adapter cannot issue download URLs');
        return;
      }

      res.status(302).header('Location', url).send('');
      await recordServedFile?.(req, file, { door: 'redirect', purpose });
    } catch (err: any) {
      sendFileReadFailure(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // GET /storage/files/:fileId/preview/url and GET /storage/files/:fileId/preview
  //
  // The PDF copy of an Office file, through the same two doors the download
  // has: JSON `{ url }` and a 302 (a phone opens the PDF in a new tab, so it
  // needs an address a browser can follow). Both ask `isServableForDownload`
  // and `authorizeDownload` first, unchanged, so a caller is refused here with
  // exactly the status, code and message the download gives for the same file.
  // One difference, ADR-0138 D2: the `public_read` download is an anonymous
  // door class and the preview is not, so an unauthenticated request is
  // answered 401 before either is asked (`requirePreviewCaller`).
  // Only an admitted caller reaches the preview door (`preview-door.ts`). No
  // converter configured: `404 PREVIEW_NOT_CONFIGURED`, and no byte is read.
  //
  // The link is minted for the derived PDF with the source's TTL,
  // `application/pdf`, inline, named after the source plus `.pdf`. The doors
  // read no query parameter; any one is refused 400 before anything is read.
  //
  // objectstack#46121 — a caller who may view the file and not download it is
  // served here and refused at the download doors. For them these doors also
  // answer the types a browser renders in place (PDF, image, text, media),
  // and the two the Console draws itself (CSV, SVG), with a link to the file
  // itself; every other caller opens those through the download door, and is
  // answered here as before.
  //
  // objectstack#42573 — when the PDF of an OOXML workbook was converted from a copy
  // cut to the first rows of each sheet, the JSON door says so beside the
  // link: `{ status: 'ready', url, truncation: { maxSheetRows, maxWorkbookRows } }`
  // (`FilePreviewUrlResponseSchema`). The 302 door cannot carry it.
  //
  // objectstack#42570 — neither door waits for a conversion. While the copy is
  // being made the JSON door answers `202 { status: 'generating',
  // retryAfterSeconds, giveUpAfterSeconds }`, a success, and the 302 door,
  // which has no link to redirect to, `409 PREVIEW_GENERATING` with
  // `Retry-After`.
  // ---------------------------------------------------------------------------
  const sendPreviewRefusal = (req: IHttpRequest, res: IHttpResponse, refusal: PreviewRefusal): void => {
    const locale = preferredLocaleFromHeader(headerValue(req.headers?.['accept-language']));
    sendError(res, refusal.status, refusal.code, refusal.message, {
      userMessage: previewRefusalText(refusal.code, locale),
    });
  };

  const resolvePreviewUrl = async (
    req: IHttpRequest,
    res: IHttpResponse,
    door: 'json' | 'redirect',
  ): Promise<{ status: 'ready'; url: string; truncation?: PreviewTruncation } | PreviewGenerating | null> => {
    // ADR-0138 D2: an anonymous request is answered 401 first, before the
    // query, the file or the converter is looked at (`requirePreviewCaller`).
    const caller = await requirePreviewCaller(req, res);
    if (caller === false) return null;
    const query = Object.keys(req.query ?? {});
    if (query.length > 0) {
      sendError(
        res,
        400,
        'VALIDATION_ERROR',
        `The preview door takes no query parameter, and this request carries ${query.map((q) => `'${q}'`).join(', ')}. ` +
          'Name the file by its id in the path.',
      );
      return null;
    }
    const { fileId } = req.params;
    const file = await store.getFile(fileId);
    if (!file || !(await isServableForDownload(file))) {
      sendError(res, 404, 'FILE_NOT_FOUND', 'File not found or not downloadable');
      return null;
    }
    const admission = await authorizeDownload(file, req, res, caller);
    if (admission === false) return null;
    const { ttl, viewOnly } = admission;
    if (viewOnly) {
      if (caller === 'key') {
        refuseDownloadOfViewOnlyFile(res);
        return null;
      }
      // [#46121] The download door, which shows every other caller these types,
      // is closed to this one, so the file itself is shown from here: inline,
      // never as an attachment, for the types a browser renders in place. The
      // types the Console draws from the bytes get a link from the JSON door
      // only: followed as a redirect, it would save the file.
      if (isInlineContentType(file.mime_type) || (door === 'json' && isDrawnByConsole(file))) {
        const url = await mintDownloadUrl(storage, file, ttl);
        if (url === null) {
          sendError(res, 501, 'NOT_IMPLEMENTED', 'This storage adapter cannot issue download URLs');
          return null;
        }
        return { status: 'ready', url };
      }
    }

    const answer = await previewDoor.prepare(file);
    if (!answer.ok) {
      sendPreviewRefusal(req, res, answer);
      return null;
    }
    if (answer.status === 'generating') return answer;
    const url = await mintDownloadUrl(storage, { ...file, key: answer.key, name: `${file.name}.pdf`, mime_type: 'application/pdf' }, ttl);
    if (url === null) {
      sendError(res, 501, 'NOT_IMPLEMENTED', 'This storage adapter cannot issue download URLs');
      return null;
    }
    // An API key has no screen, so the PDF copy it is handed is a copy taken.
    if (caller === 'key') await recordServedFile?.(req, file, { door: 'preview', rendition: 'pdf' });
    return { status: 'ready', url, ...(answer.truncation ? { truncation: answer.truncation } : {}) };
  };

  mountFamilyRoute('get', `${basePath}/files/:fileId/preview/url`, async (req: IHttpRequest, res: IHttpResponse) => {
    try {
      const preview = await resolvePreviewUrl(req, res, 'json');
      if (preview === null) return;
      if (preview.status === 'generating') {
        const { status, retryAfterSeconds, giveUpAfterSeconds } = preview;
        sendOk(res, { status, retryAfterSeconds, giveUpAfterSeconds }, 202);
        return;
      }
      sendOk(res, preview);
    } catch (err: any) {
      sendFileReadFailure(res, err);
    }
  });

  mountFamilyRoute('get', `${basePath}/files/:fileId/preview`, async (req: IHttpRequest, res: IHttpResponse) => {
    try {
      const preview = await resolvePreviewUrl(req, res, 'redirect');
      if (preview === null) return;
      if (preview.status === 'generating') {
        res.header('Retry-After', String(preview.retryAfterSeconds));
        sendPreviewRefusal(req, res, previewRefusal('PREVIEW_GENERATING'));
        return;
      }
      res.status(302).header('Location', preview.url).send('');
    } catch (err: any) {
      sendFileReadFailure(res, err);
    }
  });

  // ---------------------------------------------------------------------------
  // GET /storage/files/:fileId/watermarked
  //
  // objectstack#46319 — a copy of the file that names the person who downloads
  // it and the time, marked now and kept nowhere. Whoever may read the file may
  // have it, so a person who may only view the file is served here too. The
  // mark has to name somebody: a signed-in session is asked for first, and an
  // API key gets none.
  //
  // It answers the bytes, never a link that would work for someone else, and
  // `no-store`. A PDF or a picture is marked itself; an Office file through the
  // PDF copy the online preview shows, so while that is being made the answer
  // is `202 { status: 'generating', … }`, as at `/preview/url`. A copy that
  // leaves something out says so in its name and in `INCOMPLETE_COPY_HEADER`.
  //
  // ⛔ No arm of this door answers the original. A file that cannot be marked is
  // refused with the reason.
  // ---------------------------------------------------------------------------
  mountFamilyRoute('get', `${basePath}/files/:fileId/watermarked`, async (req: IHttpRequest, res: IHttpResponse) => {
    try {
      const locale = preferredLocaleFromHeader(headerValue(req.headers?.['accept-language']));
      const refuse = (refusal: WatermarkedCopyRefusal): void => {
        if (refusal.retryAfterSeconds !== undefined) res.header('Retry-After', String(refusal.retryAfterSeconds));
        sendError(res, refusal.status, refusal.code, refusal.message, { userMessage: refusal.userMessage(locale) });
      };
      // No resolver wired fails closed: there would be nobody to name.
      if (!opts.resolveSession || extractApiKey(req.headers ?? {}) || !(await isSignedInSession(req))) {
        sendError(res, 401, 'AUTH_REQUIRED', 'A watermarked copy names the person who downloads it, so it takes a signed-in session');
        return;
      }
      const query = Object.keys(req.query ?? {});
      if (query.length > 0) {
        sendError(
          res,
          400,
          'VALIDATION_ERROR',
          `The watermarked copy takes no query parameter, and this request carries ${query.map((q) => `'${q}'`).join(', ')}.`,
        );
        return;
      }
      const file = await store.getFile(req.params.fileId);
      if (!file || !(await isServableForDownload(file))) {
        sendError(res, 404, 'FILE_NOT_FOUND', 'File not found or not downloadable');
        return;
      }
      if ((await authorizeDownload(file, req, res, 'person')) === false) return;
      const make = await watermarkedCopySource?.(req, file);
      if (!make) return refuse(watermarkedCopyRefusal('WATERMARKED_COPY_NOT_OFFERED'));

      const form = markedFormOf(file);
      if (form === 'none') return refuse(watermarkedCopyRefusal('WATERMARKED_COPY_TYPE_UNSUPPORTED'));
      let key = file.key;
      let sizeBytes: number | undefined = Number(file.size);
      let truncation: PreviewTruncation | undefined;
      if (form === 'preview') {
        const copy = await previewDoor.prepare(file);
        if (!copy.ok) return refuse(refusalOfPreview(copy.code));
        if (copy.status === 'generating') {
          const { status, retryAfterSeconds, giveUpAfterSeconds } = copy;
          sendOk(res, { status, retryAfterSeconds, giveUpAfterSeconds }, 202);
          return;
        }
        ({ key, truncation } = copy);
        sizeBytes = undefined; // the source's, not the PDF copy's
      }

      const copy = await make({
        ...(sizeBytes !== undefined && Number.isFinite(sizeBytes) ? { sizeBytes } : {}),
        read: () => storage.download(key),
      });
      if (!copy.ok) {
        return refuse(watermarkedCopyRefusal(copy.reason, copy));
      }
      const maxPages = previewConverter.state === 'configured' ? previewConverter.resolved.maxPages : undefined;
      const incomplete =
        form === 'preview'
          ? incompleteCopyHeader({ truncation, maxPages, pageCount: copy.pageCount })
          : undefined;
      for (const [name, value] of Object.entries(
        servedBytesHeaders({
          contentType: copy.contentType,
          filename: watermarkedCopyName(file.name, copy.contentType, { locale, incomplete: incomplete !== undefined }),
          disposition: 'attachment',
          bytes: copy.bytes,
        }),
      )) {
        res.header(name, value);
      }
      if (incomplete) res.header(INCOMPLETE_COPY_HEADER, incomplete);
      res.header('cache-control', 'private, no-store');
      res.header('content-length', String(copy.bytes.byteLength));
      res.send(Buffer.from(copy.bytes.buffer, copy.bytes.byteOffset, copy.bytes.byteLength));
      await recordServedFile?.(req, file, { door: 'watermarked', rendition: 'watermarked' });
    } catch (err: any) {
      sendServerFault(res, 500, 'INTERNAL', 'Internal error', err);
    }
  });

  // ---------------------------------------------------------------------------
  // [#30892] GET / PUT /storage/upload-links/:token — a single-use upload link
  //
  // Minted for a signed-in user by `createUploadLinkAs` (the MCP door's
  // `create_upload_link` tool) and opened by that same user, signed in: the
  // token AND the request's own session are both required. No session answers
  // 401 `AUTH_REQUIRED`, as every other storage door does, so this is not an
  // anonymous door (ADR-0138 D2); a session naming another user answers the
  // one unusable-link refusal and spends nothing. The GET answers the picker
  // page, the PUT spends the link on the body. What a link is bound to, who
  // the upload acts as, and how one use is enforced are the service's
  // (`record-file-access.ts`); these doors read no query parameter, carry
  // the bytes, and answer.
  // ---------------------------------------------------------------------------

  // [#32712] The language a link request is answered in: the request's own
  // (`Accept-Language`), else the workspace default for the signed-in user
  // (`localization` settings, read through the one resolver), else English.
  // The doors read no query parameter, so `?locale` is not a source here.
  const uploadLinkCopyFor = async (req: IHttpRequest, caller: StorageUploadSession | null): Promise<UploadLinkCopy> => {
    const asked = preferredLocaleFromHeader(headerValue(req.headers?.['accept-language']));
    if (asked !== undefined || caller === null || !uploadLinkWorkspaceLocale) return uploadLinkCopy(asked);
    let workspace: string | undefined;
    try {
      workspace = await uploadLinkWorkspaceLocale(caller);
    } catch {
      // A default that cannot be read is no default: the page is English.
      workspace = undefined;
    }
    return uploadLinkCopy(workspace);
  };

  // The signed-in user a link request carries, or `null` once the 401 is sent.
  // No resolver wired (a kernel without an auth service) fails CLOSED here,
  // unlike the bare-kernel upload doors: a link is minted for a user, so a
  // request whose user cannot be read can never be that user. A resolver that
  // throws fails closed too.
  const uploadLinkCaller = async (req: IHttpRequest, res: IHttpResponse): Promise<StorageUploadSession | null> => {
    let session: StorageUploadSession | null | undefined = null;
    if (opts.resolveSession) {
      try {
        session = await opts.resolveSession(req);
      } catch {
        session = null;
      }
    }
    if (session?.userId) return { userId: String(session.userId), organizationId: session.organizationId };
    const copy = await uploadLinkCopyFor(req, null);
    sendError(
      res,
      401,
      'AUTH_REQUIRED',
      'Sign in as the person this upload link was made for, then open the link again.',
      { userMessage: copy.signInRequired },
    );
    return null;
  };

  mountFamilyRoute('get', `${basePath}/${UPLOAD_LINK_SEGMENT}/:token`, async (req: IHttpRequest, res: IHttpResponse) => {
    let copy = uploadLinkCopy(undefined);
    try {
      const caller = await uploadLinkCaller(req, res);
      if (caller === null) return;
      copy = await uploadLinkCopyFor(req, caller);
      const door = getUploadLinkDoor?.();
      if (!door) {
        sendUnusableUploadLinkPage(res, UPLOAD_LINK_UNUSABLE_STATUS, copy);
        return;
      }
      let view: UploadLinkView;
      try {
        // [#32712] Ruling B′: the page names the record and the field for the
        // link's own user, read as that user now, in the page's language. A
        // record they can no longer read answers the one unusable-link page.
        view = await door.inspectUploadLink(String(req.params.token ?? ''), caller.userId as string, {
          names: { lang: copy.lang },
        });
      } catch (err) {
        if (isUnusableUploadLink(err)) {
          sendUnusableUploadLinkPage(res, UPLOAD_LINK_UNUSABLE_STATUS, copy);
          return;
        }
        throw err;
      }
      sendUploadLinkPage(res, view, copy);
    } catch (err: any) {
      if (relayUploadLinkRefusal(res, err, copy)) return;
      sendServerFault(res, 500, 'INTERNAL', 'Internal error', err);
    }
  });

  mountFamilyRoute('put', `${basePath}/${UPLOAD_LINK_SEGMENT}/:token`, async (req: IHttpRequest, res: IHttpResponse) => {
    let copy = uploadLinkCopy(undefined);
    try {
      const caller = await uploadLinkCaller(req, res);
      if (caller === null) return;
      copy = await uploadLinkCopyFor(req, caller);
      const door = getUploadLinkDoor?.();
      if (!door) {
        sendError(res, UPLOAD_LINK_UNUSABLE_STATUS, UPLOAD_LINK_UNUSABLE_CODE, UPLOAD_LINK_UNUSABLE_MESSAGE, {
          userMessage: copy.unusable,
        });
        return;
      }
      // The declared length first: this door refuses a body that declares more
      // than it takes before this door reads it, and a body with no declared
      // length is held to the same bound while it is read. The service judges
      // the bytes read again, before the link is spent, so an oversized upload
      // never uses it up. [#32747] A body is the page's several-file form only
      // when it says so (`multipart/form-data` carrying the form header) AND
      // the link takes several files; that form may declare up to as many
      // files as the link takes, each within the limit, plus the form's
      // framing. Any other body, on any link, is the file itself, whatever its
      // content type, under the one-file limit, with the checks and order it
      // had before links took several.
      //
      // The link itself is judged (open, unexpired and this caller's: the
      // judgement its spend makes first, a read that writes nothing) after
      // the declared length and BEFORE a byte of the body is read, so a link
      // the caller cannot use is refused with the body unread.
      const token = String(req.params.token ?? '');
      const { maxUploadBytes } = currentLimits();
      const declaredBody = declaredContentLength(req);
      let link: UploadLinkView | undefined;
      let linkRefusal: unknown;
      try {
        link = await door.inspectUploadLink(token, caller.userId as string);
      } catch (err) {
        linkRefusal = err;
      }
      const linkFiles =
        link !== undefined &&
        link.files.max > 1 &&
        isUploadLinkForm(req.headers?.['content-type'], req.headers?.[UPLOAD_LINK_FORM_HEADER])
          ? link.files
          : undefined;
      const formLimit =
        linkFiles !== undefined && maxUploadBytes !== undefined
          ? maxUploadBytes * linkFiles.max + UPLOAD_LINK_FORM_OVERHEAD_BYTES
          : undefined;
      const tooLarge =
        declaredBody === undefined
          ? null
          : formLimit !== undefined
            ? declaredBody > formLimit
              ? `The upload body is ${declaredBody} bytes, over the ${formLimit} bytes this link's upload can carry ` +
                `(${linkFiles!.max} files, each within the "Max upload size (MB)" storage setting).`
              : null
            : uploadSizeRefusal(declaredBody, maxUploadBytes, (n) => `The upload body is ${n} bytes`);
      if (tooLarge !== null) {
        sendError(res, UPLOAD_TOO_LARGE_STATUS, UPLOAD_TOO_LARGE_CODE, tooLarge, { userMessage: copy.tooLarge });
        return;
      }
      if (link === undefined) throw linkRefusal;
      if (linkFiles !== undefined) {
        const form = await uploadLinkFormBody(req, formLimit);
        if (form.refused) {
          sendError(res, UPLOAD_TOO_LARGE_STATUS, UPLOAD_TOO_LARGE_CODE, form.refused, { userMessage: copy.tooLarge });
          return;
        }
        const uploads = await uploadLinkFormFiles(form.body, linkFiles);
        if (!Array.isArray(uploads)) {
          sendError(res, uploads.status, uploads.code, uploads.message, { userMessage: copy.refused(uploads.message) });
          return;
        }
        const outcome = await door.consumeUploadLinkFiles(token, uploads, caller.userId as string);
        const fileIds = outcome.files.map((file) => file.fileId);
        sendOk(res, {
          fileId: fileIds[0],
          fileIds,
          files: outcome.files,
          ...(outcome.field !== undefined ? { field: outcome.field } : {}),
          ...(outcome.attachmentId !== undefined ? { attachmentId: outcome.attachmentId } : {}),
        });
        return;
      }
      const read = await readDoorBytes(req, maxUploadBytes);
      if (read === null) {
        const message = 'Binary body required: the file bytes, as the request body';
        sendError(res, 400, 'INVALID_REQUEST', message, { userMessage: copy.refused(message) });
        return;
      }
      if (read.over) {
        const message = uploadSizeRefusal(maxUploadBytes! + 1, maxUploadBytes, () => `The upload body is more than ${maxUploadBytes} bytes`)!;
        sendError(res, UPLOAD_TOO_LARGE_STATUS, UPLOAD_TOO_LARGE_CODE, message, { userMessage: copy.tooLarge });
        return;
      }
      const data = read.bytes;
      const outcome = await door.consumeUploadLink(
        token,
        {
          filename: uploadLinkFilename(req.headers?.['x-file-name']),
          mimeType: uploadLinkMimeType(req.headers?.['content-type']),
          data,
        },
        caller.userId as string,
      );
      sendOk(res, {
        fileId: outcome.fileId,
        // [#32747] Every answer names its ids as a list, one here.
        fileIds: [outcome.fileId],
        size: outcome.size,
        ...(outcome.field !== undefined ? { field: outcome.field } : {}),
        ...(outcome.attachmentId !== undefined ? { attachmentId: outcome.attachmentId } : {}),
      });
    } catch (err: any) {
      if (relayUploadLinkRefusal(res, err, copy)) return;
      sendServerFault(res, 500, 'INTERNAL', 'Upload failed', err);
    }
  });

  // ---------------------------------------------------------------------------
  // PUT /storage/_local/raw/:token — presigned raw upload (LocalStorageAdapter)
  // ---------------------------------------------------------------------------
  mountFamilyRoute('put', `${basePath}/_local/raw/:token`, async (req: IHttpRequest, res: IHttpResponse) => {
    try {
      const { token } = req.params;
      const localAdapter = storage as LocalStorageAdapter;
      if (!localAdapter.verifyToken) {
        sendError(res, 501, 'NOT_IMPLEMENTED', 'Presigned raw upload not supported by this adapter');
        return;
      }

      const payload = localAdapter.verifyToken(token, 'put');
      // [#22283] The local adapter's byte door for a presigned upload: the
      // declared length first, so an oversized body is refused before it is
      // read, then the bytes actually read — before `upload` stores them.
      // Judged against the limit in force NOW, whatever the URL was minted under.
      const { maxUploadBytes } = currentLimits();
      const bodyIs = (n: number) => `The upload body is ${n} bytes`;
      const declaredBody = declaredContentLength(req);
      if (declaredBody !== undefined && !requireWithinUploadLimit(declaredBody, maxUploadBytes, bodyIs, res)) return;
      // Held to the same limit while it is read, declared length or not.
      const read = await readDoorBytes(req, maxUploadBytes);
      if (read === null) {
        sendError(res, 400, 'INVALID_REQUEST', 'Binary body required');
        return;
      }
      if (read.over) {
        requireWithinUploadLimit(maxUploadBytes! + 1, maxUploadBytes, () => `The upload body is more than ${maxUploadBytes} bytes`, res);
        return;
      }
      const data = read.bytes;
      if (!requireWithinUploadLimit(data.byteLength, maxUploadBytes, bodyIs, res)) return;

      await storage.upload(payload.k, data, { contentType: payload.ct });
      // `{ ok: true, key }` until #3689. `ok` was a second, private word for
      // `success` on a route that is mounted under `/api/v1/storage` like any
      // other; the envelope now says it once. Nothing reads this body — the
      // SDK and the console both PUT here opaquely, exactly as they would an
      // S3 presigned URL, and check only the status — so the move is
      // observable to conformance tests and to curl, not to a caller.
      sendOk(res, { key: payload.k });
    } catch (err: any) {
      sendRawByteRouteFailure(res, err, 'Upload failed', { method: 'PUT', path: `${basePath}/_local/raw/:token` });
    }
  });

  // ---------------------------------------------------------------------------
  // GET /storage/_local/raw/:token — presigned raw download (LocalStorageAdapter)
  // ---------------------------------------------------------------------------
  mountFamilyRoute('get', `${basePath}/_local/raw/:token`, async (req: IHttpRequest, res: IHttpResponse) => {
    try {
      const { token } = req.params;
      const localAdapter = storage as LocalStorageAdapter;
      if (!localAdapter.verifyToken) {
        sendError(res, 501, 'NOT_IMPLEMENTED', 'Presigned download not supported by this adapter');
        return;
      }

      const payload = localAdapter.verifyToken(token, 'get');
      let data: Buffer;
      try {
        data = await storage.download(payload.k);
      } catch (readErr) {
        // [#24548] A valid link to a key that holds no file is the caller's
        // `404`, never a fault. Only that case: every other read failure
        // reaches the `catch` below and keeps its `500`.
        if (isMissingLocalFile(readErr)) {
          sendError(res, 404, 'FILE_NOT_FOUND', 'File not found');
          return;
        }
        throw readErr;
      }

      // The stored-bytes rule (`served-bytes-policy.ts`): inline only for the
      // allow-list and only for bytes that begin with their type's signature,
      // `nosniff` and the sandbox CSP on every answer. The token's filename,
      // when it carries one, names the browser's saved copy.
      for (const [name, value] of Object.entries(
        servedBytesHeaders({ contentType: payload.ct, filename: payload.n, disposition: payload.d, bytes: data }),
      )) {
        res.header(name, value);
      }
      res.header('content-length', String(data.byteLength));
      res.send(data);
    } catch (err: any) {
      sendRawByteRouteFailure(res, err, 'Download failed', { method: 'GET', path: `${basePath}/_local/raw/:token` });
    }
  });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** One entry of `sys_upload_session.parts`. `size` is recorded since #22283; rows written before it lack it. */
interface StoredChunkPart {
  chunkIndex: number;
  eTag: string;
  size?: number;
}

/**
 * [#22283] The bytes the upload holds in chunks OTHER than `chunkIndex` —
 * what the chunk door adds this chunk to before judging the limit.
 *
 * A chunk index sent again REPLACES its earlier bytes (the local adapter
 * rewrites `.parts/UPLOAD/INDEX`, S3 overwrites the part number), so a
 * client retrying a chunk whose answer it lost must not be judged as if the
 * upload held both copies. The latest size per index counts, and the index
 * being written now counts as this chunk alone.
 *
 * A session whose parts predate the recorded `size` (started before this
 * change, still inside its TTL) has no per-chunk sizes to sum, so it is judged
 * by its running `uploaded_size` — the upper bound the bytes cannot exceed.
 * That side refuses a retry near the limit rather than admitting an upload
 * over it, and it ends with that session.
 */
function bytesHeldByOtherChunks(parts: ReadonlyArray<StoredChunkPart>, chunkIndex: number, uploadedSize: number): number {
  if (parts.some((p) => typeof p.size !== 'number')) return uploadedSize;
  const latest = new Map<number, number>();
  for (const p of parts) latest.set(p.chunkIndex, p.size as number);
  latest.delete(chunkIndex);
  let held = 0;
  for (const size of latest.values()) held += size;
  return held;
}

/**
 * [#22313] The parts the upload HOLDS: one per chunk index, the latest entry
 * the record carries for it. A record written before #22313 can list an index
 * more than once (the chunk door appended every send); the later entry is the
 * one whose bytes the backend holds.
 */
function heldPartsByIndex(parts: ReadonlyArray<StoredChunkPart>): Map<number, StoredChunkPart> {
  const held = new Map<number, StoredChunkPart>();
  for (const p of parts) held.set(p.chunkIndex, p);
  return held;
}

/**
 * [#22313] The session's record and progress once the chunk door has stored
 * `part`. The chunk's index REPLACES its slot — the backend replaced its bytes
 * — so `uploadedChunks` is the number of distinct chunks held and a re-sent
 * chunk leaves both counts where they were.
 *
 * `uploadedSize` is the sum of the latest size per chunk. A session whose
 * record still carries a part with no size (started before #22283, still
 * inside its TTL) has no per-chunk sizes to sum, so it keeps its running total,
 * as {@link bytesHeldByOtherChunks} judges it — an upper bound that ends with
 * that session.
 */
function recordChunk(
  parts: ReadonlyArray<StoredChunkPart>,
  part: StoredChunkPart & { size: number },
  runningTotal: number,
): { parts: StoredChunkPart[]; uploadedChunks: number; uploadedSize: number } {
  const held = heldPartsByIndex(parts);
  held.set(part.chunkIndex, part);
  const next = [...held.values()].sort((a, b) => a.chunkIndex - b.chunkIndex);
  const sized = next.every((p) => typeof p.size === 'number');
  return {
    parts: next,
    uploadedChunks: next.length,
    uploadedSize: sized ? next.reduce((sum, p) => sum + (p.size as number), 0) : runningTotal + part.size,
  };
}

/**
 * [#22332] Whether two reads of one session row hold the same progress — the
 * three columns the chunk door's conditional write is compared on.
 */
function sameProgress(a: UploadSessionRecord, b: UploadSessionRecord): boolean {
  return (
    (a.parts ?? null) === (b.parts ?? null) &&
    (a.uploaded_chunks ?? null) === (b.uploaded_chunks ?? null) &&
    (a.uploaded_size ?? null) === (b.uploaded_size ?? null)
  );
}

/** One entry of a completion request's `parts` list. */
interface ListedPart {
  chunkIndex: number;
  eTag: string;
}

/**
 * [#22313] The completion request's `parts`, or `null` when it is not a list
 * of `{ chunkIndex, eTag }` — an entry the door cannot read is an entry it
 * cannot check. An absent list is an empty one, as it always was.
 */
function listedParts(raw: unknown): ListedPart[] | null {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) return null;
  for (const p of raw) {
    if (!p || typeof p !== 'object') return null;
    const { chunkIndex, eTag } = p as Record<string, unknown>;
    if (!Number.isInteger(chunkIndex) || typeof eTag !== 'string') return null;
  }
  return raw as ListedPart[];
}

/** What the completion door's refusal carries in `error.details` — chunk indexes are zero-based. */
interface IncompleteUploadDetails {
  /** The chunk count the upload declared at its start. */
  totalChunks: number;
  /** The byte count the upload declared at its start. */
  totalSize: number;
  /**
   * The bytes the chunks it holds come to — or, for a session whose record
   * predates per-chunk sizes, its running total, which they cannot exceed.
   */
  heldBytes: number;
  /** Declared chunks the upload does not hold: send these. */
  missingChunks: number[];
  /** Chunks the upload holds beyond its declared count. */
  unexpectedChunks: number[];
  /** Chunks the request lists that the upload does not hold. */
  unheldListedChunks: number[];
  /** Chunks the request lists with an eTag other than the one the upload holds for them. */
  mismatchedChunks: number[];
}

type CompletionVerdict =
  | { ok: true; parts: StoredChunkPart[] }
  | { ok: false; message: string; details: IncompleteUploadDetails };

const chunkList = (indexes: ReadonlyArray<number>): string =>
  `${indexes.length === 1 ? 'chunk' : 'chunks'} ${indexes.join(', ')}`;

/**
 * [#22313] Whether the chunked-completion door may assemble this upload, and
 * from which parts.
 *
 * The parts are the session's OWN record — every chunk the chunk door stored,
 * with the eTag the backend answered for it, which is all a backend needs to
 * assemble (S3's `CompleteMultipartUpload` takes part numbers and those eTags;
 * the local adapter reads the part files by number). The request's list is
 * checked against that record and never replaces it: it may omit a chunk the
 * upload holds (a resuming client lists only what its own pass sent), and it
 * may not name a chunk the upload does not hold, or name one with another
 * eTag.
 *
 * The record is then checked against what the upload declared: every chunk
 * index from 0 to `total_chunks - 1`, none beyond it, and sizes adding up to
 * `total_size` exactly. A session whose record predates per-chunk sizes is
 * judged by its running `uploaded_size`, an upper bound: below the declared
 * total it is certainly short.
 */
function judgeCompletion(session: UploadSessionRecord, listed: ReadonlyArray<ListedPart>): CompletionVerdict {
  const held = heldPartsByIndex(JSON.parse(session.parts ?? '[]') as StoredChunkPart[]);
  const totalChunks = Number(session.total_chunks);
  const totalSize = Number(session.total_size);

  const missingChunks: number[] = [];
  for (let i = 0; i < totalChunks; i++) if (!held.has(i)) missingChunks.push(i);
  const unexpectedChunks = [...held.keys()].filter((i) => !(i >= 0 && i < totalChunks)).sort((a, b) => a - b);

  const unheld = new Set<number>();
  const mismatched = new Set<number>();
  for (const p of listed) {
    const holding = held.get(p.chunkIndex);
    if (!holding) unheld.add(p.chunkIndex);
    else if (holding.eTag !== p.eTag) mismatched.add(p.chunkIndex);
  }
  const unheldListedChunks = [...unheld].sort((a, b) => a - b);
  const mismatchedChunks = [...mismatched].sort((a, b) => a - b);

  const parts = [...held.values()].sort((a, b) => a.chunkIndex - b.chunkIndex);
  const sized = parts.every((p) => typeof p.size === 'number');
  const heldBytes = sized ? parts.reduce((sum, p) => sum + (p.size as number), 0) : Number(session.uploaded_size ?? 0);
  const sizeAgrees = sized ? heldBytes === totalSize : heldBytes >= totalSize;

  const clauses: string[] = [];
  if (missingChunks.length > 0) {
    clauses.push(
      `It does not hold ${chunkList(missingChunks)} of the ${totalChunks} it declared (indexes are zero-based): ` +
        'upload the missing chunks, then complete again.',
    );
  }
  if (unexpectedChunks.length > 0) {
    clauses.push(`It holds ${chunkList(unexpectedChunks)}, beyond the ${totalChunks} it declared.`);
  }
  if (!sizeAgrees && missingChunks.length === 0 && unexpectedChunks.length === 0) {
    clauses.push(
      sized
        ? `The chunks it holds come to ${heldBytes} bytes, not the ${totalSize} bytes it declared.`
        : `The chunks it holds come to at most ${heldBytes} bytes, short of the ${totalSize} bytes it declared.`,
    );
  }
  if (unheldListedChunks.length > 0) {
    clauses.push(`The request lists ${chunkList(unheldListedChunks)}, which this upload does not hold.`);
  }
  if (mismatchedChunks.length > 0) {
    clauses.push(
      `The request lists ${chunkList(mismatchedChunks)} with an eTag other than the one this upload holds: ` +
        'list the eTag the last upload of that chunk answered, or upload it again.',
    );
  }
  if (clauses.length === 0 && sizeAgrees) return { ok: true, parts };

  return {
    ok: false,
    message: `This chunked upload cannot be completed. ${clauses.join(' ')} Nothing was assembled; the upload stays open until it expires.`,
    details: {
      totalChunks,
      totalSize,
      heldBytes,
      missingChunks,
      unexpectedChunks,
      unheldListedChunks,
      mismatchedChunks,
    },
  };
}

/**
 * [#24548] Why the single-shot commit door may not commit `file`, or `null`
 * when the storage backend holds its bytes.
 *
 * The door used to commit without asking, so a presigned upload whose byte PUT
 * failed or was never sent committed with the size it declared, and the
 * download door then handed out a URL for bytes nobody holds. Two questions,
 * both through members every adapter implements (`IStorageService`):
 *
 *  - `exists(key)` — the backend's own answer to "is anything stored under this
 *    key". Each adapter tells a missing object from a fault there (S3's `404`
 *    from `HeadObject`; a fault still throws, and the door answers it `500`).
 *  - `getInfo(key).size` against the size the upload declared — so a partial
 *    or wrong upload is refused as well. A row that declares no size has none
 *    to compare.
 *
 * The eTag a completion may carry is not compared: no adapter's `getInfo`
 * reports the stored object's ETag, so there is nothing to compare it with.
 *
 * Package-internal (not re-exported from `index.ts`): exported so the attach
 * verb's commit of an upload (`FileAttachmentService.attachUploadAs`) asks the
 * same question before it commits.
 */
export async function heldBytesRefusal(storage: IStorageService, file: FileRecord): Promise<string | null> {
  const remedy =
    'Send the file to its upload URL (start a new upload if that URL has expired), then complete again. ' +
    'The file stays pending until then.';
  if (!(await storage.exists(file.key))) {
    return `This upload cannot be completed: the storage backend holds no bytes for it. ${remedy}`;
  }
  if (file.size == null) return null;
  const declared = Number(file.size);
  if (!Number.isFinite(declared)) return null;
  const { size } = await storage.getInfo(file.key);
  if (size === declared) return null;
  return (
    `This upload cannot be completed: the storage backend holds ${size} bytes for it, ` +
    `not the ${declared} bytes it declared. ${remedy}`
  );
}

/**
 * The commit door's answer for a committed file — `FileUploadResponseSchema`'s
 * `data` (`@objectstack/spec/api`).
 */
function committedFileMetadata(file: FileRecord, fileId: string): Record<string, unknown> {
  return {
    // The opaque sys_file id — the value a file field stores as a
    // reference (ADR-0104 D3). Previously omitted, so a caller could not
    // learn the id to persist after committing an upload.
    fileId: file.id ?? fileId,
    path: file.key,
    name: file.name,
    size: file.size ?? 0,
    mimeType: file.mime_type ?? 'application/octet-stream',
    lastModified: file.updated_at ?? new Date().toISOString(),
    created: file.created_at ?? new Date().toISOString(),
    etag: file.etag,
  };
}

/**
 * The commit door's relay for a refused or failed attach: a declared `4xx` —
 * the attach verb's own refusals, the `sys_attachment` insert's gates (the
 * permission to create, `ATTACHMENT_PARENT_ACCESS`, `FILES_DISABLED`, a
 * `VALIDATION_FAILED` with its field details) — keeps its code, status,
 * message and details; a declared `5xx` keeps its code and status with this
 * door's generic text unless the producer declared the text for its caller;
 * anything else is a fault.
 */
function relayAttachFailure(res: IHttpResponse, err: unknown, path: string): void {
  const thrown = resolveThrownHttpError(err, 500);
  if (thrown.status < 500) {
    const declaredCode = demotedDeclaredCode(thrown);
    sendError(res, thrown.status, thrown.code, thrown.message, {
      ...(thrown.details ? { details: thrown.details } : {}),
      ...(declaredCode !== undefined ? { declaredCode } : {}),
      ...(thrown.userMessage !== undefined ? { userMessage: thrown.userMessage } : {}),
    });
    return;
  }
  const refusal = declaredRefusalMessage(err);
  if (refusal !== undefined) {
    sendError(res, thrown.status, thrown.code, refusal);
    return;
  }
  sendServerFault(res, thrown.status, thrown.code, 'Internal error', err, { method: 'POST', path });
}

/**
 * [#24548] Whether a local adapter read failed because no file is stored under
 * the key: Node's `ENOENT`, which `LocalStorageAdapter.download` passes through
 * unchanged. Nothing else — a key naming a directory, an unreadable root, any
 * other fault — is a missing file.
 */
function isMissingLocalFile(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'ENOENT';
}

/**
 * The signed-URL lifetime, in seconds, of a download a record's rule governs
 * ({@link StorageRoutesOptions.downloadTtl}'s default): five minutes.
 */
export const DEFAULT_DOWNLOAD_TTL = 300;

/** [#32712] A request header's one value: the first, when a transport hands a list. */
function headerValue(raw: string | string[] | undefined): string | undefined {
  const first = Array.isArray(raw) ? raw[0] : raw;
  return typeof first === 'string' ? first : undefined;
}

/** [#30892] Is `err` the one refusal an unusable upload link gets? */
function isUnusableUploadLink(err: unknown): boolean {
  const e = err as { code?: unknown; status?: unknown } | null;
  return !!e && e.code === UPLOAD_LINK_UNUSABLE_CODE && e.status === UPLOAD_LINK_UNUSABLE_STATUS;
}

/**
 * [#30892] Answer a refusal the upload-link service or a write it ran threw,
 * with the status and code it declared (ADR-0112), and say whether it did.
 * A 4xx is the caller's to read; a 5xx is relayed only for the two declared
 * outages (the authorization store's, and a `503` `SERVICE_UNAVAILABLE`),
 * so a fault's own text never reaches the link's holder — every other throw
 * is the route's `500`.
 *
 * [#32734] The declared status is `resolveThrownHttpError`'s
 * `declaredStatus`, which reads three limbs in order: `status`; then
 * `statusCode`, the spelling a lifecycle hook's refusal declares (the record
 * lock's `409 RECORD_LOCKED`, which reading `status` alone answered `500`);
 * then the validation shape (`code: 'VALIDATION_FAILED'` or a
 * `ValidationError`), which declares `400`. A throw carrying no string `code`
 * is not relayed, whatever it declares.
 *
 * [#32783] The code is the resolver's closed `code` (ADR-0112, the #9106
 * ruling: `error.code` is a closed vocabulary at every door), as
 * {@link relayAttachFailure} answers it: a registered spelling verbatim, and
 * an unregistered one as the code its status derives, with the producer's
 * spelling beside it as `declaredCode` ({@link demotedDeclaredCode}).
 *
 * [#32712] The page shows the refusal as `userMessage`, composed in the
 * request's language (`copy`): the producer's own user-facing text when it
 * marked one, else the page's sentence for the code (`upload-link-copy.ts`),
 * which names no record, object or field. `message` keeps the producer's
 * text, its own code prefix stripped the way the `/api/v1/data` door strips
 * it (`withoutDeclaredCodePrefix`).
 */
function relayUploadLinkRefusal(res: IHttpResponse, err: unknown, copy: UploadLinkCopy): boolean {
  if (isAuthzStoreUnavailableError(err)) {
    sendError(res, err.status, err.code, err.message, {
      userMessage: uploadLinkRefusalText(copy, err.status, err.code, err.message),
    });
    return true;
  }
  const e = err as { code?: unknown; message?: unknown } | null;
  if (!e || typeof e.code !== 'string') return false;
  const thrown = resolveThrownHttpError(err);
  const status = thrown.declaredStatus;
  if (status === undefined) return false;
  // The outage arm names its code as spelled: a 503 whose spelling is not
  // `SERVICE_UNAVAILABLE` stays a fault, though its status derives that code.
  const relayable = (status >= 400 && status < 500) || (status === 503 && thrown.declaredCode === 'SERVICE_UNAVAILABLE');
  if (!relayable) return false;
  // [#32712] The producer's own code prefix (`RECORD_LOCKED: …`) is off the
  // text, as the `/api/v1/data` door strips it: `code` carries the token.
  const stripped = typeof e.message === 'string' ? withoutDeclaredCodePrefix(e.message, err) : '';
  const message = stripped.length > 0 ? stripped : 'Upload refused';
  // [#32712] What the page shows: a text the producer marked for the user,
  // verbatim; else the page's own sentence for the code, in its language.
  const userMessage = declaredUserMessage(err) ?? uploadLinkRefusalText(copy, status, thrown.code, message);
  // [#32783] The closed code, and an unregistered spelling beside it.
  const declaredCode = demotedDeclaredCode(thrown);
  sendError(res, status, thrown.code, message, {
    userMessage,
    ...(declaredCode !== undefined ? { declaredCode } : {}),
  });
  return true;
}

/**
 * [#32747] Room for a several-file submit's form framing (boundaries, part
 * headers, the `count` field) beyond its files' own bytes, in the declared
 * body cap.
 */
const UPLOAD_LINK_FORM_OVERHEAD_BYTES = 64 * 1024;

/**
 * [#32747] Is the submit the page's several-file form: `multipart/form-data`
 * carrying {@link UPLOAD_LINK_FORM_HEADER}? A multipart body without it is a
 * file, as it was before links took several.
 */
function isUploadLinkForm(contentType: string | string[] | undefined, marker: string | string[] | undefined): boolean {
  const type = Array.isArray(contentType) ? contentType[0] : contentType;
  const mark = Array.isArray(marker) ? marker[0] : marker;
  return (
    typeof type === 'string' &&
    type.split(';')[0].trim().toLowerCase() === 'multipart/form-data' &&
    typeof mark === 'string' &&
    mark.trim().toLowerCase() === UPLOAD_LINK_FORM_HEADER_VALUE
  );
}

/**
 * Whether a body read was refused for size (`PAYLOAD_TOO_LARGE`): a read of
 * `req.body` refused by the transport's request-body limit, which bounds what
 * the HTTP door reads and not what this door accepts, or a `rawBody` read
 * refused past the bound this door stated (`maxBytes`).
 */
function isBodyTooLarge(err: unknown): boolean {
  return !!err && typeof err === 'object' && (err as { code?: unknown }).code === 'PAYLOAD_TOO_LARGE';
}

/**
 * The several-file form, bounded by this door's own form limit rather than the
 * transport's request-body limit. The form the transport parsed when it fits
 * within that limit; when the transport refused it for size, the form's bytes
 * read through `rawBody()` (a declared length over this door's limit was
 * already refused unread), judged against this door's limit, and parsed here.
 * `refused` names why the bytes read are over this door's limit.
 */
async function uploadLinkFormBody(
  req: IHttpRequest,
  formLimit: number | undefined,
): Promise<{ body: unknown; refused?: undefined } | { body?: undefined; refused: string }> {
  try {
    return { body: req.body };
  } catch (err) {
    if (!isBodyTooLarge(err) || !req.rawBody) throw err;
  }
  // Held to this door's form limit while it is read, declared length or not.
  const read = await readDoorBytes(req, formLimit);
  const overForm = (size: string) =>
    `The upload body is ${size} bytes, over the ${formLimit} bytes this link's upload can carry ` +
    '(its files, each within the "Max upload size (MB)" storage setting).';
  if (read?.over) return { refused: overForm(`more than ${formLimit}`) };
  const bytes = read!.bytes;
  if (formLimit !== undefined && bytes.byteLength > formLimit) return { refused: overForm(String(bytes.byteLength)) };
  const contentType = req.headers?.['content-type'];
  let parsed: FormData;
  try {
    parsed = await new Response(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), {
      headers: { 'content-type': String(Array.isArray(contentType) ? contentType[0] : contentType) },
    }).formData();
  } catch {
    // Not a readable form: the form checks below refuse it as one that names no files.
    return { body: {} };
  }
  // A name sent twice is kept as a list, which the form checks refuse.
  const body: Record<string, unknown> = {};
  for (const [key, value] of parsed.entries()) {
    const held = body[key];
    body[key] = held === undefined ? value : Array.isArray(held) ? [...held, value] : [held, value];
  }
  return { body };
}

/** [#32747] A form value that is a file: what a form parser hands for a file part. */
interface FormFilePart {
  name?: unknown;
  type?: unknown;
  arrayBuffer(): Promise<ArrayBuffer>;
}

function isFormFilePart(value: unknown): value is FormFilePart {
  return !!value && typeof value === 'object' && typeof (value as FormFilePart).arrayBuffer === 'function';
}

/** [#32747] Why a several-file form is refused before any of its parts is read. */
interface UploadLinkFormRefusal {
  status: number;
  code: StandardErrorCode | RegisteredErrorCode;
  message: string;
}

/**
 * [#32747] The files of a several-file submit, in the order sent, or the
 * reason the form is not one: `count` must name how many files it carries
 * (a whole number, at most what the link takes), and parts `file0` …
 * `fileN-1` must each be a file, with no other file part beside them, so a
 * part a parser dropped (or one sent twice under one name, of which a parser
 * keeps only the last) is refused rather than stored as fewer files than were
 * picked. Every one of those refusals comes before any part's bytes are read
 * here. A `count` over what the link takes gets the link's file-count
 * refusal; the service judges the exact count again before the spend.
 */
async function uploadLinkFormFiles(
  body: unknown,
  linkFiles: { min: number; max: number },
): Promise<UploadLinkUpload[] | UploadLinkFormRefusal> {
  const malformed = (message: string): UploadLinkFormRefusal => ({ status: 400, code: 'INVALID_REQUEST', message });
  const form = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const rawCount = form[UPLOAD_LINK_FORM_COUNT_FIELD];
  const countText = Array.isArray(rawCount) ? undefined : typeof rawCount === 'string' ? rawCount.trim() : undefined;
  const count = countText !== undefined && /^[0-9]{1,3}$/.test(countText) ? Number(countText) : NaN;
  if (!Number.isInteger(count) || count < 1) {
    return malformed(
      `A several-file upload is a form naming how many files it carries (${UPLOAD_LINK_FORM_COUNT_FIELD}) ` +
        `and each file as ${UPLOAD_LINK_FORM_FILE_PREFIX}0, ${UPLOAD_LINK_FORM_FILE_PREFIX}1, …`,
    );
  }
  if (count > linkFiles.max) {
    return {
      status: UPLOAD_LINK_FILE_COUNT_STATUS,
      code: UPLOAD_LINK_FILE_COUNT_CODE,
      message: uploadLinkFileCountMessage(linkFiles, count),
    };
  }
  const partName = new RegExp(`^${UPLOAD_LINK_FORM_FILE_PREFIX}(0|[1-9][0-9]*)$`);
  const fileParts = Object.entries(form).filter(([key, value]) => isFormFilePart(value) || partName.test(key));
  if (fileParts.length !== count) {
    return malformed(`The form names ${count} file(s) in ${UPLOAD_LINK_FORM_COUNT_FIELD} but carries ${fileParts.length}.`);
  }
  const parts: FormFilePart[] = [];
  for (let i = 0; i < count; i++) {
    const part = form[`${UPLOAD_LINK_FORM_FILE_PREFIX}${i}`];
    if (!isFormFilePart(part)) {
      return malformed(
        `The form carries no file ${UPLOAD_LINK_FORM_FILE_PREFIX}${i}: the files are ` +
          `${UPLOAD_LINK_FORM_FILE_PREFIX}0 … ${UPLOAD_LINK_FORM_FILE_PREFIX}${count - 1}.`,
      );
    }
    parts.push(part);
  }
  const uploads: UploadLinkUpload[] = [];
  for (const part of parts) {
    uploads.push({
      filename: uploadLinkFilename(typeof part.name === 'string' ? part.name : undefined),
      mimeType: uploadLinkMimeType(typeof part.type === 'string' ? part.type : undefined),
      data: Buffer.from(await part.arrayBuffer()),
    });
  }
  return uploads;
}

/** The longest file name an upload link stores, in characters. */
const UPLOAD_LINK_FILENAME_MAX = 255;

/**
 * [#30892] The upload's file name, from the page's `x-file-name` header
 * (URI-encoded so any name survives a header): the last path segment, with
 * control characters dropped and the length bounded. `upload` when none is
 * given or none survives.
 */
function uploadLinkFilename(raw: string | string[] | undefined): string {
  const first = Array.isArray(raw) ? raw[0] : raw;
  let name = typeof first === 'string' ? first : '';
  try {
    name = decodeURIComponent(name);
  } catch {
    // Not URI-encoded: taken as sent.
  }
  name = name.split(/[\\/]/).pop() ?? '';
  name = name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, UPLOAD_LINK_FILENAME_MAX);
  return name && name !== '.' && name !== '..' ? name : 'upload';
}

/** [#30892] The upload's media type, from `content-type` without parameters; anything that is not one is bytes. */
function uploadLinkMimeType(raw: string | string[] | undefined): string {
  const first = Array.isArray(raw) ? raw[0] : raw;
  const type = typeof first === 'string' ? first.split(';')[0].trim().toLowerCase() : '';
  return /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(type) ? type : 'application/octet-stream';
}

/**
 * A download URL for `file`, valid for `ttl` seconds: the adapter's presigned
 * download where it has one, else its signed URL, else `null` (the adapter
 * can issue none). Package-internal (not re-exported from `index.ts`); the two
 * download doors mint through it, and [#30892] so does the caller-scoped read
 * of a record's file, so all three hand out the same link.
 */
export async function mintDownloadUrl(storage: IStorageService, file: FileRecord, ttl: number): Promise<string | null> {
  const downloadOpts = { filename: file.name, contentType: file.mime_type };
  if (storage.getPresignedDownload) return (await storage.getPresignedDownload(file.key, ttl, downloadOpts)).downloadUrl;
  if (storage.getSignedUrl) return storage.getSignedUrl(file.key, ttl, downloadOpts);
  return null;
}

