// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Storage route ledger — the audited disposition of every HTTP route
 * `registerStorageRoutes` mounts, against what `@objectstack/client` can
 * express (#3636, tranche 3 of the #3563 audit).
 *
 * WHY THIS EXISTS. Tranches 1 and 2 ledgered the dispatcher
 * (`packages/runtime/src/route-ledger.ts`) and the REST server
 * (`packages/rest/src/rest-route-ledger.ts`). Both stop at their own package
 * boundary, and this surface is outside both: `StorageServicePlugin` reaches
 * for the `http-server` service and registers straight on `IHttpServer`, so
 * neither `RouteManager` nor `RestServer.getRoutes()` has ever seen these
 * routes. That left the SDK's ENTIRE storage surface — upload, chunked
 * upload, download-URL resolution — in the exact pre-#3563 posture: expressed,
 * working, and guarded by nothing.
 *
 * `storage-route-ledger.conformance.test.ts` fails when a storage route
 * appears with no ledger entry, and when an entry names a route the registrar
 * no longer mounts. The client half — every `sdk` row resolving to a real
 * method — lives in `packages/client/src/service-route-ledger-coverage.test.ts`,
 * next to the SDK it introspects, for the tranche-1 build-cycle reason: a
 * service→client package edge would be backwards.
 *
 * SCOPE & SHAPE. Rows carry full wire paths at the DEFAULT base
 * (`/api/v1/storage`); `StorageRoutesOptions.basePath` can move the whole
 * family, and the conformance test enumerates at the same default so the two
 * stay comparable. `GET {base}/_local/file/:key` is ABSENT because nothing
 * mounts it — and since #3641 nothing BUILDS it either. The three call sites
 * that used to are gone: the local adapter's upload descriptor simply omits
 * the optional `downloadUrl` (it cannot construct the real capability URL,
 * which is keyed by `sys_file.id` rather than the storage key), and the two
 * download routes now answer 501 when the adapter can produce no URL at all,
 * instead of handing back one that 404s.
 *
 * This module is package-internal (not exported from the index): it is the
 * guard's data, not public API. It must stay import-free — the client-side
 * guard imports it as a relative SOURCE file.
 */

/** Disposition of a single storage route. Same vocabulary as the REST ledger. */
export type StorageRouteDisposition =
  /** Expressed by the SDK — `client` names the method (dotted path). */
  | 'sdk'
  /** Should be in the SDK and is not — an open, acknowledged gap. */
  | 'gap'
  /** Deliberately not SDK surface (driver loopbacks, browser capability URLs). */
  | 'server-only'
  /** Public, unauthenticated browser-facing route. */
  | 'public'
  /** Server and client disagree on the shape — needs reconciliation. */
  | 'mismatch';

export interface StorageRouteLedgerEntry {
  /** `VERB /api/v1/storage/...` — full wire path at the default base. */
  route: string;
  /** Registrar family, for grouping and diff messages. */
  family: string;
  disposition: StorageRouteDisposition;
  /** Dotted method path on `ObjectStackClient` — required when disposition is `sdk`. */
  client?: string;
  /**
   * Name of the `@objectstack/spec/api` export declaring this route's response
   * PAYLOAD — the `data` of the shared `{ success, data }` envelope where the
   * route emits one, the whole body where it does not. The envelope itself is
   * not this field's business; `pnpm check:route-envelope` guards it
   * structurally, and a single field cannot describe both halves honestly.
   *
   * ABSENT MEANS "UNDECLARED", and that is the state of most of the mounted
   * surface: at the #3877 audit, 0 of 237 ledgered routes carried a schema
   * reference. #3877 ruled that authoring the ~190 missing ones is NOT
   * scheduled — a response schema is a product decision about what an endpoint
   * promises, and mass-producing them is precisely how declarations nobody
   * validated come to exist (the four defects #3676/#3833/#3847/#3870 fixed).
   * So this field is filled incrementally, as a family lands conformance
   * coverage or a route is touched for other reasons; a blank one changes no
   * behaviour and is not a defect.
   *
   * ⛔ DO NOT FILL A ROW THAT HAS NO CONFORMANCE COVERAGE. The field exists to
   * make "what does this route declare" queryable so #3877's Stage D ratchet
   * can demand coverage for it; a name written ahead of the test it points at
   * would BE the "declared but unverified" surface the programme exists to
   * remove. `packages/client/src/route-ledger-response-schema.test.ts` resolves
   * every name written here against the live `@objectstack/spec/api` exports,
   * so a typo or a retired schema fails loudly rather than rotting.
   *
   * A NAME rather than a live schema object, deliberately: this module stays
   * import-free — the client-side guards compile it as a relative SOURCE file,
   * and `zod` is not a dependency of every package that owns a ledger. The
   * resolution belongs in the guard that can import the spec, not in the data.
   */
  responseSchema?: string;
  /** One-line rationale. Required for every non-`sdk` disposition. */
  note?: string;
}

export const STORAGE_ROUTE_LEDGER: readonly StorageRouteLedgerEntry[] = [
  // ── presigned upload (the SDK's default upload path) ──────────────────────
  { route: 'POST /api/v1/storage/upload/presigned', family: 'upload-presigned', disposition: 'sdk', client: 'storage.getPresignedUrl',
    note: 'also step 1 of the composite storage.upload' },
  { route: 'POST /api/v1/storage/upload/complete', family: 'upload-presigned', disposition: 'sdk', client: 'storage.upload',
    note: 'step 3 of the composite upload; no standalone client method mints the commit on its own. With attachTo it also attaches the upload to a record as the caller (the console attachments panel); the SDK sends none' },

  // ── chunked / resumable upload ────────────────────────────────────────────
  { route: 'POST /api/v1/storage/upload/chunked', family: 'upload-chunked', disposition: 'sdk', client: 'storage.initChunkedUpload' },
  { route: 'PUT /api/v1/storage/upload/chunked/:uploadId/chunk/:chunkIndex', family: 'upload-chunked', disposition: 'sdk', client: 'storage.uploadPart' },
  { route: 'POST /api/v1/storage/upload/chunked/:uploadId/complete', family: 'upload-chunked', disposition: 'sdk', client: 'storage.completeChunkedUpload' },
  { route: 'GET /api/v1/storage/upload/chunked/:uploadId/progress', family: 'upload-chunked', disposition: 'sdk', client: 'storage.resumeUpload',
    note: 'progress is read as the first step of resumeUpload; the SDK exposes no bare progress poll' },

  // ── download ──────────────────────────────────────────────────────────────
  { route: 'GET /api/v1/storage/files/:fileId/url', family: 'download', disposition: 'sdk', client: 'storage.getDownloadUrl',
    note: 'JSON { success: true, data: { url } } — the authorization-gated signed-URL resolve. The dispatcher ledger points here because this protocol, not a dispatcher route, is the canonical storage surface the SDK speaks; the bare { url } it used to answer moved into the declared envelope' },
  { route: 'GET /api/v1/storage/files/:fileId', family: 'download', disposition: 'server-only',
    note: 'stable 302 to the same signed URL. This is the value objectql stamps into file/image field payloads (engine.ts buildFileValue), followed verbatim by <img src>/<a href> — a browser URL, not an SDK call. The SDK resolves via the /url sibling above.' },

  // ── Office preview (the PDF copy of an Office file) ───────────────────────
  { route: 'GET /api/v1/storage/files/:fileId/preview/url', family: 'preview', disposition: 'sdk', client: 'storage.getPreviewUrl',
    note: 'JSON { success: true, data } — 200 { status: \'ready\', url } with the signed URL of the derived PDF of an Office file, or 202 { status: \'generating\', retryAfterSeconds, giveUpAfterSeconds } while it is being made (the door never waits for a conversion); gated as the download (/files/:fileId/url) except that no anonymous caller is admitted (ADR-0138 D2: 401 AUTH_REQUIRED before anything is read, public_read files included), then by the preview door: 404 PREVIEW_NOT_CONFIGURED with no converter, else PREVIEW_* refusals carrying a userMessage' },
  { route: 'GET /api/v1/storage/files/:fileId/preview', family: 'preview', disposition: 'server-only',
    note: 'stable 302 to the same derived-PDF signed URL, or 409 PREVIEW_GENERATING with Retry-After while it is being made — a browser URL a phone opens in a new tab, not an SDK call; the SDK-shaped sibling is /preview/url above' },

  // ── watermarked copy (objectstack#46319) ──────────────────────────────────
  { route: 'GET /api/v1/storage/files/:fileId/watermarked', family: 'watermarked', disposition: 'server-only',
    note: 'the bytes of a copy that names the signed-in person who downloads it, marked at that moment and answered no-store; 202 { status: \'generating\', retryAfterSeconds, giveUpAfterSeconds } while the PDF copy of an Office file is being made; else a WATERMARKED_COPY_* refusal carrying a userMessage. The Console\'s download button follows it; an API key, which is what an SDK caller mostly holds, is refused 401, so there is no SDK method' },

  // ── single-use upload link (#30892) ───────────────────────────────────────
  { route: 'GET /api/v1/storage/upload-links/:token', family: 'upload-link', disposition: 'server-only',
    note: 'the page an upload link opens: a file picker that PUTs to the same address. Minted for a signed-in user by createUploadLinkAs (the MCP create_upload_link tool) and usable only by that user, signed in: no session answers 401 AUTH_REQUIRED (JSON), and a used, expired or unknown token, or another user\'s link, answers one 404 page. A usable one names no record, field or user. Written in the request\'s language (Accept-Language, else the workspace default, else English). HTML, not the JSON envelope: a browser page, never an SDK call.' },
  { route: 'PUT /api/v1/storage/upload-links/:token', family: 'upload-link', disposition: 'server-only',
    note: 'spends the link on the request body, for the signed-in user it was minted for (no session: 401 AUTH_REQUIRED): one conditional write turns it from open to used, then the file lands where the link is bound, written as that user (re-resolved now). Answers { success: true, data: { fileId, size, field | attachmentId } }; a used, expired or unknown token, or another user\'s link, answers 404 RESOURCE_NOT_FOUND, the same for all. A refusal carries userMessage, the sentence the page shows, in the page\'s language.' },

  // ── local-driver loopback (LocalStorageAdapter presign targets) ───────────
  { route: 'PUT /api/v1/storage/_local/raw/:token', family: 'local-driver', disposition: 'server-only',
    note: 'the uploadUrl LocalStorageAdapter mints for its own presign tokens. storage.upload does PUT it, but opaquely — via fetchImpl on whatever uploadUrl came back, exactly as it would an S3 presigned URL. HMAC-token-authorized, adapter-internal, never a named SDK method. Answers { success: true, data: { key } }; the { ok: true, key } it used to answer retired when every storage route moved to the declared envelope, `ok` being a private second word for `success`.' },
  { route: 'GET /api/v1/storage/_local/raw/:token', family: 'local-driver', disposition: 'server-only',
    note: 'ditto for download: the target of getPresignedDownload/getSignedUrl on the local adapter, handed to the browser as an opaque signed link.' },
];
