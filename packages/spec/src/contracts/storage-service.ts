// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * IStorageService - File Storage Service Contract
 * 
 * Defines the interface for file/object storage in ObjectStack.
 * Concrete implementations (S3, Azure Blob, Local FS, etc.)
 * should implement this interface.
 * 
 * Follows Dependency Inversion Principle - plugins depend on this interface,
 * not on concrete storage implementations.
 * 
 * Aligned with CoreServiceName 'storage' in core-services.zod.ts — the
 * canonical slot since the 2026-08-18 maintainer ruling on issue #9683
 * (「9683 file-storage 可以叫 storage」). 'file-storage' stays accepted as a
 * deprecated alias within v17; service-storage registers both names.
 */

import type { StandardErrorCode } from '../api/errors.zod';

/**
 * Options for uploading a file
 */
export interface StorageUploadOptions {
    /** MIME content type */
    contentType?: string;
    /** Custom metadata key-value pairs */
    metadata?: Record<string, string>;
    /** Access control level */
    acl?: 'private' | 'public-read';
}

/**
 * Metadata about a stored file
 */
export interface StorageFileInfo {
    /** File key/path */
    key: string;
    /** File size in bytes */
    size: number;
    /** MIME content type */
    contentType?: string;
    /** Last modified timestamp */
    lastModified: Date;
    /** Custom metadata */
    metadata?: Record<string, string>;
}

/**
 * Options for one page of `IStorageService.list()`.
 *
 * The whole point of this shape is that a truncated answer is IMPOSSIBLE to
 * mistake for a complete one — the defect that retired the old `list(prefix)`
 * (#5266 / #5540): the S3 adapter stopped at 1000 objects and returned an
 * array indistinguishable from "that is all of them".
 */
export interface StorageListOptions {
    /**
     * Continuation token taken verbatim from a previous page's `nextCursor`.
     * Omit for the first page.
     *
     * OPAQUE: never construct, parse, compare or persist-and-reinterpret one.
     * It encodes a position in the backend's key order, and an adapter refuses
     * a token it cannot decode (`VALIDATION_ERROR` / 400) rather than silently
     * restarting from the beginning — a silent restart is how a paging sweep
     * loops forever.
     */
    cursor?: string;
    /**
     * Maximum number of items in the returned page. Must be a positive
     * integer; anything else is refused (`VALIDATION_ERROR` / 400) rather than
     * clamped. Defaults to {@link DEFAULT_STORAGE_LIST_LIMIT}.
     *
     * Adapters resolve it through {@link resolveStorageListLimit} so every
     * backend answers an invalid `limit` the same way.
     */
    limit?: number;
}

/**
 * One page of `IStorageService.list()`.
 */
export interface StorageListPage {
    /**
     * The page's files, in ascending key order.
     *
     * A page is FULL (`items.length === limit`) unless it is the last one, so
     * an adapter that has to make several backend round-trips to fill a page
     * makes them — a caller never sees a short page that merely reflects the
     * backend's own page size.
     */
    items: StorageFileInfo[];
    /**
     * Continuation token for the next page — present **if and only if** more
     * items remain.
     *
     * ⚠️ Page until `nextCursor` is absent. Never infer completeness from
     * `items.length < limit`: under concurrent deletion a final `stat` can drop
     * an item from a page that still has a successor.
     */
    nextCursor?: string;
}

/**
 * Page size used when `StorageListOptions.limit` is omitted.
 *
 * 1000 is deliberately the same number as S3's `ListObjectsV2` `MaxKeys` cap —
 * the cap that used to truncate `list(prefix)` in silence. Here it truncates
 * nothing: the page comes back with a `nextCursor`, so the caller is told there
 * is more instead of having to guess.
 */
export const DEFAULT_STORAGE_LIST_LIMIT = 1000;

/**
 * Error code every adapter uses to refuse a malformed `list()` argument.
 *
 * Typed as `StandardErrorCode` so a misspelling fails `tsc` rather than
 * shipping a code `ApiErrorSchema` rejects (ADR-0112).
 */
const STORAGE_LIST_INVALID_ARGUMENT: StandardErrorCode = 'VALIDATION_ERROR';

/** An ADR-0112-enveloped refusal: `VALIDATION_ERROR` / 400. */
function storageListRefusal(message: string): Error {
    const err = new Error(message) as Error & { code?: string; status?: number };
    err.code = STORAGE_LIST_INVALID_ARGUMENT;
    err.status = 400;
    return err;
}

/**
 * Resolve `StorageListOptions.limit` into the page size an adapter must honour.
 *
 * Lives on the CONTRACT, not in each adapter, for the reason `list` was retired
 * in the first place: two adapters validating independently is two dialects
 * waiting to happen. Every backend — including third-party ones — gets the
 * default and the refusal from here.
 *
 * @throws `VALIDATION_ERROR` / 400 when `limit` is present and is not a
 * positive integer. Refused, never clamped: a clamped `limit: 0` would answer
 * an empty page that reads exactly like "this prefix is empty".
 */
export function resolveStorageListLimit(limit: number | undefined): number {
    if (limit === undefined) return DEFAULT_STORAGE_LIST_LIMIT;
    if (!Number.isInteger(limit) || limit < 1) {
        throw storageListRefusal(
            `storage list: 'limit' must be a positive integer (received ${String(limit)}).`,
        );
    }
    return limit;
}

/**
 * Encode a resume position (the last key of a page) as a `nextCursor`.
 *
 * Shared by every adapter so a cursor means ONE thing across backends: "resume
 * strictly after this key, in ascending key order". base64url is not security —
 * it exists so the token cannot be confused with a storage key and hand-built
 * by a caller who then depends on the encoding.
 */
export function encodeStorageListCursor(key: string): string {
    return Buffer.from(key, 'utf8').toString('base64url');
}

/**
 * Decode a `StorageListOptions.cursor` back into a resume key.
 *
 * @throws `VALIDATION_ERROR` / 400 when the token is not one this contract
 * issued. Node's base64url decoder is lenient — it drops characters it does not
 * recognise — so the decode is verified by re-encoding: without that check a
 * corrupted token silently decodes to a DIFFERENT key and the sweep resumes in
 * the wrong place, which is worse than refusing.
 */
export function decodeStorageListCursor(cursor: string): string {
    const decoded = Buffer.from(cursor, 'base64url').toString('utf8');
    if (decoded === '' || Buffer.from(decoded, 'utf8').toString('base64url') !== cursor) {
        throw storageListRefusal(
            `storage list: 'cursor' is not a continuation token issued by this contract.`,
        );
    }
    return decoded;
}

/**
 * Descriptor returned by `IStorageService.getPresignedUpload()`.
 *
 * Consumed by the client SDK to perform a direct browser-to-storage upload.
 * Maps 1:1 onto `PresignedUrlResponse.data` defined in
 * `packages/spec/src/api/storage.zod.ts`.
 */
export interface PresignedUploadDescriptor {
    /** Absolute URL the client should send the bytes to */
    uploadUrl: string;
    /** HTTP method to use (most adapters use PUT) */
    method: 'PUT' | 'POST';
    /** Headers the client must include in the upload request */
    headers?: Record<string, string>;
    /** Time-to-live in seconds */
    expiresIn: number;
    /** Optional preview / download URL once the file is committed */
    downloadUrl?: string;
}

/**
 * Descriptor returned by `IStorageService.getPresignedDownload()`.
 */
export interface PresignedDownloadDescriptor {
    /** Absolute URL the client can GET to retrieve the bytes */
    downloadUrl: string;
    /** Time-to-live in seconds */
    expiresIn: number;
}

/**
 * Presentation hints for a presigned download. Without these the served bytes
 * default to `application/octet-stream` with no filename, so a browser saves
 * the file under the opaque URL token instead of its real name. Callers that
 * know the file's metadata (e.g. the REST download routes, which have the
 * `sys_file` record) should pass it so the download carries a real name + type.
 */
export interface PresignedDownloadOptions {
    /** Original filename → `Content-Disposition` (the browser's save-as name). */
    filename?: string;
    /** Content type → `Content-Type` (defaults to `application/octet-stream`). */
    contentType?: string;
    /**
     * `inline` (the default) asks for an in-browser preview; `attachment` forces
     * a download. `inline` is a request, not a verdict: the storage service
     * answers it only for a type on its inline allow-list (raster images, PDF,
     * plain text, audio and video) and answers every other type, SVG and HTML
     * included, as an `attachment`.
     */
    disposition?: 'inline' | 'attachment';
}

export interface IStorageService {
    /**
     * Upload a file to storage
     * @param key - Storage key/path for the file
     * @param data - File content as Buffer or readable stream
     * @param options - Upload options (content type, metadata, ACL)
     */
    upload(key: string, data: Buffer | ReadableStream, options?: StorageUploadOptions): Promise<void>;

    /**
     * Download a file from storage
     * @param key - Storage key/path
     * @returns File content as Buffer
     */
    download(key: string): Promise<Buffer>;

    /**
     * Delete a file from storage
     * @param key - Storage key/path
     */
    delete(key: string): Promise<void>;

    /**
     * Check if a file exists in storage
     * @param key - Storage key/path
     * @returns True if the file exists
     */
    exists(key: string): Promise<boolean>;

    /**
     * Get metadata about a stored file
     * @param key - Storage key/path
     * @returns File info including size, content type, and last modified date
     */
    getInfo(key: string): Promise<StorageFileInfo>;

    /**
     * Enumerate the stored files whose key begins with `prefix`, one page at a
     * time.
     *
     * ## Lineage — read this before changing the signature
     *
     * The single-argument `list?(prefix): Promise< StorageFileInfo[] >` was
     * retired in #5540 / #5541 (ADR-0049 enforce-or-remove; the two-dialect
     * measurement is #5266): the local adapter listed ONE level deep and pushed
     * directories into the result as files, while the S3 adapter recursed and
     * stopped at 1000 objects without reading `IsTruncated` — one method, two
     * silently-incomplete answers. Both retirement notes reserved exactly one
     * route back, and this is it (#6781, cloud#1203 maintainer ruling option B):
     * cursor-shaped, with adapter-conformance cases proving both backends agree.
     *
     * ## The semantics an adapter must implement
     *
     * 1. **`prefix` is a raw key-string prefix, matched recursively** — S3
     *    `ListObjectsV2` semantics, which the local adapter emulates rather than
     *    the other way round. `list('a')` returns `a/b/c` AND `ab.txt`. ⚠️ To
     *    scope to a folder, pass the trailing slash: `list('a/')`. `list('t/1')`
     *    also matches `t/10/...`, which for a DELETING sweep is the difference
     *    between reclaiming one tenant and reclaiming eleven.
     * 2. **Only files come back.** Filesystem directories are never stat'd into
     *    results, and an S3 zero-byte directory marker (a key ending in `/`) is
     *    skipped — neither is downloadable, and returning one on one backend
     *    only is precisely the old dialect split.
     * 3. **Ascending key order**, stable across pages.
     * 4. **Pages are full** (`items.length === limit`) except the last: an
     *    adapter loops over its backend's own paging to fill one page.
     * 5. **`nextCursor` is present iff more items remain** (see
     *    {@link StorageListPage}).
     * 6. **No duplicates and no gaps** across a pagination run over an unchanged
     *    key set. Keys written or deleted mid-run may or may not appear.
     * 7. **`limit` and `cursor` are validated, not coerced** — see
     *    {@link resolveStorageListLimit} and {@link decodeStorageListCursor},
     *    which every adapter shares so the refusals cannot diverge.
     *
     * Optional, like every other capability on this contract: an adapter that
     * cannot enumerate simply omits it, and `SwappableStorageService` answers a
     * clear "does not support list()" for it. It is NOT a required member on
     * purpose — requiring it would break every third-party adapter, which is a
     * major-version act, and enumeration is genuinely optional for a backend.
     *
     * ⚠️ Prefer enumerating the RECORDS you wrote (`sys_file` / file-reference
     * rows, paginated through ObjectQL) when they exist. Bucket enumeration is
     * for the cases where they do not: reclaiming storage a deleted tenant left
     * behind, or GC-ing blobs whose index is the thing that went away.
     *
     * @param prefix - Raw key prefix; `''` enumerates everything.
     * @param options - Page size and continuation token.
     */
    list?(prefix: string, options?: StorageListOptions): Promise<StorageListPage>;

    /**
     * Generate a pre-signed URL for temporary access
     * @param key - Storage key/path
     * @param expiresIn - URL expiration time in seconds
     * @returns Pre-signed URL string
     */
    getSignedUrl?(key: string, expiresIn: number, options?: PresignedDownloadOptions): Promise<string>;

    // ==========================================
    // Presigned Upload / Download (browser-direct)
    // ==========================================

    /**
     * Generate a presigned upload descriptor that allows the browser to
     * upload bytes directly to the storage backend without proxying through
     * the API server.
     *
     * For S3-compatible backends this returns the actual signed PUT URL.
     * For local-filesystem backends this returns a server-mounted endpoint
     * (e.g. `/api/v1/storage/_local/raw/<token>`) that accepts the bytes
     * and writes them to the configured root directory.
     *
     * @param key - Storage key/path for the final file
     * @param expiresIn - Upload URL expiration time in seconds
     * @param options - Upload options (content type, metadata, ACL)
     * @returns Descriptor consumed by the client SDK
     */
    getPresignedUpload?(
        key: string,
        expiresIn: number,
        options?: StorageUploadOptions,
    ): Promise<PresignedUploadDescriptor>;

    /**
     * Generate a presigned download URL for the given key.
     * For local-filesystem backends this returns a server-mounted endpoint
     * that streams the file when accessed within the expiration window.
     *
     * @param key - Storage key/path
     * @param expiresIn - URL expiration time in seconds
     */
    getPresignedDownload?(key: string, expiresIn: number, options?: PresignedDownloadOptions): Promise<PresignedDownloadDescriptor>;

    // ==========================================
    // Chunked / Multipart Upload Methods
    // ==========================================

    /**
     * Initiate a chunked (multipart) upload session
     * @param key - Storage key/path for the final file
     * @param options - Upload options (content type, metadata, ACL)
     * @returns Upload session ID for use in subsequent chunk uploads
     */
    initiateChunkedUpload?(key: string, options?: StorageUploadOptions): Promise<string>;

    /**
     * Upload a single chunk of a multipart upload
     * @param uploadId - Multipart upload session ID
     * @param partNumber - Part number (1-based, per S3 convention)
     * @param data - Chunk content as Buffer
     * @returns ETag of the uploaded chunk for assembly
     */
    uploadChunk?(uploadId: string, partNumber: number, data: Buffer): Promise<string>;

    /**
     * Complete a chunked upload by assembling all parts
     * @param uploadId - Multipart upload session ID
     * @param parts - Ordered list of part numbers and their ETags
     * @returns Storage key/path of the assembled file
     */
    completeChunkedUpload?(uploadId: string, parts: Array<{ partNumber: number; eTag: string }>): Promise<string>;

    /**
     * Abort a chunked upload session and clean up uploaded parts
     * @param uploadId - Multipart upload session ID
     */
    abortChunkedUpload?(uploadId: string): Promise<void>;
}

/**
 * A kernel service that answers file-read authorization on behalf of an object
 * (ADR-0104 D3 wave 2). Named by that object's `fileAccessDelegate`.
 *
 * Exists because "can the caller READ the owning row?" — the storage service's
 * default question — is the wrong question for an object whose access is
 * mediated by a service rather than by row permissions. `sys_approval_action`
 * is the motivating case: it is deliberately unreadable to ordinary approver
 * positions, yet an approver must still be able to open a decision attachment.
 * The approvals service already knows who may see a request's history, so it
 * answers instead.
 *
 * One verdict answers two questions about a file owned by a record of that
 * object (the file's `ref_object` / `ref_id`):
 *
 *  - **Download.** May this caller download the file? The download door asks
 *    for the owning record, unless the caller uploaded the file.
 *  - **Metadata in a record read.** When a reader's own `sys_file` read is
 *    refused, may they see the file's name, size and type where a record read
 *    of that object returns it? Asked once per owning record on every such
 *    read, so an implementation runs on reads, not only on downloads. A denial
 *    leaves the field as the refused marker `{ id, metadataRefused: true }`.
 *
 * Implementations should apply the SAME rule that governs reading the record
 * through their own API — not a looser one. The delegate widens who can reach
 * the bytes and the file's metadata, so a permissive implementation is a data
 * leak of both.
 */
export interface IFileAccessDelegate {
    /**
     * May this caller read the files owned by `recordId` on the delegating
     * object — download them, and, when the caller's own `sys_file` read is
     * refused, see their name, size and type in a record read? Called by the
     * download door, and once per owning record on each such record read, with
     * the caller's execution context. Return `false` (never throw) to deny; a
     * throw is treated as a denial too, since authorization must fail closed.
     */
    authorizeFileRead(recordId: string, context: unknown): Promise<boolean>;

    /**
     * [#46121, #46397] What a download of the files of `recordId`, a row of the
     * delegating object, is judged on. Asked where an organization restricts
     * downloads, after the caller was found to read the file, with the caller's
     * execution context. The caller may download it when either holds:
     *
     *  - `own`: the row is the caller's in its own right, whatever it is about,
     *    such as a mail in a mailbox they own;
     *  - they read and may edit one of `records`, the records the row is about:
     *    the record under approval, or each record a mail is linked to.
     *
     * So may the file's uploader and the platform administrator; anyone else
     * only views it. No record and no `own` is nobody's to download.
     *
     * Only a platform object's delegate is asked (a name under `sys_`, `cloud_`
     * or `ai_`; `hasPlatformObjectPrefix`). The files of any
     * other object follow who may edit the row, whatever its delegate answers.
     * Leave it out when a platform object's rows are about no record: its files
     * are then downloaded by whoever may read them. A throw refuses the download.
     */
    downloadBasis?(
        recordId: string,
        context: unknown,
    ): Promise<{ own?: boolean; records: Array<{ object: string; recordId: string }> }>;
}

// ==========================================
// Server-side attach: store bytes, attach them to a record (#23306)
// ==========================================

/**
 * Service-registry slot for {@link IFileAttachmentService}.
 *
 * `@objectstack/service-storage` registers it: that package owns `sys_file`
 * and `sys_attachment` and runs every gate on them. A slot of its own, not a
 * member of {@link IStorageService}: that contract is the blob store a
 * storage ADAPTER implements (the local and S3 adapters, a third party's), and
 * none of them holds the data engine this verb writes rows through.
 */
export const FILE_ATTACHMENT_SERVICE = 'file-attachments' as const;

/** What {@link IFileAttachmentService.attachFile} stores, and where it attaches it. */
export interface AttachFileInput {
    /**
     * The parent record's object, by its short name. The object must declare
     * `enable: { files: true }`, the opt-in every attachment of it needs.
     */
    parentObject: string;
    /** The parent record's id. */
    parentId: string;
    /**
     * The organization the caller acts in, or `null` for a caller that acts in
     * none (a single-tenant deployment, a platform-wide job). Required, so that
     * acting in no organization is stated, never a field left out.
     *
     * With an organization, the parent must belong to it or to none (a global
     * record); a parent walled into another organization is refused as not
     * found. Both rows are written in the parent's own organization when it has
     * one, and otherwise in this one.
     */
    organizationId: string | null;
    /** The file name an attachment list shows. Its extension is kept on the storage key. */
    filename: string;
    /** The file's media type. */
    mimeType: string;
    /**
     * The bytes. Their length is judged against the deployment's upload size
     * limit (the `max_upload_mb` storage setting) before anything is stored.
     */
    data: Buffer;
}

/** What {@link IFileAttachmentService.attachFile} wrote. */
export interface AttachedFile {
    /** The new `sys_file` row's id: the opaque file id the download doors take. */
    fileId: string;
    /** The new `sys_attachment` row's id. */
    attachmentId: string;
    /** The number of bytes stored. */
    size: number;
}

/**
 * The server-side door that stores bytes and attaches them to a record: one
 * `sys_file` row and one `sys_attachment` row linking it to the parent.
 *
 * For a producer with no browser upload in front of it (inbound mail, an
 * import, generated output), so it acts as the SYSTEM, not as a user: there is
 * no caller whose edit access to the parent could be asked. What it does run is
 * what every attachment of the parent runs, through the same code: the upload
 * size limit the REST upload doors apply, the parent's organization, and every
 * gate that judges a `sys_attachment` insert, the `enable.files` opt-in among
 * them.
 *
 * Refusals carry `code` and `status` (ADR-0112):
 *  - `VALIDATION_ERROR` / 400: a malformed input;
 *  - `PAYLOAD_TOO_LARGE` / 413: the bytes are over the upload size limit,
 *    refused before anything is stored, with the REST upload doors' own answer;
 *  - `RECORD_NOT_FOUND` / 404: no such parent record, or one walled into
 *    another organization than `organizationId`;
 *  - `FILES_DISABLED` / 403: the parent object does not declare
 *    `enable: { files: true }`;
 *  - any other refusal a gate on the `sys_attachment` insert raises, unchanged;
 *  - `SERVICE_UNAVAILABLE` / 503: no data engine is wired, or the kernel has
 *    not finished booting. It serves once `kernel:bootstrapped` has fired —
 *    after every plugin's `kernel:ready` handler has installed its gates.
 *
 * ⛔ No refusal leaves a committed `sys_file`. The row is written `pending`
 * before the bytes, so the platform's pending-upload retention can reclaim
 * both if the process dies mid-call, and turns `committed` only in the same
 * transaction as the `sys_attachment` insert. A refused call removes the
 * bytes and the row before it throws.
 */
export interface IFileAttachmentService {
    /** Store `input.data` and attach it to the parent record, as one file and one attachment. */
    attachFile(input: AttachFileInput): Promise<AttachedFile>;
}

// ==========================================
// Server-side field files: store bytes a record's file field will own (#25779)
// ==========================================

/**
 * Service-registry slot for {@link IFieldFileService}.
 *
 * `@objectstack/service-storage` registers it, beside
 * {@link FILE_ATTACHMENT_SERVICE}: that package owns `sys_file` and the
 * field-reference ownership it keeps (ADR-0104 D3 wave 2). The seed loader
 * reaches it to store a file a seed record writes into a file field
 * (`seedFile(path)`, `@objectstack/spec/data`).
 */
export const FIELD_FILE_SERVICE = 'field-files' as const;

/** What {@link IFieldFileService.storeFile} stores. */
export interface StoreFieldFileInput {
    /**
     * The organization the file is stored in, or `null` for none. Required, so
     * that storing in no organization is stated, never a field left out. The
     * record that will own the file is written in the same organization.
     */
    organizationId: string | null;
    /** The file name a download is saved as. Its extension is kept on the storage key. */
    filename: string;
    /** The file's media type. */
    mimeType: string;
    /**
     * The bytes. Their length is judged against the deployment's upload size
     * limit (the `max_upload_mb` storage setting) before anything is stored.
     */
    data: Buffer;
    /**
     * Provenance the stored file keeps (on `sys_file.metadata`), read back by
     * {@link IFieldFileService.describeFiles}: the seed loader records the seed
     * file path and the SHA-256 of the bytes, so a later load can tell an
     * unchanged file from a changed one.
     */
    metadata?: Record<string, string>;
}

/** What {@link IFieldFileService.storeFile} stored. */
export interface StoredFieldFile {
    /** The new `sys_file` row's id: the value a file field holds. */
    fileId: string;
    /** The number of bytes stored. */
    size: number;
}

/** The (object, record, field) slot that owns a field file (ADR-0104 D3 wave 2). */
export interface FieldFileSlot {
    /** The owning record's object, by its short name. */
    object: string;
    /** The owning record's id. */
    recordId: string;
    /** The file-class field on that record whose value is the file's id. */
    field: string;
}

/** One stored file, as {@link IFieldFileService.describeFiles} answers it. */
export interface FieldFileDescription {
    /** The `sys_file` row's id. */
    fileId: string;
    /** The file name a download is saved as. */
    name: string;
    /** The file's media type, or `null` when none was recorded. */
    mimeType: string | null;
    /** `pending` until a record owns it; `deleted` for a tombstone in its grace window. */
    status: 'pending' | 'committed' | 'deleted';
    /** The slot that owns the file, or `null` while none does. */
    owner: FieldFileSlot | null;
    /** The provenance {@link StoreFieldFileInput.metadata} recorded; `{}` when none. */
    metadata: Record<string, string>;
}

/**
 * The server-side door for a FILE FIELD's file: store bytes as a `sys_file`
 * no record owns yet, then hand that file to the record whose field holds its
 * id — the ownership an upload gets when a record write references it.
 *
 * For a producer with no upload in front of it — the seed loader, which writes
 * the files a package ships (`seedFile(path)`) — so it acts as the SYSTEM:
 * there is no caller whose read of the file could be asked. What it does run is
 * what an upload runs: the upload size limit, the organization the file is
 * stored in, and the storage key layout of the upload doors.
 *
 * Refusals carry `code` and `status` (ADR-0112):
 *  - `VALIDATION_ERROR` / 400: a malformed input;
 *  - `PAYLOAD_TOO_LARGE` / 413: the bytes are over the upload size limit,
 *    refused before anything is stored;
 *  - `RESOURCE_CONFLICT` / 409: `claimFiles` named a file another slot owns,
 *    or a file an attachment holds — a file keeps the holder that took it
 *    first, and it is never transferred;
 *  - `RECORD_NOT_FOUND` / 404: `claimFiles` named a file that does not exist
 *    in the organization;
 *  - `SERVICE_UNAVAILABLE` / 503: no data engine is wired into this kernel.
 *
 * A stored file stays `pending` until `claimFiles` commits it, so a file whose
 * record never lands is reclaimed — row and bytes — by the platform's
 * pending-upload retention.
 */
export interface IFieldFileService {
    /** Store `input.data` as a `pending` `sys_file` no record owns yet. */
    storeFile(input: StoreFieldFileInput): Promise<StoredFieldFile>;
    /**
     * The files among `fileIds` that exist in `organizationId` (every
     * organization's, for `null`), by id. An id missing from the answer names
     * no file there.
     */
    describeFiles(fileIds: readonly string[], organizationId: string | null): Promise<Map<string, FieldFileDescription>>;
    /**
     * Make `slot` the owner of exactly `fileIds`: each one is committed and
     * owned by the slot, and every other file the slot owned is released, as a
     * record write that replaces the field's value releases it. Idempotent: a
     * file the slot already owns, committed, is left as it is.
     */
    claimFiles(slot: FieldFileSlot, fileIds: readonly string[], organizationId: string | null): Promise<void>;
}
