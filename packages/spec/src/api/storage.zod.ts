// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { BaseResponseSchema } from './contract.zod';
import { FileMetadataSchema } from '../system/object-storage.zod';

/**
 * Storage Service Protocol
 * 
 * Defines the API contract for client-side file operations.
 * Focuses on secure, direct-to-cloud uploads (Presigned URLs)
 * rather than proxying bytes through the API server.
 */

// ==========================================
// Requests
// ==========================================

import { lazySchema } from '../shared/lazy-schema';

/**
 * Upload Scope Enum
 *
 * The storage scope a new uploaded file is filed under — the ONE list the two
 * upload requests below, the `scope` select of the `sys_file` object
 * (`@objectstack/service-storage`, which builds its options from this enum)
 * and the two upload-starting doors share (#22470). The doors refuse any other
 * value with `400 INVALID_REQUEST`, naming these values, before a file record,
 * an upload URL or a backend upload exists.
 *
 * `attachments` files the upload under the record attachments surface, whose
 * join rows are its only referrers. `public` is not a member: it never made a
 * file publicly readable and was retired (#22443) — anonymous download is a
 * stored file record's `acl: 'public_read'` (ADR-0104).
 *
 * Distinct from `StorageScopeSchema` (`system/object-storage.zod.ts`), which
 * classifies a storage configuration's area and is not read by any upload.
 */
export const UploadScopeSchema = lazySchema(() => z.enum([
  'user',
  'tenant',
  'private',
  'temp',
  'attachments',
]).describe('Storage scope an uploaded file is filed under'));

export type UploadScope = z.input<typeof UploadScopeSchema>;

// The upload requests' `scope` — the scope a new `sys_file` row is filed under
// (`service-storage` stores it and prefixes the storage key with it), closed to
// `UploadScopeSchema` (#22470).
//
// Not an access setting, and it never was (#22443): the download doors judge a
// file by its `acl`, the `attachments` scope and field ownership alone, so the
// upload doors refuse `public` by name rather than store a private file under a
// name that says otherwise. Anonymous download is a file's `acl: 'public_read'`
// (ADR-0104), set on the stored file record — these requests carry no `acl`,
// and every upload is stored private. Module-private and written with `//`:
// prose the two `scope` describes consume, not documented surface.
const UPLOAD_SCOPE_DESCRIPTION =
  'Storage scope the new file is filed under (default user; attachments for the record attachments '
  + 'surface). Not an access setting: the upload doors refuse public, and a file is served without '
  + "sign-in only when its stored file record carries acl 'public_read' (ADR-0104). The upload request "
  + 'carries no acl; every upload is stored private.';

export const GetPresignedUrlRequestSchema = lazySchema(() => z.object({
  // [#27598] What the presigned door refuses, declared: an empty `filename` or
  // `mimeType` (400 INVALID_REQUEST, as the chunked-init sibling declares
  // since #27801), and a `size` that is not a whole, non-negative byte count.
  filename: z.string().min(1).describe('Original filename (non-empty)'),
  mimeType: z.string().min(1).describe('File MIME type (non-empty)'),
  size: z.number().int().min(0).describe('File size in bytes: a non-negative whole number (0 is an empty file)'),
  scope: UploadScopeSchema.default('user').describe(UPLOAD_SCOPE_DESCRIPTION),
  bucket: z.string().optional().describe('Specific bucket override (admin only)'),
}));

export const CompleteUploadRequestSchema = lazySchema(() => z.object({
  fileId: z.string().describe('File ID returned from presigned request'),
  eTag: z.string().optional().describe(
    'ETag the client reports for the uploaded object. Stored on the file record as sent and not compared '
    + 'with anything: no storage adapter reports a stored object\'s ETag. Before committing, the door checks '
    + 'that the storage backend holds bytes under the file\'s key and, when the upload declared a size, '
    + 'that the held size equals it.',
  ),
  // The attach verb of the record attachments surface: the commit and the
  // `sys_attachment` insert run as one unit, as the caller, in this call —
  // `FileAttachmentService.attachUploadAs` (`@objectstack/service-storage`).
  attachTo: z.object({
    parentObject: z.string().min(1).describe('Object of the record the file is attached to (enable.files: true)'),
    parentId: z.string().min(1).describe('Id of the record the file is attached to'),
  }).optional().describe(
    'Attach the uploaded file to this record in the same call, as the signed-in caller: the commit and the '
    + 'attachment row are one unit, and the answer carries the new attachmentId. Only the uploader\'s own '
    + 'pending upload in the attachments scope can be attached this way. The attachment is judged as the '
    + 'caller\'s own create: the permission to create an attachment, edit access to the record, and the '
    + 'record object\'s enable.files opt-in. A refused attach leaves the upload pending and uncommitted.',
  ),
  // The "new version" verb of the same surface: the attachment keeps its row and
  // moves to the uploaded file, and the file it named stays as an earlier
  // version — `FileAttachmentService.uploadNewVersionAs`
  // (`@objectstack/service-storage`). The door refuses it beside `attachTo`; a
  // `.refine()` would say so here and not in the published JSON Schema.
  newVersionOf: z.object({
    attachmentId: z.string().min(1).describe('Id of the sys_attachment row the file is the next version of'),
    note: z.string().max(1024).optional().describe('What changed in this version, kept with it'),
    expectedFileId: z.string().min(1).optional().describe(
      'The file the client last saw as the attachment\'s current one. When the attachment names another file '
      + 'by now, the call is refused 409 ATTACHMENT_VERSION_CHANGED and nothing is replaced unseen.',
    ),
  }).optional().describe(
    'Make the uploaded file the next version of this attachment in the same call, as the signed-in caller. '
    + 'The attachment keeps its id, uploader and place in the list and names the new file; the file it named '
    + 'stays as an earlier version. Judged as attachTo is, on the record the attachment is on. Of two uploads '
    + 'made at once one becomes the next version, and the other is refused 409 ATTACHMENT_VERSION_CHANGED and '
    + 'stays pending. The door refuses a request that carries both this and attachTo (400).',
  ),
}));

// ==========================================
// Responses
// ==========================================

export const PresignedUrlResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  data: z.object({
    uploadUrl: z.string().describe('PUT/POST URL for direct upload'),
    downloadUrl: z.string().optional().describe('Public/Private preview URL'),
    fileId: z.string().describe('Temporary File ID'),
    method: z.enum(['PUT', 'POST']).describe('HTTP Method to use'),
    headers: z.record(z.string(), z.string()).optional().describe('Required headers for upload'),
    // `externalVocabulary` mirror (#14478 ruling B): this is the AWS SDK
    // presigner's own option name, carried end to end — `storage-routes.ts`
    // holds it as `expiresIn`, the adapter interface takes it as
    // `getSignedUrl(key, expiresIn, …)`, and `s3-storage-adapter.ts` hands it
    // to `getSignedUrl(client, cmd, { expiresIn })`. Renaming only where the
    // value surfaces to the client would leave one name for one number.
    expiresIn: z.number().describe('URL expiry in seconds')
      .meta({ externalVocabulary: 'AWS S3 presigned URL `expiresIn` (@aws-sdk/s3-request-presigner)' }),
  }),
}));

export const FileUploadResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  data: FileMetadataSchema.extend({
    attachmentId: z.string().optional().describe(
      'Id of the sys_attachment row the commit created (attachTo) or moved to the new file (newVersionOf)',
    ),
    versionNumber: z.number().int().min(1).optional().describe(
      'The number of the version the commit added, when the request carried newVersionOf',
    ),
  }).describe('Uploaded file metadata'),
}));

/**
 * Download URL Response
 *
 * `GET /api/v1/storage/files/:fileId/url` — resolves a committed file to a
 * short-lived signed URL (absolute for S3/GCS, server-relative for the local
 * adapter's `_local/raw` loopback).
 *
 * Declared here as of #3689. The route always existed and was always ledgered
 * `disposition: 'sdk'` (`storage.getDownloadUrl`), but it had no schema — so
 * it answered a bare `{ url }` with nothing to answer to, the only success
 * body on this surface outside the envelope. Both are now fixed together:
 * the shape is declared, and the route emits it.
 */
export const FileDownloadUrlResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  data: z.object({
    url: z.string().describe('Short-lived signed download URL; may be server-relative'),
  }),
}));

/**
 * Preview URL Response
 *
 * `GET /api/v1/storage/files/:fileId/preview/url` — the PDF copy of an Office
 * file, made by the preview converter. The door never waits for a conversion
 * (objectstack#42570), so `status` says which of two answers this is:
 *
 *  - `ready` (200) — `url`, the short-lived signed URL of the stored copy.
 *  - `generating` (202) — the copy is being made. Ask again after
 *    `retryAfterSeconds`, and stop asking `giveUpAfterSeconds` after the first
 *    ask: past it the preview is taking longer than the host allows a
 *    conversion. The conversion goes on without the client, and a later
 *    request finds its result. A file that cannot be previewed is an error
 *    answer with a `PREVIEW_*` code, never a third status.
 *
 * objectstack#42573 — an `.xlsx`, `.xlsm` or `.xltx` is converted from a copy holding only the
 * first rows of each sheet (and of the workbook in all), because the
 * converter lays out a whole workbook before its first page. When rows were
 * left out, `truncation` names the limits, so a client can say the preview
 * is partial; absent, the PDF holds the whole file. The download is always
 * the original file.
 */
export const FilePreviewUrlResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  data: z.discriminatedUnion('status', [
    z.object({
      status: z.literal('ready').describe('The PDF copy is stored'),
      url: z.string().describe('Short-lived signed URL of the derived PDF; may be server-relative'),
      truncation: z
        .object({
          maxSheetRows: z.number().int().positive().describe('Rows of each sheet the PDF was converted from, at most'),
          maxWorkbookRows: z.number().int().positive().describe('Rows of the whole workbook the PDF was converted from, at most'),
        })
        .optional()
        .describe('Present when the PDF was converted from a copy cut to these rows; absent, the PDF holds the whole file'),
    }),
    z.object({
      status: z.literal('generating').describe('The PDF copy is being made; ask again'),
      retryAfterSeconds: z.number().int().positive().describe('Seconds to wait before asking again'),
      giveUpAfterSeconds: z.number().int().positive().describe('Seconds after the first ask at which to stop asking and offer the download'),
    }),
  ]),
}));

/**
 * Raw Upload Response
 *
 * `PUT /api/v1/storage/_local/raw/:token` — the loopback target
 * `LocalStorageAdapter` mints for its own presign tokens, standing in for the
 * S3 presigned PUT a cloud adapter would hand out. Callers PUT to it opaquely
 * and read only the status, so the body exists for conformance and for curl.
 *
 * Declared as of #3689, which also retired the `{ ok: true, key }` shape it
 * used to answer: `ok` was a second word for the `success` the envelope
 * already carries.
 */
export const RawUploadResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  data: z.object({
    key: z.string().describe('Storage key the bytes were written to'),
  }),
}));

export type GetPresignedUrlRequest = z.input<typeof GetPresignedUrlRequestSchema>;
/** Post-parse shape of {@link GetPresignedUrlRequest} — defaults applied, transforms run (ADR-0122). */
export type GetPresignedUrlRequestParsed = z.infer<typeof GetPresignedUrlRequestSchema>;
export type CompleteUploadRequest = z.input<typeof CompleteUploadRequestSchema>;
export type PresignedUrlResponse = z.input<typeof PresignedUrlResponseSchema>;
/** Post-parse shape of {@link PresignedUrlResponse} — defaults applied, transforms run (ADR-0122). */
export type PresignedUrlResponseParsed = z.infer<typeof PresignedUrlResponseSchema>;
export type FileUploadResponse = z.input<typeof FileUploadResponseSchema>;
/** Post-parse shape of {@link FileUploadResponse} — defaults applied, transforms run (ADR-0122). */
export type FileUploadResponseParsed = z.infer<typeof FileUploadResponseSchema>;
export type FileDownloadUrlResponse = z.input<typeof FileDownloadUrlResponseSchema>;
/** Post-parse shape of {@link FileDownloadUrlResponse} — defaults applied, transforms run (ADR-0122). */
export type FileDownloadUrlResponseParsed = z.infer<typeof FileDownloadUrlResponseSchema>;
export type FilePreviewUrlResponse = z.input<typeof FilePreviewUrlResponseSchema>;
/** Post-parse shape of {@link FilePreviewUrlResponse} — defaults applied, transforms run (ADR-0122). */
export type FilePreviewUrlResponseParsed = z.infer<typeof FilePreviewUrlResponseSchema>;
export type RawUploadResponse = z.input<typeof RawUploadResponseSchema>;
/** Post-parse shape of {@link RawUploadResponse} — defaults applied, transforms run (ADR-0122). */
export type RawUploadResponseParsed = z.infer<typeof RawUploadResponseSchema>;

// ==========================================
// Chunked / Resumable Upload Protocol
// ==========================================

/**
 * File Type Validation Schema
 * Configures allowed and blocked file types for upload endpoints.
 *
 * @example Allow images only
 * { mode: 'whitelist', mimeTypes: ['image/jpeg', 'image/png', 'image/webp'], maxFileSize: 10485760 }
 */
export const FileTypeValidationSchema = lazySchema(() => z.object({
  mode: z.enum(['whitelist', 'blacklist'])
    .describe('whitelist = only allow listed types, blacklist = block listed types'),
  mimeTypes: z.array(z.string()).min(1)
    .describe('List of MIME types to allow or block (e.g., "image/jpeg", "application/pdf")'),
  extensions: z.array(z.string()).optional()
    .describe('List of file extensions to allow or block (e.g., ".jpg", ".pdf")'),
  maxFileSize: z.number().int().min(1).optional()
    .describe('Maximum file size in bytes'),
  minFileSize: z.number().int().min(0).optional()
    .describe('Minimum file size in bytes (e.g., reject empty files)'),
}));
export type FileTypeValidation = z.input<typeof FileTypeValidationSchema>;

/**
 * Initiate Chunked Upload Request
 * Starts a resumable multipart upload session.
 *
 * @example POST /api/v1/storage/upload/chunked
 * { filename: 'large-video.mp4', mimeType: 'video/mp4', totalSize: 1073741824, chunkSize: 5242880 }
 */
export const InitiateChunkedUploadRequestSchema = lazySchema(() => z.object({
  // [#27801] Non-empty: the init door has always refused an empty `filename`
  // or `mimeType` with 400 INVALID_REQUEST, so the declaration says so too.
  filename: z.string().min(1).describe('Original filename (non-empty)'),
  mimeType: z.string().min(1).describe('File MIME type (non-empty)'),
  totalSize: z.number().int().min(1).describe('Total file size in bytes'),
  chunkSize: z.number().int().min(5242880).default(5242880)
    .describe('Size of each chunk in bytes (minimum 5MB per S3 spec)'),
  scope: UploadScopeSchema.default('user').describe(UPLOAD_SCOPE_DESCRIPTION),
  bucket: z.string().optional().describe('Specific bucket override (admin only)'),
  metadata: z.record(z.string(), z.string()).optional().describe('Custom metadata key-value pairs'),
}));
export type InitiateChunkedUploadRequest = z.input<typeof InitiateChunkedUploadRequestSchema>;
/** Post-parse shape of {@link InitiateChunkedUploadRequest} — defaults applied, transforms run (ADR-0122). */
export type InitiateChunkedUploadRequestParsed = z.infer<typeof InitiateChunkedUploadRequestSchema>;

/**
 * Initiate Chunked Upload Response
 * Returns a resume token and upload session details.
 */
export const InitiateChunkedUploadResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  data: z.object({
    uploadId: z.string().describe('Multipart upload session ID'),
    resumeToken: z.string().describe('Opaque token for resuming interrupted uploads'),
    fileId: z.string().describe('Assigned file ID'),
    totalChunks: z.number().int().min(1).describe('Expected number of chunks'),
    chunkSize: z.number().int().describe('Chunk size in bytes'),
    expiresAt: z.string().datetime().describe('Upload session expiration timestamp'),
  }),
}));
export type InitiateChunkedUploadResponse = z.input<typeof InitiateChunkedUploadResponseSchema>;
/** Post-parse shape of {@link InitiateChunkedUploadResponse} — defaults applied, transforms run (ADR-0122). */
export type InitiateChunkedUploadResponseParsed = z.infer<typeof InitiateChunkedUploadResponseSchema>;

/**
 * Upload Chunk Request
 * Uploads a single chunk of a multipart upload.
 *
 * @example PUT /api/v1/storage/upload/chunked/:uploadId/chunk/:chunkIndex
 */
export const UploadChunkRequestSchema = lazySchema(() => z.object({
  uploadId: z.string().describe('Multipart upload session ID'),
  chunkIndex: z.number().int().min(0).describe('Zero-based chunk index'),
  resumeToken: z.string().describe('Resume token from initiate response'),
}));
export type UploadChunkRequest = z.input<typeof UploadChunkRequestSchema>;

/**
 * Upload Chunk Response
 * Confirms a single chunk upload with ETag for assembly.
 */
export const UploadChunkResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  data: z.object({
    chunkIndex: z.number().int().describe('Chunk index that was uploaded'),
    eTag: z.string().describe('Chunk ETag for multipart completion'),
    bytesReceived: z.number().int().describe('Bytes received for this chunk'),
  }),
}));
export type UploadChunkResponse = z.input<typeof UploadChunkResponseSchema>;
/** Post-parse shape of {@link UploadChunkResponse} — defaults applied, transforms run (ADR-0122). */
export type UploadChunkResponseParsed = z.infer<typeof UploadChunkResponseSchema>;

/**
 * Complete Chunked Upload Request
 * Assembles all uploaded chunks into a final file.
 *
 * @example POST /api/v1/storage/upload/chunked/:uploadId/complete
 */
export const CompleteChunkedUploadRequestSchema = lazySchema(() => z.object({
  uploadId: z.string().describe('Multipart upload session ID'),
  parts: z.array(z.object({
    chunkIndex: z.number().int().describe('Chunk index'),
    eTag: z.string().describe('ETag returned from chunk upload'),
  })).min(1).describe('Ordered list of uploaded parts for assembly'),
}));
export type CompleteChunkedUploadRequest = z.input<typeof CompleteChunkedUploadRequestSchema>;

/**
 * Complete Chunked Upload Response
 * Confirms that all chunks have been assembled into the final file.
 */
export const CompleteChunkedUploadResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  data: z.object({
    fileId: z.string().describe('Final file ID'),
    key: z.string().describe('Storage key/path of the assembled file'),
    size: z.number().int().describe('Total file size in bytes'),
    mimeType: z.string().describe('File MIME type'),
    eTag: z.string().optional().describe('Final ETag of the assembled file'),
    url: z.string().optional().describe('Download URL for the assembled file'),
  }),
}));
export type CompleteChunkedUploadResponse = z.input<typeof CompleteChunkedUploadResponseSchema>;
/** Post-parse shape of {@link CompleteChunkedUploadResponse} — defaults applied, transforms run (ADR-0122). */
export type CompleteChunkedUploadResponseParsed = z.infer<typeof CompleteChunkedUploadResponseSchema>;

/**
 * Upload Progress Schema
 * Represents the current progress of an active upload session.
 *
 * @example GET /api/v1/storage/upload/chunked/:uploadId/progress
 */
export const UploadProgressSchema = lazySchema(() => BaseResponseSchema.extend({
  data: z.object({
    uploadId: z.string().describe('Multipart upload session ID'),
    fileId: z.string().describe('Assigned file ID'),
    filename: z.string().describe('Original filename'),
    totalSize: z.number().int().describe('Total file size in bytes'),
    uploadedSize: z.number().int().describe('Bytes uploaded so far'),
    totalChunks: z.number().int().describe('Total expected chunks'),
    uploadedChunks: z.number().int().describe('Number of chunks uploaded'),
    percentComplete: z.number().min(0).max(100).describe('Upload progress percentage'),
    status: z.enum(['in_progress', 'completing', 'completed', 'failed', 'expired'])
      .describe('Current upload session status'),
    startedAt: z.string().datetime().describe('Upload session start timestamp'),
    expiresAt: z.string().datetime().describe('Session expiration timestamp'),
  }),
}));
export type UploadProgress = z.input<typeof UploadProgressSchema>;
/** Post-parse shape of {@link UploadProgress} — defaults applied, transforms run (ADR-0122). */
export type UploadProgressParsed = z.infer<typeof UploadProgressSchema>;

// ==========================================
// Storage API Contract Registry
// ==========================================

/**
 * Standard Storage API contracts map.
 * Used for generating SDKs, documentation, and route registration.
 */
export const StorageApiContracts = {
  getPresignedUrl: {
    method: 'POST' as const,
    path: '/api/v1/storage/upload/presigned',
    input: GetPresignedUrlRequestSchema,
    output: PresignedUrlResponseSchema,
  },
  completeUpload: {
    method: 'POST' as const,
    path: '/api/v1/storage/upload/complete',
    input: CompleteUploadRequestSchema,
    output: FileUploadResponseSchema,
  },
  initiateChunkedUpload: {
    method: 'POST' as const,
    path: '/api/v1/storage/upload/chunked',
    input: InitiateChunkedUploadRequestSchema,
    output: InitiateChunkedUploadResponseSchema,
  },
  uploadChunk: {
    method: 'PUT' as const,
    path: '/api/v1/storage/upload/chunked/:uploadId/chunk/:chunkIndex',
    input: UploadChunkRequestSchema,
    output: UploadChunkResponseSchema,
  },
  completeChunkedUpload: {
    method: 'POST' as const,
    path: '/api/v1/storage/upload/chunked/:uploadId/complete',
    input: CompleteChunkedUploadRequestSchema,
    output: CompleteChunkedUploadResponseSchema,
  },
  getUploadProgress: {
    method: 'GET' as const,
    path: '/api/v1/storage/upload/chunked/:uploadId/progress',
    output: UploadProgressSchema,
  },
  // The download resolve. An SDK-addressed route (`storage.getDownloadUrl`)
  // that had been missing from this registry, which is how its response shape
  // went undeclared long enough to drift outside the envelope (#3689).
  //
  // The two `_local/raw/:token` routes stay out on purpose: they are the local
  // adapter's own presign loopback, ledgered `server-only`, addressed as an
  // opaque signed URL rather than as an API. `RawUploadResponseSchema` above
  // declares what the PUT answers without promoting it to a client contract.
  getDownloadUrl: {
    method: 'GET' as const,
    path: '/api/v1/storage/files/:fileId/url',
    output: FileDownloadUrlResponseSchema,
  },
};
