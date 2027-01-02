# @objectstack/service-storage

Storage Service for ObjectStack — implements `IStorageService` with local filesystem and S3-compatible adapters, REST routes for front-end uploads, and presigned URL support.

## Features

- **Multiple Adapters**: Local filesystem (development) and S3-compatible storage (production)
- **Presigned Uploads**: Browser-direct upload via presigned URLs (S3 native, local HMAC-signed tokens)
- **Chunked / Multipart Upload**: Resumable large file uploads with progress tracking
- **File Metadata Store**: `sys_file` object tracks fileId → key mapping and lifecycle status
- **REST Routes**: Auto-mounted `/api/v1/storage/*` endpoints consumed by `@objectstack/client`
- **Type-Safe**: Full TypeScript support with Zod-validated API contracts

## Installation

```bash
pnpm add @objectstack/service-storage
```

For S3 adapter (optional peer dependencies):
```bash
pnpm add @aws-sdk/client-s3 @aws-sdk/s3-request-presigner
```

## Basic Usage

```typescript
import { ObjectKernel } from '@objectstack/core';
import type { IStorageService } from '@objectstack/spec/contracts';
import { StorageServicePlugin } from '@objectstack/service-storage';

const kernel = new ObjectKernel();
await kernel.use(new StorageServicePlugin({
  adapter: 'local',
  local: { rootDir: './uploads' },
}));
await kernel.bootstrap();

// Programmatic access
const storage = kernel.getService<IStorageService>('storage');
await storage.upload('files/hello.txt', Buffer.from('hello'));
```

## Configuration

### Local Filesystem Adapter (Development)

```typescript
new StorageServicePlugin({
  adapter: 'local',
  local: {
    rootDir: './uploads',
    baseUrl: 'http://localhost:3000',  // for presigned URLs
    signingSecret: 'dev-secret',       // omitted: derived from OS_AUTH_SECRET, else random per process
  },
  presignedTtl: 3600,   // 1 hour
  sessionTtl: 86400,    // 24 hours for chunked uploads
});
```

### S3 Adapter (Production)

```typescript
new StorageServicePlugin({
  adapter: 's3',
  s3: {
    bucket: 'my-bucket',
    region: 'us-east-1',
    keyPrefix: null,   // single tenant: keys sit at the bucket root
    // Optional for S3-compatible services (R2, MinIO, Spaces):
    // endpoint: 'https://r2.cloudflarestorage.com/account-id',
    // forcePathStyle: true,
  },
});
```

#### `keyPrefix` — the key namespace, and why it has no default

`keyPrefix` is **required**. It is the key namespace this deployment is confined
to (`'env_7'`), or `null` for bucket-root keys.

One bucket shared by several deployments with no namespace has exactly one thing
keeping one deployment out of another's objects: that every `sys_file` metadata
check above the adapter was written correctly. One missed check on a route that
takes an identifier out of a request is then a cross-deployment read, and the
object store cannot refuse it — what it sees is a well-formed key. A prefix turns
that into "a caller cannot express the request": it is applied on write, read,
delete, head, presign, multipart and into `list()`'s `Prefix`, and stripped off
every key and cursor coming back, so callers only ever see unprefixed keys and
there is no door through which they reach an unprefixed one.

It has no default because an optional prefix reproduces that gap the first time a
host forgets to set it, silently — and for the same reason an empty string is
refused (that is what an unset environment variable looks like) rather than
treated as "no prefix". Pass `null` to ask for bucket-root keys deliberately.

The value comes from the host that constructs the plugin and has **no key in the
`storage` settings namespace**: a boundary an administrator inside the deployment
can set or clear is a preference, not a boundary. A settings-driven adapter
rebuild carries the host's value.

Changing `keyPrefix` moves the backing store — the old namespace's objects are
not reachable through the new one — so it is treated exactly as changing the
bucket is, and the swap prints the migration warning.

### Limits — upload size and URL / session lifetimes

The `storage` settings namespace's "Limits" group is enforced at the upload
doors whenever the plugin is bound to settings (the default):

| Setting | Default | Applies to |
|:---|:---|:---|
| `max_upload_mb` | 100 (MB, counted as MiB) | Every upload door: the presigned upload's declared `size`, the chunked upload's declared `totalSize`, the local raw PUT body, each chunk's running total, the upload-link PUT (and each file of its several-file form), and the server-side file verbs. Over it ⇒ `413` with code `PAYLOAD_TOO_LARGE`, before anything is stored. |
| `presigned_ttl` | 3600 s | Presigned upload URLs and non-gated download URLs issued from then on. |
| `session_ttl` | 86400 s | Chunked upload sessions started from then on. |

All three keys resolve by one precedence, highest first: a saved value (an
admin save or an env override), then the host's option on the plugin's
constructor (or on `mountStorageRoutes`) — `presignedTtl`, `sessionTtl`,
`maxUploadMb` — then the namespace's declared default, then the built-in
default (3600 s, 86400 s, 100 MB). A save reaches the doors without a restart;
URLs and sessions already issued keep their lifetime.

**The upload bound is never unset.** With no settings namespace bound
(`bindToSettings: false`, no settings service, a settings read that failed,
or `mountStorageRoutes` over a bare adapter) and no host option, every upload
door enforces the built-in 100 MB — the number the manifest declares. No limit
is an explicit host choice:

```typescript
new StorageServicePlugin({ maxUploadMb: 500 });          // the host's bound, in MB
new StorageServicePlugin({ maxUploadMb: 'unlimited' });  // no bound, announced at warn on boot
```

Anything else (`0`, a negative or non-finite number, a number too small to
bound one byte, a numeric string, any other string) refuses construction. Each
host door — the plugin, `mountStorageRoutes`, `registerStorageRoutes` — says once
the bound in force and the layer it came from; an explicit `'unlimited'` is said
at `warn`, on `console.warn` when the door was given no logger.

Who moved from no bound to 100 MB, and the remedy:

| Host | Remedy |
|:---|:---|
| Constructs the plugin with no settings bound (`bindToSettings: false`, `--preset minimal`), or its settings read fails | `maxUploadMb: 500` or `'unlimited'` on the plugin |
| `mountStorageRoutes` / `registerStorageRoutes` over a bare adapter or an unbound plugin | the same option on that call |
| DevPlugin-composed server (DevPlugin builds the plugin with no options) | `new DevPlugin({ services: { storage: false }, extraPlugins: [new StorageServicePlugin({ maxUploadMb: 500 })] })`, or list the instance in the stack's `plugins` |
| A saved or env-sourced `max_upload_mb` that is not a positive number | correct the saved value; the saved layer cannot spell "no bound", so to accept any size remove it and pass `maxUploadMb: 'unlimited'` | On the S3 adapter a presigned upload is judged by
its declared size — the bytes go straight to the bucket.

## REST API Endpoints

All routes are mounted at `/api/v1/storage` (configurable via `basePath`).

| Method | Path | Description |
|--------|------|-------------|
| POST | `/upload/presigned` | Get presigned upload URL |
| POST | `/upload/complete` | Mark upload as committed; with `attachTo: { parentObject, parentId }`, attach the caller's own pending upload to that record as the caller, in the same unit; with `newVersionOf: { attachmentId, note?, expectedFileId? }`, make it the next version of that attachment |
| POST | `/upload/chunked` | Initiate chunked upload |
| PUT | `/upload/chunked/:uploadId/chunk/:chunkIndex` | Upload a chunk |
| POST | `/upload/chunked/:uploadId/complete` | Complete chunked upload |
| GET | `/upload/chunked/:uploadId/progress` | Get upload progress |
| GET | `/files/:fileId/url` | Get download URL |
| GET | `/files/:fileId` | 302 to the same download URL (a browser link) |
| GET | `/files/:fileId/preview/url` | Get the URL of the PDF preview of an Office file, or that it is being generated (`client.storage.getPreviewUrl`) |
| GET | `/files/:fileId/preview` | 302 to the same PDF preview (a browser link); `409 PREVIEW_GENERATING` while it is being generated |
| GET | `/files/:fileId/watermarked` | The file's bytes, marked with the signed-in caller's name. `404 WATERMARKED_COPY_NOT_OFFERED` unless the host registers a provider (`watermarkedCopy` on the `file-download-control` service) and the organization turned it on |
| PUT | `/_local/raw/:token` | Local raw upload (presigned) |
| GET | `/_local/raw/:token` | Local raw download (presigned) |

The attachment's own doors are at `/api/v1/attachments`, whatever `basePath` is:

| Method | Path | Description |
|--------|------|-------------|
| DELETE | `/:id` | The uploader removes their attachment |
| PATCH | `/:id` | Rename an attachment |
| GET | `/:id/versions` | List the versions of an attachment, newest first |
| POST | `/:id/versions/:number/restore` | Make an old version the current one again |

### Office preview (optional converter)

The two preview routes serve a PDF copy of an Office file:

- Word: docx, doc, docm, dotx
- Excel: xlsx, xls, xlsm, xltx
- PowerPoint: pptx, ppt, pptm, potx, ppsx, pps
- OpenDocument: odt, ods, odp
- RTF: rtf
- WPS Office: wps, et, dps

They are gated exactly as the download routes; the copy is made by a
Gotenberg 9 converter this deployment runs, and stored at
`_derived/preview/<fileId>.pdf`. With no converter configured they answer
`404 PREVIEW_NOT_CONFIGURED`, read nothing, and Office files stay download-only.

Neither route waits for a conversion. The first request starts it in the
background of the process, and while it runs:

- `GET …/preview/url` answers `202` with
  `{ status: 'generating', retryAfterSeconds, giveUpAfterSeconds }`. Ask again
  after `retryAfterSeconds`; stop `giveUpAfterSeconds` after the first ask (the
  conversion timeout plus 15 s) and offer the download. Once the copy is stored
  the answer is `200` with `{ status: 'ready', url }`.
- `GET …/preview` has no link to redirect to and answers
  `409 PREVIEW_GENERATING` with `Retry-After`.

Two conversions run at once per process and 20 more wait; past that a request
is answered `PREVIEW_CONVERTER_BUSY`.

The converter is host configuration only, never a `storage` setting. Each
plugin option (`preview: { … }`, also accepted by `mountStorageRoutes` and
`registerStorageRoutes`) wins over its environment variable:

| Option | Environment | Default |
|--------|-------------|---------|
| `converterUrl` | `OS_STORAGE_PREVIEW_CONVERTER_URL` | — (unset: preview off) |
| `converterUsername` / `converterPassword` | `OS_STORAGE_PREVIEW_CONVERTER_USERNAME` / `OS_STORAGE_PREVIEW_CONVERTER_PASSWORD` | none (Basic Auth off) |
| `maxSourceMb` | `OS_STORAGE_PREVIEW_MAX_SOURCE_MB` | 30 |
| `timeoutSeconds` | `OS_STORAGE_PREVIEW_TIMEOUT_SECONDS` | 25 (keep the converter's `API_TIMEOUT` above it) |
| `maxPages` | `OS_STORAGE_PREVIEW_MAX_PAGES` | 50 (the first pages only) |
| `maxSheetRows` | `OS_STORAGE_PREVIEW_MAX_SHEET_ROWS` | 1000 (rows of each `.xlsx`, `.xlsm` or `.xltx` sheet converted) |
| `maxWorkbookRows` | `OS_STORAGE_PREVIEW_MAX_WORKBOOK_ROWS` | 10000 (rows of a whole such workbook converted) |

An `.xlsx`, `.xlsm` or `.xltx` is converted from a copy cut to the first `maxSheetRows` rows of
each sheet and `maxWorkbookRows` in all, in the order of the sheet parts'
numbers, `sheet1.xml`, `sheet2.xml`, … (not the tab order; a sheet met once
the workbook's rows are spent keeps none): the converter lays out a whole
workbook before its first page, so a long sheet would otherwise always time
out. The cut drops only the row elements past the limit; every other part of
the workbook is copied as stored, a workbook whose sheets are small is sent
unchanged, and anything the cut does not understand is sent as it is
(`preview-xlsx-cut.ts`). When rows were left out, `GET …/preview/url`
adds `truncation: { maxSheetRows, maxWorkbookRows }` beside the link and the
console says so above the preview. The download is always the original file.
A formula in a kept row shows the value the file saved for it. A workbook
with a formula that has no saved value (as some generators write) would be
recalculated by the converter over the kept rows only, so when any sheet
would be cut such a workbook is sent whole, as before. The bounds below count
every sheet, cut or not, so one short sheet of more than 16 MiB of XML sends
the whole workbook as it is. The cut keeps at most 16 MiB of any one sheet and 64 MiB
across the workbook, and inflates at most 512 MiB of sheet XML per workbook;
past any of them it sends the original.

The read-only `sys_file.preview_state` column says `generating` from the moment
a conversion starts, so a request that lands on another process starts nothing.
A stamp older than the conversion timeout plus 15 s was left by a process that
died, and the next request starts again.

A failure that is the document's own is recorded in the same column and
answered from it: a password (`PREVIEW_PASSWORD_PROTECTED`), the converter's 400
or 500 or an answer that is not a PDF (`PREVIEW_CONVERSION_FAILED`). The same
code answers a file whose first bytes are not those of an Office document (a
damaged or renamed file); it is never sent to the converter. A `.doc` or `.xls`
may also be a web page, XML or plain text, as many programs export. A busy or
unreachable converter is never recorded, and neither is one that answers `402`,
which says this deployment has used up its conversions for the month
(`403 PREVIEW_LIMIT_REACHED`; a Gotenberg never answers it, a host that counts
conversions in front of one may); the process answers it from memory for
10 s, so a client that keeps asking does not send the file again each time.

A stored copy and a recorded failure hold until the converter's version, the
page cap or (for a workbook that is cut) a row limit changes; the next request then
converts the file once more. The version is read beside requests, never while
one waits, so the first request after a converter upgrade may still be answered
from the old copy.

A timeout (`PREVIEW_CONVERTER_TIMEOUT`) is counted from sending, so it includes
any time the file waited in the converter's queue, which this side cannot see.
It is recorded only on the file's second timeout in a row with the same
converter version where no other conversion from this process was in flight at
any moment; the count lives in process memory. A timeout beside another of
this process's conversions, or a file's first, is answered and not recorded,
and an open more than 10 s later tries again. Limit: processes sharing one converter cannot
see each other's work, so a file that waited behind another process's
conversions for the whole timeout, twice in a row, is still recorded.

### Mounting the routes from a host (kernels with no `http-server` service)

`StorageServicePlugin` mounts the table above itself, at `kernel:ready`, on the
kernel's `http-server` service. A kernel that registers no such service — a
hosted per-environment tenant kernel — keeps the storage service, `sys_file`,
the lifecycle hooks and the reap guards, but has no HTTP door. A host that
owns the HTTP surface mounts the same routes with `mountStorageRoutes`:

```typescript
import { mountStorageRoutes } from '@objectstack/service-storage';

// `http` is whatever the host registers routes on — an `IHttpServer` adapter,
// or the host's own route-collecting shim that later dispatches into this
// kernel. `kernel` is the environment kernel, AFTER it has bootstrapped.
const report = mountStorageRoutes(http, kernel, { basePath: '/api/v1/storage' });
// report: { basePath, sessionResolver, downloadAuthorizer, tombstoneHolderResolver, metadataStore }
```

The door composes the upload session resolver, the download authorization
gate (ADR-0104 D3) and the tombstone holder predicate from the kernel's own
`auth` service and data engine — through the same composition the plugin's
own mount uses. The options carry wire knobs only (`basePath`, the TTLs, a
logger): none of the three gates can be supplied, replaced or omitted by the
host, so the platform keeps exactly one definition of who may download a
file. A kernel with no `storage` service throws; a kernel with no `auth`
service or no data engine mounts with the matching gate off and says so at
`warn`, exactly the bare-kernel behaviour the plugin has.

## Client SDK Usage

```typescript
import { ObjectStackClient } from '@objectstack/client';

const client = new ObjectStackClient({ baseUrl: 'http://localhost:3000' });

// Simple upload (presigned URL flow)
const result = await client.storage.upload(file, 'user');

// Chunked upload for large files
const session = await client.storage.initChunkedUpload({
  filename: 'large-video.mp4',
  mimeType: 'video/mp4',
  totalSize: file.size,
});

// Resume interrupted upload
const completed = await client.storage.resumeUpload(
  session.data.uploadId,
  file,
  session.data.chunkSize,
  session.data.resumeToken,
);
```

## Architecture

```
┌──────────────┐     ┌─────────────────────┐     ┌──────────────────┐
│ Client SDK   │────▶│ REST Routes         │────▶│ IStorageService  │
│ (browser)    │     │ /api/v1/storage/*   │     │ (adapter)        │
└──────────────┘     └─────────────────────┘     └──────────────────┘
                              │                         │
                              ▼                         ▼
                     ┌─────────────────┐      ┌─────────────────┐
                     │ MetadataStore   │      │ Filesystem / S3  │
                     │ (sys_file)      │      │ (actual bytes)   │
                     └─────────────────┘      └─────────────────┘
```

## System Objects

The plugin registers two system objects via the manifest service:

- **`sys_file`** — File metadata (fileId, key, name, mimeType, size, scope, status)
- **`sys_upload_session`** — Chunked upload state (progress, parts, resumeToken)

## License

Apache-2.0. See [LICENSING.md](../../../LICENSING.md).

## UI-driven configuration

`StorageServicePlugin` registers a `storage` Settings namespace (mail-style)
so administrators can switch adapter, configure S3 credentials, and tune
TTL / max-upload limits from the Settings hub instead of restarting the
process.

- Service key in the kernel: `storage` (canonical since the 2026-08-18
  maintainer ruling on #9683; `file-storage` stays registered as a
  deprecated v17 alias of the same instance) — registered as a
  `SwappableStorageService` proxy at `init` time. The inner adapter
  (local FS or S3) is rebuilt and swapped in on every `settings:changed`
  event for `namespace=storage`.
- The S3 secret key is stored encrypted in `sys_secret` via the
  CryptoAdapter / KMS chain set up by `service-settings`.
- A `storage/test` action handler uploads → downloads → deletes a small
  probe blob to validate the configuration end-to-end. The handler is
  registered on `kernel:ready`; the `service-settings` package ships a
  validation-only fallback for kernels that mount Settings but not
  Storage.

### ⚠ Switching adapters does not migrate files

Files uploaded under the previous adapter remain on that backend and
become unreachable through the new one. The plugin logs a warning on
every swap. Migrate data out-of-band (e.g. `aws s3 sync` from the local
root to the new bucket) before flipping the toggle in production.

### Disabling the live-wire

Pass `bindToSettings: false` to keep the constructor-supplied adapter
frozen — useful in tests and in deployments where storage config must
come from env vars only.
