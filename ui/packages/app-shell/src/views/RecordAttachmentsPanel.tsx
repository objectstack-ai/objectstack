/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import {
  cn,
  Button,
  RelatedCountStore,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FileTypeIcon,
  Input,
  Label,
} from '@object-ui/components';
import {
  Paperclip,
  Plus,
  Trash2,
  Download,
  Droplet,
  Loader2,
  Lock,
  AlertTriangle,
  Ban,
  RefreshCw,
  MoreVertical,
  Pencil,
  CheckCircle2,
  MessageSquare,
  ArrowUpToLine,
  History,
} from 'lucide-react';
import { toast } from 'sonner';
import { usePreviewMode, useRecordWritesWithheld } from '@object-ui/react';
import { completeAttachmentVersion, createObjectStackUploadAdapter } from '@object-ui/data-objectstack';
import { createAuthenticatedFetch, useAuth } from '@object-ui/auth';
import { useDisplayLocale } from '@object-ui/i18n';
import { useObjectTranslation, isPermissionError, classifyLoadError, notifyDataChanged, sameRelatedRows, useMetadata, useRelatedReader } from '@object-ui/react';
import { usePermissions } from '@object-ui/permissions';
import type { UploadOptions } from '@object-ui/types';
import { FilePreviewDialog, fetchWatermarkedCopy, saveWatermarkedCopy, type FileLinkPurpose, type FilePreviewCopy, type FilePreviewGenerating, type FilePreviewItem } from '@object-ui/fields';
import { useRecordCounts } from '@object-ui/plugin-detail/core';
import { formatDate, resolveAffordance, type ConfirmationHandler } from '@object-ui/core';
import {
  NATIVE_FILE_MAX_BYTES,
  getNativeHost,
  nativeFileFromBlob,
  nativeHostCan,
  nativeOpenFile,
  type NativeFile,
} from '@object-ui/mobile';
import { readObjectsByName } from '../hooks/useObjectPresence.js';
import { AttachmentLinkContext, RecordNotEditableContext, recordRef } from './attachmentLink.js';
import { ActionConfirmDialog, type ConfirmDialogState } from './ActionConfirmDialog.js';
import {
  AttachmentDropHint,
  AttachmentUploadRow,
  useAttachmentUploads,
  type AttachmentVersionTarget,
  type UploadedVersion,
} from './AttachmentUploadRows.js';
import type { AttachmentVersion, VersionedAttachment } from './AttachmentVersionDialogs.js';
import { RECORD_PAGE_ATTACHMENT_ROWS, recordAttachmentsCountField } from './recordPagePayload.js';
import { useDesignModeActive } from '../layout/designMode.js';

/** A file's comments, with the comment surfaces they are drawn with: loaded when first opened. */
const AttachmentComments = React.lazy(() => import('./AttachmentComments.js'));

/** The version dialogs, one chunk: loaded when the first of them opens. */
const versionDialogs = () => import('./AttachmentVersionDialogs.js');
const UploadVersionDialog = React.lazy(() => versionDialogs().then((m) => ({ default: m.UploadVersionDialog })));
const VersionHistoryDialog = React.lazy(() => versionDialogs().then((m) => ({ default: m.VersionHistoryDialog })));
const VersionChangedDialog = React.lazy(() => versionDialogs().then((m) => ({ default: m.VersionChangedDialog })));
const PreviewVersionMenu = React.lazy(() => versionDialogs().then((m) => ({ default: m.PreviewVersionMenu })));
const PreviewVersionNotice = React.lazy(() => versionDialogs().then((m) => ({ default: m.PreviewVersionNotice })));
const SameNameDialog = React.lazy(() => versionDialogs().then((m) => ({ default: m.SameNameDialog })));

/**
 * RecordAttachmentsPanel — generic record Attachments surface (objectstack-ai/objectstack#2727,
 * Salesforce "Notes & Attachments" parity).
 *
 * Rendered by RecordDetailView ONLY when the object declares
 * `enable: { files: true }` (opt-in; the server rejects sys_attachment
 * rows targeting any other object with 403 FILES_DISABLED, so this panel
 * and the enforcement seam always agree).
 *
 * Storage model: one `sys_file` row per uploaded blob (three-step
 * presigned upload via @object-ui/data-objectstack's ObjectStack adapter), one
 * `sys_attachment` join row linking it to `(parent_object, parent_id)`. The
 * join row is written by the upload's own completion (`attachTo`), as the
 * signed-in user: the server's attach verb, never a `sys_attachment` create
 * through the generic data door, which a member who may attach files but not
 * read `sys_file` is refused (`reference_not_found` on `file_id`).
 * Downloads fetch a short-lived signed URL from `/storage/files/:fileId/url`
 * with the console's Bearer token (the endpoint requires an authenticated
 * session for attachments-scope files, objectstack-ai/objectstack#2970), then open it.
 * A row's NAME opens the file in the page (`FilePreviewDialog`, objectstack#36442),
 * which mints its link through that same door, so a reader the download refuses
 * is refused the same way; the download itself stays in the row's ⋮ menu.
 *
 * The list read expands `uploaded_by` (the record page payload's attachments
 * part does the same), so the uploader column names whoever uploaded a row
 * when the reader may read that user; a reader who may not gets the bare id
 * back and the column stays blank, never showing the id.
 *
 * Each file has its own discussion (objectstack#46129): the comments of its
 * `sys_attachment` row. The row's comment button carries how many of its
 * threads are open and opens the preview with the comments beside the file
 * (`AttachmentComments`), for a file the preview cannot draw as well. It
 * follows the record's own discussion: an object with `enable.feeds: false`
 * offers none, and a caller who may not read `sys_comment` sees none.
 *
 * An attachment can have versions (objectstack#46526). Its row stays one row and
 * names the current file; from the second version on it carries the version's
 * number, which opens the history. A new version is uploaded like any file and
 * completed with `newVersionOf` over the file the user saw, so one that somebody
 * else replaced meanwhile is never replaced unseen. The history and a restore go
 * through the attachment's own doors, `/api/v1/attachments/:id/versions`. The
 * row's uploader and date stay those of the first upload.
 *
 * A row's Rename sends
 * the new name to the attachment rename door, `PATCH /api/v1/attachments/:id`
 * (service-storage), which renames by the attachment delete rule. The caller's
 * own upload is deleted through the removal door at the same path
 * (`DELETE /api/v1/attachments/:id`); anyone else's through the data door.
 */

interface AttachmentRow {
  id: string;
  file_id: string;
  file_name?: string | null;
  mime_type?: string | null;
  size?: number | null;
  created_at?: string | null;
  /** The uploader's user id, or the user row where a read expanded it. */
  uploaded_by?: string | { id?: string; name?: string | null } | null;
  /** The number of the current version; empty until the first new version. */
  version_number?: number | null;
}

/** What opening or downloading a file needs to know of it. */
type AttachmentFile = Pick<AttachmentRow, 'file_id' | 'file_name' | 'mime_type' | 'size'>;

const versionOfRow = (row: AttachmentRow): number => row.version_number ?? 1;

/** The attachment of `row`, at the version the list shows. */
const attachmentOfRow = (row: AttachmentRow): VersionedAttachment => ({
  id: row.id,
  name: row.file_name || row.file_id,
  fileId: row.file_id,
  versionNumber: versionOfRow(row),
});

const targetOf = (attachment: VersionedAttachment, note?: string): AttachmentVersionTarget => ({
  attachmentId: attachment.id,
  name: attachment.name,
  expectedFileId: attachment.fileId,
  ...(note ? { note } : {}),
});

/**
 * The picked files that are named like a listed attachment, each with the
 * newest such attachment no other picked file took. Only the rows the list
 * holds are compared; macOS writes accents decomposed, so names are normalized.
 */
function sameNameMatches(files: File[], rows: AttachmentRow[]): Array<{ file: File; attachment: VersionedAttachment }> {
  const free = [...rows];
  return files.flatMap((file) => {
    const at = free.findIndex((row) => row.file_name?.normalize('NFC') === file.name.normalize('NFC'));
    return at < 0 ? [] : [{ file, attachment: attachmentOfRow(free.splice(at, 1)[0]!) }];
  });
}

/** The uploader's user id of `row`, whether the read expanded `uploaded_by` or not. */
function uploaderIdOf(row: AttachmentRow): string | null | undefined {
  const by = row.uploaded_by;
  return by && typeof by === 'object' ? by.id : by;
}

export interface RecordAttachmentsPanelProps {
  objectName: string;
  recordId: string;
  /**
   * ObjectUI DataSource (the list read and the delete of another user's upload go through the generic data
   * path; the attach, the caller's own delete and every rename do not).
   */
  dataSource: any;
  /**
   * Current user id. The server stamps `uploaded_by` from the session; the panel no longer sends it.
   * It names the caller's own rows for Delete and Rename when no auth provider supplies the user.
   */
  currentUserId?: string | null;
  className?: string;
}

/**
 * What the panel actually KNOWS about this record's `sys_attachment` list
 * (#4684, #4693) — the five-way vocabulary the sibling surfaces settled on.
 *
 *   - `loading`         — the read is in flight (or has not been issued yet).
 *                         The panel knows nothing and asserts nothing.
 *   - `loaded`          — the read ANSWERED. Only in this state is
 *                         `rows.length` a fact about the record, and only
 *                         here may the panel say "No attachments yet".
 *   - `denied`          — refused for AUTHORIZATION reasons (#4269 / PR
 *                         #4685): 403 / `PERMISSION_DENIED` / `FORBIDDEN` /
 *                         an RLS denial. The caller may not look; the
 *                         record's contents are unknown.
 *   - `api-unavailable` — refused because the OBJECT withholds the API
 *                         entirely (#4693): `OBJECT_API_DISABLED` (404,
 *                         `enable.apiEnabled: false`) or
 *                         `OBJECT_API_METHOD_NOT_ALLOWED` (405, the
 *                         operation is absent from `enable.apiMethods`).
 *                         Both are pure functions of the object's metadata —
 *                         no user, no session, no request body — so unlike
 *                         `denied` this is not something any permission
 *                         grant fixes, and unlike `unavailable` below no
 *                         retry changes the answer either.
 *   - `unavailable`     — the read FAILED for any other reason: a network
 *                         failure (server unreachable, DNS, aborted
 *                         request), a 5xx, or a 401 / `AUTH_REQUIRED` (an
 *                         expired session is authentication, not
 *                         authorization, so the `denied` predicate
 *                         deliberately does not claim it). Also unknown, and
 *                         — unlike `api-unavailable` — genuinely retryable.
 *
 * The split that matters is assert-vs-don't-assert. Before #4684 `denied` and
 * `unavailable` both collapsed into `rows = []`, so a panel that never got an
 * answer told the user "No attachments yet. Upload a file to get started." —
 * an affirmative claim about the record's contents, made from no evidence,
 * over a record that may hold thousands. The house rule this restores landed
 * twice already as a bug fix: `HomeActionCenter` (#4235) may only say "You're
 * all caught up" once the inbox has answered, and an unloadable app list
 * (#4300) is UNKNOWN rather than "no default app".
 *
 * `api-unavailable` was split out of `unavailable` because the same
 * assert-vs-don't-assert reasoning applies to the AFFORDANCE, not just the
 * copy: `unavailable` offers a Retry because an outage or an expired session is
 * exactly what a second attempt can fix, but `OBJECT_API_DISABLED` /
 * `OBJECT_API_METHOD_NOT_ALLOWED` are retry-invariant — every retry of every
 * persona re-fetches the identical refusal, so the button was the same wrong
 * advice as "check your connection", just spelled as a control. Classified
 * with `classifyLoadError` (`@object-ui/react`), the same "is this
 * retry-invariant" verdict `ListView`'s error panel already renders for list
 * views — `classifyLoadError` was lifted out of `ListView.tsx`'s module scope
 * for exactly this reuse. `denied` and `unavailable` keep their pre-#4693
 * meaning (`isPermissionError`, unchanged) — `api-unavailable` is the one new
 * fork, checked before that split.
 */
type AttachmentListStatus = 'loading' | 'loaded' | 'denied' | 'api-unavailable' | 'unavailable';

function formatSize(bytes?: number | null): string {
  if (bytes == null || !Number.isFinite(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Whether a drag carries files (a dragged text selection or link does not). */
function dragHasFiles(e: React.DragEvent): boolean {
  return Array.from(e.dataTransfer?.types ?? []).includes('Files');
}

/**
 * Inside the ObjectStack mobile shell, when it announces `openFile`: fetch the
 * attachment's bytes from the signed URL this panel already fetched with the
 * Console's own session, and hand the BYTES to the shell, which previews or
 * opens them with the OS (objectstack-ai/mobile `docs/HYBRID-SHELL.md`,
 * "Files"; the shell never downloads a URL or reads the session). Answers
 * whether the shell took the file.
 *
 * `false` keeps the browser path (`window.open` on the signed URL), exactly as
 * outside the shell: no shell or an older one, a file over the bridge's
 * `NATIVE_FILE_MAX_BYTES` (judged on the row's size before any byte is
 * fetched, and on the fetched size), a fetch that fails (a cross-origin
 * storage URL without CORS), and the shell refusing (`bad_args`) or failing
 * the call. ⛔ The signed URL is a credential: only bytes cross the
 * bridge, never the URL.
 */
async function openInNativeShell(target: string, row: AttachmentFile): Promise<boolean> {
  if (!nativeHostCan(getNativeHost(), 'openFile')) return false;
  if (typeof row.size === 'number' && row.size > NATIVE_FILE_MAX_BYTES) return false;
  let file: NativeFile;
  try {
    const res = await fetch(target);
    if (!res.ok) return false;
    let blob = await res.blob();
    if (blob.size > NATIVE_FILE_MAX_BYTES) return false;
    if (!blob.type && row.mime_type) blob = new Blob([blob], { type: row.mime_type });
    file = await nativeFileFromBlob(blob, row.file_name || row.file_id);
  } catch {
    return false;
  }
  // Anything but `ok` (the shell refusing the file with `bad_args`, or failing
  // it) takes the browser path, so a tap is never answered worse than before.
  return (await nativeOpenFile(file)).status === 'ok';
}

export const RecordAttachmentsPanel: React.FC<RecordAttachmentsPanelProps> = ({
  objectName,
  recordId,
  dataSource,
  currentUserId,
  className,
}) => {
  const { t } = useObjectTranslation();
  const [rows, setRows] = React.useState<AttachmentRow[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  /**
   * See {@link AttachmentListStatus}. Kept separate from `rows.length === 0`
   * because the two say different things and only one of them is an assertion
   * the panel is entitled to make: "No attachments yet" claims the record
   * HOLDS nothing, while a refused or failed read says only that the panel
   * does not know.
   *
   * Opens at `loading`, not `loaded`: before the effect below has run, the
   * panel has issued no read at all, and a surface that has not read is not
   * entitled to the empty state either (#4684). The guard in `refresh()`
   * leaves it here on purpose — see the comment there.
   */
  const [status, setStatus] = React.useState<AttachmentListStatus>('loading');
  /**
   * objectui#10684 — which `refresh()` call is the CURRENT one. Every call
   * takes the next number, and only the newest may commit `rows` or move
   * `status` off `loading`: when the record changes while a read is in
   * flight, the previous record's answer can otherwise land after the current
   * one and replace its list, or settle first and end `loading` while the
   * current read is still out. Nothing renders from it.
   */
  const refreshSeqRef = React.useRef(0);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const [dragOver, setDragOver] = React.useState(false);
  const { user } = useAuth();
  const displayLocale = useDisplayLocale();

  /**
   * objectui#12047 — the two write affordances follow the caller's grant on
   * `sys_attachment`, read from the permissions the console already holds
   * (`usePermissions`; no request of its own). Since objectui#12082 they are
   * the `attachmentUpload` / `attachmentDelete` rows of the affordance-to-grant
   * map (`resolveAffordance` in `@object-ui/core`), the one table every console
   * CRUD affordance reads. Both rows carry no CRUD-affordance bit: an upload
   * and a delete go through the storage route, not `sys_attachment`'s generic
   * data door, so that door's operation set says nothing about them.
   *
   * Upload needs `create`. Without it the attach at the end of the upload
   * below is refused after the bytes are stored (the server leaves the file
   * pending, and its retention reclaims it); hiding Upload spares the user
   * that round trip.
   *
   * Delete has two doors, and the row's `uploaded_by` picks one. The caller's
   * OWN upload goes through the storage service's removal door
   * (`DELETE /api/v1/attachments/:id`), which reads the row as the caller and
   * admits exactly the row whose `uploaded_by` names them, with no delete
   * grant (the member grant carries read and create only). Anyone else's row
   * goes through the data door, where the object grant is asked first
   * (plugin-security's CRUD check wraps the engine's `beforeDelete` hooks) and
   * only a caller who passes it reaches service-storage's
   * uploader-or-parent-editor rule; the removal door refuses such a row even
   * to a holder of the delete grant. So a row offers Delete when the caller
   * uploaded it, or when the caller holds `delete` — the parent-editor half of
   * the data door's rule is not visible here, and its refusal is mapped below.
   *
   * No flash while permissions load: the console's `MePermissionsProvider`
   * renders none of its children until it holds an answer, and a refetch keeps
   * answering from the answer it holds, so this panel's first render already
   * has its verdict. A failed load never reaches this panel (the provider
   * shows its error screen instead), and with no provider mounted `can`
   * answers `true`, leaving the server's refusal as the gate.
   *
   * The refusal mapping in `friendlyError` stays as the backstop: a grant can
   * change between render and click, and the parent-record gate judges the
   * record, which this verdict cannot see.
   */
  const perms = usePermissions();
  /**
   * On a design or preview surface (the Studio page editor) the record is a
   * sample, and real. An upload, the caller's own delete and every rename go
   * through the storage routes, past the data source that surface hands down,
   * so the panel offers none of its writes there, nor a file's comments (a
   * place to write one): it lists the files.
   */
  // Nor in the app's Design mode, where nothing on the page is saved (objectstack#46438).
  const inDesignMode = useDesignModeActive();
  const previewing = usePreviewMode() || inDesignMode;
  // Nor to a reader who may only read the record: the server refuses each of
  // these writes, their own upload's included (objectstack#46763).
  const readOnly = useRecordWritesWithheld() || previewing;
  const canUpload = !readOnly && resolveAffordance('attachmentUpload', { objectName: 'sys_attachment', perms }).allowed;
  const canDelete = resolveAffordance('attachmentDelete', { objectName: 'sys_attachment', perms }).allowed;
  /**
   * Rename follows the rename door's two limbs. The door renames the caller's
   * OWN upload with no grant beyond read (written on their behalf, as the
   * removal door removes), and writes anyone else's rename through the engine
   * as the caller, which needs the edit grant on `sys_attachment`. So a row
   * offers Rename when the caller uploaded it, or when the caller holds the
   * edit grant; offering it elsewhere would offer a door the server refuses.
   * The edit-grant half is the map's `attachmentRename` row; with no provider
   * mounted it reads open, and the server remains the gate.
   */
  const canEditAttachments = resolveAffordance('attachmentRename', { objectName: 'sys_attachment', perms }).allowed;
  const callerId = user?.id ?? currentUserId ?? null;
  /** Whether the caller uploaded `row`: the comparison both storage doors make on `uploaded_by`. */
  const isOwnUpload = (row: AttachmentRow): boolean => !!callerId && uploaderIdOf(row) === callerId;
  /** Whether the caller uploaded the file `row` names: past the first version the row's uploader does not say. */
  const isOwnFile = (row: AttachmentRow): boolean => isOwnUpload(row) && versionOfRow(row) === 1;
  const canDeleteRow = (row: AttachmentRow): boolean => !readOnly && (isOwnUpload(row) || canDelete);
  const canRename = (row: AttachmentRow): boolean => !readOnly && (isOwnUpload(row) || canEditAttachments);

  // Same base-URL convention as RecordDetailView's raw API fetches: the
  // Vite dev console proxies same-origin `/api` unless VITE_SERVER_URL
  // points elsewhere.
  const baseUrl = (import.meta as any).env?.VITE_SERVER_URL || '';
  // One authenticated fetch (Bearer token from localStorage) reused for the
  // upload adapter and the download-URL fetch — the storage routes require a
  // session and there is no cookie for `credentials: 'include'` to carry.
  const authFetch = React.useMemo(() => createAuthenticatedFetch(), []);
  // Every upload from this panel is attached to this record by the call that
  // completes it (`attachTo`): the server's attach verb, run as the user.
  const adapter = React.useMemo(
    () =>
      createObjectStackUploadAdapter({
        baseUrl,
        scope: 'attachments',
        fetchImpl: authFetch,
        ...(objectName && recordId ? { attachTo: { parentObject: objectName, parentId: recordId } } : {}),
      }),
    [baseUrl, authFetch, objectName, recordId],
  );
  const uploadVersion = React.useCallback(
    async (file: File, { name: _name, ...newVersionOf }: AttachmentVersionTarget, options: UploadOptions) =>
      (
        await createObjectStackUploadAdapter({ baseUrl, scope: 'attachments', fetchImpl: authFetch, newVersionOf }).upload(file, options)
      ).meta ?? {},
    [baseUrl, authFetch],
  );
  const completeVersion = React.useCallback(
    (fileId: string, { name: _name, ...newVersionOf }: AttachmentVersionTarget) =>
      completeAttachmentVersion({ baseUrl, fetchImpl: authFetch }, fileId, newVersionOf),
    [baseUrl, authFetch],
  );

  /** Map the server's fail-closed 40x codes (objectstack-ai/objectstack#2755, objectstack-ai/objectstack#2970) to friendly copy. */
  const friendlyError = React.useCallback(
    (err: unknown): string => {
      const anyErr = err as { code?: string; message?: unknown } | null;
      const raw = String(anyErr?.message ?? err ?? '');
      const has = (code: string) => anyErr?.code === code || raw.includes(code);
      if (has('ATTACHMENT_DELETE_DENIED')) {
        return t('detail.attachmentDeleteDenied', {
          defaultValue: 'Only the uploader or someone who can edit this record may delete this attachment.',
        });
      }
      if (has('ATTACHMENT_VERSION_CHANGED')) {
        return t('detail.attachmentVersionChanged', { defaultValue: 'Someone just updated this attachment' });
      }
      if (has('ATTACHMENT_PARENT_ACCESS')) {
        return t('detail.attachmentParentAccessDenied', {
          defaultValue: "You don't have access to attach files to this record.",
        });
      }
      if (has('ATTACHMENT_DOWNLOAD_DENIED')) {
        return t('detail.attachmentDownloadDenied', {
          defaultValue: "You don't have access to download this attachment.",
        });
      }
      if (has('FILE_DOWNLOAD_NOT_PERMITTED')) {
        return t('detail.attachmentViewOnly', {
          defaultValue: 'You can view this attachment, but you do not have permission to download it.',
        });
      }
      if (has('AUTH_REQUIRED')) {
        return t('detail.attachmentAuthRequired', {
          defaultValue: 'Please sign in to download this attachment.',
        });
      }
      if (has('PERMISSION_DENIED')) {
        return t('detail.attachmentPermissionDenied', {
          defaultValue: "You don't have permission to do that.",
        });
      }
      return raw;
    },
    [t],
  );

  // `quietly` (objectstack#45464): the rows or the state on screen stand until
  // the answer lands, and a failed read leaves them.
  const refresh = React.useCallback(async (quietly = false) => {
    // No data source / no record yet: no read is ISSUED, so `status` stays at
    // whatever it was — `loading` on first mount. Deliberately not forced to
    // `loaded` (that would assert an empty record from zero evidence) and not
    // to `unavailable` (nothing failed; there is no error to report and a
    // Retry would have nothing to retry). Every dep here is in the callback's
    // dependency list, so if one of them arrives later this effect re-runs on
    // its own and the read happens then.
    //
    // The run number is taken BEFORE that return: a call that issues no read
    // still supersedes one in flight for inputs that no longer apply.
    const seq = ++refreshSeqRef.current;
    const isCurrent = () => refreshSeqRef.current === seq;
    if (!dataSource || !objectName || !recordId) return;
    if (!quietly) setStatus('loading');
    try {
      // objectstack#28470 — the record page payload carries this read's
      // answer on the record's open (`seedRecordPageReaders`, under the key
      // the Attachments tab badge counts): the first read takes it, once, and
      // every later one (an upload, a delete, Retry) is the panel's own.
      const seeded = RelatedCountStore.takeRows(
        'sys_attachment',
        recordAttachmentsCountField(objectName),
        recordId,
        undefined,
        RECORD_PAGE_ATTACHMENT_ROWS,
      );
      const res: any = seeded
        ? { data: (await seeded).rows }
        : await dataSource.find('sys_attachment', {
            $filter: { parent_object: objectName, parent_id: recordId },
            $orderby: { created_at: 'desc' },
            $top: RECORD_PAGE_ATTACHMENT_ROWS,
            $expand: ['uploaded_by'],
          });
      const items: AttachmentRow[] = Array.isArray(res) ? res : res?.data ?? [];
      // objectui#10684 — a superseded answer is dropped on arrival.
      if (!isCurrent()) return;
      setRows((shown) => (quietly && sameRelatedRows({ rows: shown }, { rows: items }) ? shown : items));
      // The read ANSWERED — only now is `rows.length === 0` a fact about the
      // record rather than an absence of information, and only now may the
      // empty state below speak.
      setStatus('loaded');
    } catch (err) {
      // objectui#10684 — and so is a superseded failure: it describes a read
      // for inputs that no longer apply, so it may not end `loading` either.
      if (!isCurrent() || quietly) return;
      setRows([]);
      // The read did NOT answer. Which of the three unknown states applies
      // turns on two questions, checked in order — is the object's API
      // withheld entirely, and if not, is this caller forbidden?
      //
      // `api-unavailable` (#4693) is checked FIRST, on the CODE alone (via
      // `classifyLoadError`, shared with `ListView`'s error panel):
      // `OBJECT_API_DISABLED` (404) / `OBJECT_API_METHOD_NOT_ALLOWED` (405).
      // Both are pure functions of the object's `enable` block — no user, no
      // session — so no persona and no retry changes the answer, and it must
      // run before the `denied` check below: a 404/405 carries no status this
      // predicate would confuse with a real permission refusal, but checking
      // order still matters for future codes that could overlap.
      //
      // `denied` (#4269 / PR #4685) uses the same house predicate the
      // kanban/calendar/form surfaces branch on: HTTP 403,
      // `PERMISSION_DENIED`/`FORBIDDEN`, or an RLS denial. It deliberately
      // does NOT claim a 401 — an expired session is authentication, not
      // authorization, and "you don't have access" is the wrong sentence for a
      // user who only needs to sign in again.
      //
      // `unavailable` (#4684) takes everything else that reaches this catch:
      // a network failure, a 5xx, a 401/`AUTH_REQUIRED`. Note what does NOT
      // arrive here — the ObjectStack adapter's `find()` degrades a bare 404
      // (collection absent on an older stack) to `{ data: [], total: 0 }`
      // (data-objectstack `is404Error`, objectui#4408), so the "table not yet
      // provisioned" case still resolves through the success path above and
      // still renders the empty state. It never depended on this catch
      // swallowing it.
      //
      // Nothing from the error is rendered in any of the three states — each
      // shows its i18n sentence and nothing else. objectui#2532's failure mode
      // (raw dump / status code / leaked row count) must stay absent, and
      // `setError` is deliberately NOT called here: a failed LIST is a state
      // of the panel, not an error banner about an action the user took.
      setStatus(
        classifyLoadError(err) === 'api-disabled'
          ? 'api-unavailable'
          : isPermissionError(err)
            ? 'denied'
            : 'unavailable',
      );
    }
  }, [dataSource, objectName, recordId]);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  // objectstack#45464 — the record page asks this after a write nobody can name
  // (the assistant's). The panel takes its rows from the page's one request, or
  // sends its own query again. No other part shows them, so it draws them itself
  // and names no object.
  useRelatedReader({
    windows: () => (dataSource && objectName && recordId
      ? [{ object: 'sys_attachment', field: recordAttachmentsCountField(objectName), top: RECORD_PAGE_ATTACHMENT_ROWS }]
      : []),
    readAgain: async () => {
      if (status !== 'loading') await refresh(true);
      return [];
    },
  });

  /**
   * objectstack#39274 — each dropped or picked file gets its own row at the
   * top of the list, with its progress, a cancel, and on failure its reason
   * with Retry and Remove (`AttachmentUploadRows.tsx`). Every file goes
   * blob → sys_file → sys_attachment through the presigned three-step flow,
   * whose completion attaches it to this record as the user (the server
   * checks the create grant, edit access to the record, `enable.files`, and
   * that the file is the user's own upload). A completion that attached
   * nothing is that file's failure, never a silent success.
   */
  const describeUploadFailure = React.useCallback(
    (err: unknown): string => {
      const anyErr = err as { code?: unknown; status?: unknown } | null;
      // The storage doors refuse a file over the saved upload limit with
      // `413 PAYLOAD_TOO_LARGE`, before any byte is stored.
      if (anyErr?.code === 'PAYLOAD_TOO_LARGE' || anyErr?.status === 413) {
        return t('detail.attachmentTooLarge', { defaultValue: 'This file is over the size limit.' });
      }
      return friendlyError(err);
    },
    [friendlyError, t],
  );
  /** The version dialog that is open. A new version's own dialog opens over the history. */
  const [versionStep, setVersionStep] = React.useState<
    | { kind: 'history'; attachment: VersionedAttachment }
    | { kind: 'sameName'; files: File[]; matches: ReturnType<typeof sameNameMatches> }
    | { kind: 'changed'; uploadKey: string }
    | null
  >(null);
  const [newVersion, setNewVersion] = React.useState<{ attachment: VersionedAttachment; file: File } | null>(null);
  React.useEffect(
    () => () => {
      setVersionStep(null);
      setNewVersion(null);
    },
    [objectName, recordId],
  );
  const announceUploaded = (attachmentId: string, count: number, version?: UploadedVersion) => {
    notifyDataChanged({ objectName: 'sys_attachment', recordId: attachmentId });
    if (version) {
      toast.success(
        t('detail.attachmentVersionNow', {
          defaultValue: '{{name}} is now version {{version}}',
          name: version.fileName,
          version: version.versionNumber,
        }),
      );
    } else if (count > 0) {
      toast.success(t('detail.attachmentsUploaded', { count, defaultValue: '{{count}} attachments uploaded' }));
    }
  };
  const uploadQueue = useAttachmentUploads({
    adapter,
    uploadVersion,
    completeVersion,
    onVersionChanged: (uploadKey) => {
      setVersionStep({ kind: 'changed', uploadKey });
      void refresh(true);
    },
    scope: `${objectName}/${recordId}`,
    describeFailure: describeUploadFailure,
    onUploaded: (attachmentId, version) => {
      // objectstack#36423 — the upload writes `sys_attachment` through the
      // storage route, not the data source, so no mutation event carries
      // it: announce it, for a reader that counts this record's files (a
      // board card's footer). A batch of new attachments has one toast, below.
      announceUploaded(attachmentId, 0, version);
      void refresh();
    },
    onBatchSettled: (count) => {
      toast.success(t('detail.attachmentsUploaded', { count, defaultValue: '{{count}} attachments uploaded' }));
    },
    // Dropped on an earlier record, or before the panel closed: it is attached
    // there. Announced and toasted (the toaster is the console's), not re-read here.
    onUploadedElsewhere: (attachmentId, version) => announceUploaded(attachmentId, 1, version),
  });
  const uploading = uploadQueue.activeCount > 0;
  const startUploads = uploadQueue.start;
  const handleFiles = React.useCallback(
    (files: FileList | null) => {
      const picked = files ? Array.from(files) : [];
      if (inputRef.current) inputRef.current.value = '';
      if (picked.length === 0 || !dataSource || !objectName || !recordId) return;
      setError(null);
      const matches = sameNameMatches(picked, rows);
      if (matches.length > 0) setVersionStep({ kind: 'sameName', files: picked, matches });
      else startUploads(picked.map((file) => ({ file })));
    },
    [dataSource, objectName, recordId, startUploads, rows],
  );

  // A new version's file is picked first, then its dialog opens; "Choose another
  // file" in that dialog comes back here with the same attachment.
  const versionInputRef = React.useRef<HTMLInputElement | null>(null);
  const versionTargetRef = React.useRef<VersionedAttachment | null>(null);
  const pickNewVersion = (attachment: VersionedAttachment) => {
    versionTargetRef.current = attachment;
    versionInputRef.current?.click();
  };

  /**
   * objectui#12248 — a delete asks first, through the console's ordinary
   * destructive-action confirm: the same `ActionConfirmDialog` the record
   * page's own Delete opens (objectui#11001), mounted here with the same
   * promise-based state, and painted destructive the same way. Before this the
   * row's button deleted at once (`DELETE sys_attachment/…` answered 200 with
   * no question asked). A cancel settles `false` and nothing is sent.
   */
  const [confirmState, setConfirmState] = React.useState<ConfirmDialogState>({ open: false, message: '' });
  const confirmDelete = React.useCallback<ConfirmationHandler>(
    (message, options) =>
      new Promise<boolean>((resolve) => {
        setConfirmState({ open: true, message, options, resolve });
      }),
    [],
  );

  /**
   * One call to the storage service's attachment doors at
   * `/api/v1/attachments/:id` (the removal door's `DELETE`, the rename door's
   * `PATCH`, the version doors under it): answers the response body's `data`, or throws the door's refusal
   * as an error carrying its `code`, for `friendlyError` to name.
   */
  const callAttachmentDoor = React.useCallback(
    async (rowId: string, init: RequestInit, failure: string, path = ''): Promise<Record<string, unknown> | undefined> => {
      const res = await authFetch(`${baseUrl}/api/v1/attachments/${encodeURIComponent(rowId)}${path}`, init);
      let body: { data?: Record<string, unknown>; error?: { code?: string; message?: string } } | null = null;
      try {
        body = await res.json();
      } catch {
        /* non-JSON body */
      }
      if (!res.ok) {
        const code = body?.error?.code;
        throw Object.assign(new Error(body?.error?.message ?? `${failure} (${res.status})`), { code });
      }
      return body?.data;
    },
    [authFetch, baseUrl],
  );

  const handleDelete = React.useCallback(
    async (row: AttachmentRow) => {
      if (!dataSource) return;
      const confirmed = await confirmDelete(
        t('detail.deleteAttachmentConfirm', {
          defaultValue: 'Are you sure you want to delete the attachment "{{name}}"?',
          name: row.file_name || row.file_id,
        }),
        {
          title: t('detail.deleteAttachment', { defaultValue: 'Delete attachment' }),
          confirmText: t('objectActions.deleteConfirmButton', { defaultValue: 'Delete' }),
          destructive: true,
        },
      );
      if (!confirmed) return;
      setError(null);
      try {
        if (callerId && uploaderIdOf(row) === callerId) {
          // The caller's own upload: the removal door, which needs no delete grant.
          await callAttachmentDoor(row.id, { method: 'DELETE' }, 'Delete failed');
          // The removal door is not the data source either (see the upload).
          notifyDataChanged({ objectName: 'sys_attachment', recordId: row.id });
        } else {
          await dataSource.delete('sys_attachment', row.id);
        }
        setRows((prev) => prev.filter((r) => r.id !== row.id));
      } catch (err: any) {
        // With the `delete` grant, the button renders for every row: the
        // server's record gate (uploader-or-parent-editor,
        // objectstack-ai/objectstack#2755) is not something the client can
        // pre-compute, so a denial surfaces here as friendly copy instead
        // (objectui#12047 removed the button only where the grant is absent).
        setError(friendlyError(err));
      }
    },
    [dataSource, callerId, callAttachmentDoor, friendlyError, confirmDelete, t],
  );

  /**
   * Rename: offered to the row's uploader, and to a reader who holds the edit
   * grant (`canRename`), because the server renames by the attachment delete
   * rule — the uploader, or an editor of the record — and writes an editor's
   * rename as the caller. The dialog closes on a stored name and stays open on
   * a refusal, which the panel's error line names.
   */
  const [renaming, setRenaming] = React.useState<AttachmentRow | null>(null);
  const handleRename = React.useCallback(
    async (row: AttachmentRow, fileName: string): Promise<boolean> => {
      setError(null);
      try {
        const data = await callAttachmentDoor(
          row.id,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ file_name: fileName }),
          },
          'Rename failed',
        );
        const stored = data?.file_name;
        if (typeof stored !== 'string') throw new Error('The server renamed the attachment but did not answer its stored name');
        setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, file_name: stored } : r)));
        return true;
      } catch (err: any) {
        setError(
          err?.code === 'RECORD_NOT_ACCESSIBLE'
            ? t('detail.attachmentRenameDenied', {
                defaultValue: 'Only the uploader or someone who can edit this record may rename this attachment.',
              })
            : friendlyError(err),
        );
        return false;
      }
    },
    [callAttachmentDoor, friendlyError, t],
  );

  /**
   * A storage door's answer for a row: the one read both the download and the
   * preview go through. Throws the server's code on a refusal.
   */
  const doorAnswerFor = React.useCallback(
    async (row: Pick<AttachmentFile, 'file_id'>, door: `/url?purpose=${FileLinkPurpose}` | '/preview/url'): Promise<any> => {
      // The stable `/files/:fileId` endpoint now requires an authenticated
      // session for attachments-scope files (objectstack-ai/objectstack#2970) — an <a href> can't
      // carry the Bearer token. Fetch a short-lived signed URL with auth,
      // then open it (the signed URL itself needs no credentials).
      const res = await authFetch(
        `${baseUrl}/api/v1/storage/files/${encodeURIComponent(row.file_id)}${door}`,
      );
      if (!res.ok) {
        let code: string | undefined;
        try {
          // Read BOTH error dialects, the same way the success branch below
          // reads both `url` shapes. The storage service moved its error
          // code from a sibling of `error` into the declared
          // `{ success: false, error: { code, message } }` envelope
          // (objectstack#3675); a console build is deployed independently of
          // the server it talks to, so it has to keep understanding the
          // older top-level `code` too. Without the nested branch the 401/403
          // downgrade silently to "Download failed (403)" and the friendly
          // copy below never fires.
          const body = (await res.json()) as { code?: string; error?: { code?: string } } | null;
          code = body?.error?.code ?? body?.code;
        } catch {
          /* non-JSON body */
        }
        throw Object.assign(new Error(code ?? `Download failed (${res.status})`), { code, status: res.status });
      }
      return res.json();
    },
    [authFetch, baseUrl],
  );
  /** The link in a door's answer, absolute. */
  const linkIn = React.useCallback(
    (body: any): FilePreviewCopy => {
      // Both URL dialects, for the same independent-deploy reason as the
      // error branch above: the route answered a bare `{ url }` until
      // objectstack#3689 moved it into the declared
      // `{ success: true, data: { url } }` envelope.
      const url: string | undefined = body?.url ?? body?.data?.url;
      if (!url) throw new Error('Download URL missing from response');
      // The preview door's answer for a workbook it cut to its first rows
      // (objectstack#42573): the dialog says so above the copy.
      const truncation = body?.data?.truncation;
      return {
        url: /^https?:/i.test(url) ? url : `${baseUrl}${url}`,
        ...(truncation && typeof truncation.maxSheetRows === 'number' ? { truncation } : {}),
      };
    },
    [baseUrl],
  );
  const signedUrlFor = React.useCallback(
    // `purpose` is what the audit log hears: only a download leaves a row there.
    async (row: Pick<AttachmentFile, 'file_id'>, purpose: FileLinkPurpose): Promise<string> =>
      linkIn(await doorAnswerFor(row, `/url?purpose=${purpose}`)).url,
    [doorAnswerFor, linkIn],
  );

  // Where the organization restricts downloads (objectstack#46121), the answer
  // hangs on the right to edit this record and on who uploaded the file, so one
  // file somebody else uploaded is asked about for the menus of them all, not a
  // signed link per row. Download waits for a yes. A file another record holds
  // too may be answered differently: the preview asks for the very file it
  // shows, and a refused download says why. A row past its first version may name
  // a file the caller uploaded, so it is asked about only when no other can be.
  const restricted = perms.fileDownloadsRestricted === true;
  const askedRow = restricted
    ? rows.find((row) => !isOwnUpload(row) && versionOfRow(row) === 1) ?? rows.find((row) => !isOwnFile(row))
    : undefined;
  const askedFileId = askedRow?.file_id;
  const [servedFileId, setServedFileId] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!askedRow) return;
    let live = true;
    void signedUrlFor(askedRow, 'view').then(
      () => live && setServedFileId(askedRow.file_id),
      () => live && setServedFileId(null),
    );
    return () => {
      live = false;
    };
    // Keyed on the file's id, never on the row object (ui/AGENTS.md #10).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askedFileId, signedUrlFor]);
  const mayDownloadOthers = !askedFileId || servedFileId === askedFileId;

  const downloadFile = React.useCallback(
    async (file: AttachmentFile) => {
      const target = await signedUrlFor(file, 'download');
      if (await openInNativeShell(target, file)) return;
      window.open(target, '_blank', 'noopener,noreferrer');
    },
    [signedUrlFor],
  );
  const handleDownload = React.useCallback(
    async (row: AttachmentFile) => {
      setError(null);
      try {
        await downloadFile(row);
      } catch (err: any) {
        setError(friendlyError(err));
      }
    },
    [downloadFile, friendlyError],
  );

  // The watermarked copy (objectstack#46319), offered to everyone who reads the
  // files, whether they may have the originals or not. Its door answers the
  // bytes and, on a refusal, the sentence to show.
  const offersWatermarked = perms.watermarkedCopiesOffered === true;
  const watermarkedCopyOf = React.useCallback(
    (fileId: string, signal?: AbortSignal) =>
      fetchWatermarkedCopy(`${baseUrl}/api/v1/storage/files/${encodeURIComponent(fileId)}/watermarked`, authFetch as typeof fetch, signal),
    [authFetch, baseUrl],
  );
  const [marking, setMarking] = React.useState(false);
  const handleWatermarkedDownload = React.useCallback(
    async (row: AttachmentFile) => {
      setError(null);
      setMarking(true);
      const working = toast.loading(t('fields.filePreview.watermarking', { defaultValue: 'Adding the watermark…' }));
      try {
        const copy = await watermarkedCopyOf(row.file_id);
        await saveWatermarkedCopy(copy, row.file_name || row.file_id);
        const { pages, sheetRows } = copy.incomplete ?? {};
        if (pages) {
          toast.warning(
            t('fields.filePreview.watermarkedPages', {
              defaultValue: 'The watermarked copy holds only the first {{limit}} pages of this file.',
              limit: pages,
            }),
          );
        }
        if (sheetRows) {
          toast.warning(
            t('fields.filePreview.watermarkedSheets', {
              defaultValue: 'The watermarked copy holds only the first {{limit}} rows of each sheet.',
              limit: sheetRows,
            }),
          );
        }
      } catch (err) {
        setError(
          (err instanceof Error && err.message) ||
            t('fields.filePreview.watermarkedFailed', {
              defaultValue: 'The watermarked copy could not be downloaded. Try again in a moment.',
            }),
        );
      } finally {
        toast.dismiss(working);
        setMarking(false);
      }
    },
    [watermarkedCopyOf, t],
  );

  const loadVersions = React.useCallback(
    async (attachmentId: string): Promise<AttachmentVersion[]> => {
      const data = await callAttachmentDoor(attachmentId, {}, 'Reading the versions failed', '/versions');
      if (!Array.isArray(data?.versions)) throw new Error('The server did not answer the versions of the attachment');
      return data.versions as AttachmentVersion[];
    },
    [callAttachmentDoor],
  );
  const restoreVersion = async (
    attachment: VersionedAttachment,
    version: AttachmentVersion,
    current: AttachmentVersion | undefined,
    note: string,
  ): Promise<void> => {
    try {
      const data = await callAttachmentDoor(
        attachment.id,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ note, expectedFileId: current?.fileId ?? attachment.fileId }),
        },
        'Restore failed',
        `/versions/${version.versionNumber}/restore`,
      );
      announceUploaded(attachment.id, 0, {
        fileName: version.fileName ?? attachment.name,
        versionNumber: Number(data?.versionNumber),
      });
    } finally {
      // After a refusal too: the attachment may have moved on.
      void refresh(true);
    }
  };
  /**
   * The versions of one attachment are on one record, so one file that somebody
   * else uploaded answers for them all. A file's uploader is who added the first
   * version that names it: a restore names an older file again, for another person.
   */
  const downloadableVersions = async (versions: AttachmentVersion[]) => {
    if (!restricted) return () => true;
    const oldestFirst = [...versions].sort((a, b) => a.versionNumber - b.versionNumber);
    const own = (version: AttachmentVersion) =>
      !!callerId && oldestFirst.find((v) => v.fileId === version.fileId)?.uploadedBy === callerId;
    const other = versions.find((version) => !own(version));
    const served = !!other && (await signedUrlFor({ file_id: other.fileId }, 'view').then(() => true, () => false));
    return (version: AttachmentVersion) => served || own(version);
  };

  // The in-page preview (objectstack#36442): the row whose name was clicked,
  // and the rows as the dialog's set, so previous / next walk the list. Held by
  // its id: a read while it is open can put rows before it.
  const [previewId, setPreviewId] = React.useState<string | null>(null);
  // The comments beside the previewed file, kept open while walking the list.
  const [commentsOpen, setCommentsOpen] = React.useState(false);
  // The file the page's address names (a comment notice's link): opened with its
  // comments once the list holds it, and once per link; gone from the address
  // (Back), the file closes. One the list does not hold (deleted since, or past
  // the rows it reads) opens nothing.
  const link = React.useContext(AttachmentLinkContext);
  const linkKey = link ? JSON.stringify([link.attachmentId, link.threadId, link.commentId]) : null;
  const [openedLink, setOpenedLink] = React.useState<string | null>(null);
  const linkListed = !!link && rows.some((row) => row.id === link.attachmentId);
  if (linkKey !== openedLink && (linkKey === null || linkListed)) {
    setOpenedLink(linkKey);
    setPreviewId(link?.attachmentId ?? null);
    setCommentsOpen(linkKey !== null);
  }
  // Read by name: reading `objects` would load the whole registry onto a record's open.
  const metadata = useMetadata();
  const parentObject = readObjectsByName(metadata, rows.length > 0 ? [objectName] : []).find(
    (o) => (o as { name?: unknown } | null)?.name === objectName,
  ) as { enable?: { feeds?: boolean } } | undefined;
  const feedsOn = parentObject?.enable?.feeds !== false;
  const commentsOffered = !previewing && feedsOn && !!callerId && !!dataSource && perms.can('sys_comment', 'read');
  const { comments: openThreads } = useRecordCounts({
    dataSource,
    objectName: 'sys_attachment',
    recordIds: rows.map((row) => row.id),
    comments: commentsOffered,
    attachments: false,
  });
  const previewSignedUrl = React.useCallback(
    async (file: FilePreviewItem, _index: number, purpose: FileLinkPurpose = 'view'): Promise<string> => {
      try {
        return await signedUrlFor({ file_id: file.id! }, purpose);
      } catch (err) {
        // The download's own copy for the download's own refusal.
        throw Object.assign(new Error(friendlyError(err)), { cause: err });
      }
    },
    [signedUrlFor, friendlyError],
  );
  /**
   * An Office file's PDF copy (objectstack#42549), minted by the storage
   * preview door after the download's own check. The door's `PREVIEW_*` code
   * goes to the dialog, which draws its state; the download gate's refusal is
   * the download's own copy, as for every other file. While the door makes the
   * copy it answers "generating" (objectstack#42570): that goes to the dialog
   * as it is, which asks again.
   */
  const previewCopyUrl = React.useCallback(
    async (file: FilePreviewItem): Promise<FilePreviewCopy | FilePreviewGenerating> => {
      try {
        const body = await doorAnswerFor({ file_id: file.id! }, '/preview/url');
        return body?.data?.status === 'generating' ? (body.data as FilePreviewGenerating) : linkIn(body);
      } catch (err: any) {
        if (typeof err?.code === 'string' && err.code.startsWith('PREVIEW_')) throw err;
        // A server older than the preview door has no such route: its 404 is
        // not the file's, and the file is download only, as it was there.
        if (err?.status === 404 && err?.code !== 'FILE_NOT_FOUND') {
          throw Object.assign(new Error('PREVIEW_NOT_CONFIGURED'), { code: 'PREVIEW_NOT_CONFIGURED' });
        }
        throw Object.assign(new Error(friendlyError(err)), { cause: err });
      }
    },
    [doorAnswerFor, linkIn, friendlyError],
  );

  // Nor to a reader the page already knows may not edit this record: the server
  // takes a file only from who may (objectstack#46527).
  const recordNotEditable = React.useContext(RecordNotEditableContext) === recordRef(objectName, recordId);
  // Upload is offered (the header's 「+ 上传」, the empty line's 「选择文件」 and
  // a drop anywhere on the panel) only to a caller holding the `create` grant
  // and only on a list that answered or is still loading — see the comment on
  // the header's button below.
  const uploadOffered =
    canUpload && !recordNotEditable && status !== 'denied' && status !== 'api-unavailable' && status !== 'unavailable';
  const pickFiles = () => inputRef.current?.click();
  const changedUpload =
    versionStep?.kind === 'changed' ? uploadQueue.uploads.find((upload) => upload.key === versionStep.uploadKey) : undefined;
  // A finished upload's own row gives way to the list's row for it.
  const listedIds = new Set(rows.map((row) => row.id));
  const visibleUploads = uploadQueue.uploads.filter(
    (upload) => !(upload.state === 'done' && upload.attachmentId && listedIds.has(upload.attachmentId)),
  );
  // Who uploaded a row: the name where the read expanded the user, the viewer's
  // own name for the viewer's own upload, and nothing otherwise.
  const uploaderOf = (row: AttachmentRow): string => {
    const by = row.uploaded_by;
    if (by && typeof by === 'object') return by.name ?? '';
    return by && user?.id === by ? user?.name ?? '' : '';
  };
  const dayOf = (at: string | null | undefined): string =>
    !at || Number.isNaN(new Date(at).getTime()) ? '' : formatDate(at, undefined, { locale: displayLocale });
  const whenOf = (row: AttachmentRow): string => dayOf(row.created_at);
  const previewIndex = previewId === null ? -1 : rows.findIndex((row) => row.id === previewId);
  const previewRow = rows[previewIndex];
  const previewFiles: FilePreviewItem[] = rows.map((row) => ({
    id: row.file_id,
    name: row.file_name || row.file_id,
    mimeType: row.mime_type ?? undefined,
    size: row.size ?? undefined,
    detail: [uploaderOf(row), whenOf(row)].filter(Boolean).join(' · ') || undefined,
  }));
  // The previewed attachment's versions (objectstack#46527): one read for the
  // menu and for the marks on its comments, and none for a file with a single
  // version. Read again when the list shows another version of it.
  const [readVersions, setReadVersions] = React.useState<{ attachmentId: string; versions: AttachmentVersion[] } | null>(null);
  const versionedId = previewRow && versionOfRow(previewRow) > 1 ? previewRow.id : undefined;
  const versionedNumber = previewRow && versionOfRow(previewRow);
  React.useEffect(() => {
    if (!versionedId) return;
    let live = true;
    loadVersions(versionedId).then(
      (versions) => live && setReadVersions({ attachmentId: versionedId, versions }),
      // The file still shows, without the menu; the history says what went wrong.
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [versionedId, versionedNumber, loadVersions]);
  const previewVersions = versionedId && readVersions?.attachmentId === versionedId ? readVersions.versions : undefined;
  // The old version looked at, and what a refused restore of it said. Once
  // restored, it is looked at until the list has a newer version than the one
  // it was restored over: the latest known before that is the replaced one.
  const [look, setLook] = React.useState<{
    attachmentId: string;
    versionNumber: number;
    problem?: string;
    restoredOver?: number;
  } | null>(null);
  // An answer that arrives after the reader moved to another attachment is not that one's.
  const ofPreviewed = (said: { problem?: string; restoredOver?: number }) =>
    setLook((prev) => (prev && prev.attachmentId === previewRow?.id ? { ...prev, ...said } : prev));
  const currentVersion = previewVersions?.find((version) => version.current);
  const looking =
    look?.attachmentId === versionedId && (look?.restoredOver === undefined || look.restoredOver === currentVersion?.versionNumber);
  const shownVersion =
    (looking ? previewVersions?.find((version) => version.versionNumber === look?.versionNumber) : undefined) ?? currentVersion;
  const oldVersion = shownVersion?.current ? undefined : shownVersion;
  const closePreview = () => {
    setPreviewId(null);
    setLook(null);
    setCommentsOpen(false);
    link?.onClosed();
  };
  // Deleted while it was open: the preview closes, and shows no neighbour.
  const previewGone = previewId !== null && !previewRow && status === 'loaded';
  const close = React.useRef(closePreview);
  React.useLayoutEffect(() => {
    close.current = closePreview;
  });
  React.useEffect(() => {
    if (previewGone) close.current();
  }, [previewGone]);
  // Somebody added a version since the list was read: read the list again.
  const listBehind = !!currentVersion && !!versionedNumber && currentVersion.versionNumber > versionedNumber;
  React.useEffect(() => {
    if (listBehind) void refresh(true);
  }, [listBehind, refresh]);
  if (previewRow && shownVersion) {
    const file = previewFiles[previewIndex]!;
    previewFiles[previewIndex] = {
      ...file,
      // The version's own file, for the current one too: it can be newer than
      // the row. When the row is at it, the row's name is the one after a rename.
      ...(oldVersion || shownVersion.fileId !== file.id
        ? {
            id: shownVersion.fileId,
            name: shownVersion.fileName ?? file.name,
            mimeType: shownVersion.mimeType ?? undefined,
            size: shownVersion.size ?? undefined,
          }
        : {}),
      // Of the version, not of the attachment's first upload.
      detail: [shownVersion.uploadedByName, dayOf(shownVersion.uploadedAt)].filter(Boolean).join(' · ') || undefined,
    };
  }
  // A drop anywhere on the panel uploads, like 「+ 上传」. While files are
  // uploading the Upload button is disabled and a drop is taken (so the browser
  // does not open the file) but not uploaded, and no drop hint is offered.
  // A dialog of the panel is elsewhere in the page and its events still come
  // here: a file dropped on one never uploads behind it. The dialog of a new
  // version takes it as its file.
  const onPanel = (e: React.DragEvent<HTMLDivElement>) => e.currentTarget.contains(e.target as Node);
  const dropHandlers = uploadOffered
    ? {
        onDragOver: (e: React.DragEvent<HTMLDivElement>) => {
          if (!dragHasFiles(e)) return;
          e.preventDefault();
          if (uploading || (!onPanel(e) && !newVersion)) {
            e.dataTransfer.dropEffect = 'none';
            return;
          }
          if (onPanel(e) && !dragOver) setDragOver(true);
        },
        onDragLeave: (e: React.DragEvent<HTMLDivElement>) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false);
        },
        onDrop: (e: React.DragEvent<HTMLDivElement>) => {
          if (!dragHasFiles(e)) return;
          e.preventDefault();
          setDragOver(false);
          if (uploading) return;
          const file = e.dataTransfer.files[0];
          if (onPanel(e)) handleFiles(e.dataTransfer.files);
          else if (newVersion && file) setNewVersion({ ...newVersion, file });
        },
      }
    : {};

  return (
    <div
      className={cn(
        '@container relative rounded-md transition-colors',
        dragOver && 'min-h-24 bg-primary/5 outline-dashed outline-2 outline-offset-2 outline-primary/60',
        className,
      )}
      data-testid="record-attachments-panel"
      data-attachments-drop={uploadOffered ? '' : undefined}
      {...dropHandlers}
    >
      {dragOver && <AttachmentDropHint t={t} />}
      <div className="flex h-9 items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Paperclip className="h-4 w-4 text-muted-foreground" />
          <span>{t('detail.attachments', { defaultValue: 'Attachments' })}</span>
          {rows.length > 0 && (
            <span className="text-xs text-muted-foreground">({rows.length})</span>
          )}
        </div>
        {uploadOffered && (
          <div className="flex items-center gap-2">
            <input
              ref={inputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => handleFiles(e.target.files)}
            />
            <input
              ref={versionInputRef}
              type="file"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file && versionTargetRef.current) setNewVersion({ attachment: versionTargetRef.current, file });
              }}
              data-attachment-version-input=""
            />
            <Button
              variant="ghost"
              size="sm"
              className="h-11 sm:h-7 px-2 text-xs"
              disabled={uploading}
              onClick={pickFiles}
              data-attachments-upload=""
            >
              {uploading ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 me-1 animate-spin" />
                  {t('detail.attachmentsUploading', {
                    count: uploadQueue.activeCount,
                    defaultValue: 'Uploading {{count}} files',
                  })}
                </>
              ) : (
                <>
                  <Plus className="h-3.5 w-3.5 me-1" />
                  {t('detail.uploadAttachment', { defaultValue: 'Upload' })}
                </>
              )}
            </Button>
          </div>
        )}
      </div>

      {error && (
        <div className="py-1.5 text-xs text-destructive" role="alert">
          {error}
        </div>
      )}

      {/*
        The order of this chain IS the assertion discipline (#4235, #4300,
        #4269, #4684): every state that means "the panel does not know" is
        answered before `rows.length === 0` is allowed to mean "the record
        holds nothing". `rows` is emptied on every failure, so any unknown
        state reaching the empty branch would render the exact lie these
        cards exist to remove.

        `status === 'loading' && rows.length === 0` (not `status === 'loading'`
        alone) is unchanged from the pre-#4684 shape: a refresh over an
        already-populated list keeps showing that list instead of blanking it
        to a spinner.
      */}
      {/*
        objectstack#39274 — each file being uploaded, or failed, sits at the
        top of the list in its own row. A finished one stays there, marked
        Uploaded, only until the list's own row for it arrives, which then
        carries the mark.
      */}
      {visibleUploads.length > 0 && (
        <ul className="border-t" data-testid="attachment-upload-rows">
          {visibleUploads.map((upload) => (
            <AttachmentUploadRow
              key={upload.key}
              upload={upload}
              onCancel={() => uploadQueue.cancel(upload.key)}
              onRetry={() =>
                upload.pendingFileId ? setVersionStep({ kind: 'changed', uploadKey: upload.key }) : uploadQueue.retry(upload.key)
              }
              onRemove={() => uploadQueue.remove(upload.key)}
              formatBytes={formatSize}
              t={t}
            />
          ))}
        </ul>
      )}

      {status === 'loading' && rows.length === 0 && visibleUploads.length === 0 ? (
        <div className="py-2 text-sm text-muted-foreground flex items-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin" />
          {t('detail.loadingAttachments', { defaultValue: 'Loading attachments…' })}
        </div>
      ) : status === 'denied' ? (
        // Checked BEFORE the empty state, and rendering only the i18n
        // sentence: no status code, no server message, no row (#2532).
        <div
          className="py-2 text-sm text-muted-foreground flex items-center gap-2"
          data-testid="record-attachments-denied"
        >
          <Lock className="h-4 w-4 shrink-0" />
          {t('detail.attachmentsAccessDenied', {
            defaultValue: "You don't have access to these attachments.",
          })}
        </div>
      ) : status === 'api-unavailable' ? (
        // `OBJECT_API_DISABLED` / `OBJECT_API_METHOD_NOT_ALLOWED` (#4693): a
        // pure function of the object's `enable` block, not a permission and
        // not an outage — no persona and no retry changes the answer. Like
        // the other two failure states this renders ONLY the i18n sentence
        // (#2532), and — unlike `unavailable` below — deliberately offers NO
        // Retry: the button would re-fetch the identical refusal every time.
        <div
          className="py-2 text-sm text-muted-foreground flex items-center gap-2"
          data-testid="record-attachments-api-unavailable"
        >
          <Ban className="h-4 w-4 shrink-0" />
          {t('detail.attachmentsApiUnavailable', {
            defaultValue: 'The attachments list is not available on this object.',
          })}
        </div>
      ) : status === 'unavailable' ? (
        // The read never answered (#4684): network failure, 5xx, or an expired
        // session. Like the denied state above this renders ONLY the i18n
        // sentence — no status code, no server message, no row count (#2532) —
        // and, unlike it, offers a Retry: an outage and a lapsed session are
        // both things a second attempt can genuinely fix.
        //
        // The Retry cannot double-fetch. `refresh()` sets `status` to
        // `loading` synchronously and `rows` is already empty here, so the
        // branch above wins on the very next render and this button — with the
        // only handler that calls `refresh()` — unmounts for the duration of
        // the read.
        <div
          className="py-2 text-sm text-muted-foreground flex flex-col items-start gap-2"
          data-testid="record-attachments-unavailable"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            {t('detail.attachmentsLoadFailed', {
              defaultValue: "We couldn't load the attachments for this record.",
            })}
          </div>
          <Button variant="outline" size="sm" onClick={() => void refresh()}>
            <RefreshCw className="h-4 w-4 me-1" />
            {t('detail.retryLoadAttachments', { defaultValue: 'Retry' })}
          </Button>
        </div>
      ) : rows.length === 0 && visibleUploads.length > 0 ? null : rows.length === 0 ? (
        // Reached only with `status === 'loaded'`: every other status is
        // answered above. This is the one branch entitled to assert that the
        // record holds nothing, because it is the only one standing on a read
        // that came back — a genuine 200-with-zero-rows.
        // An upload-capable reader gets one dashed line to drop on or pick
        // from, never a large card; a reader who cannot upload, the sentence.
        // On a design or preview surface that sentence would ask for an upload
        // nobody can make there, so the count stands in.
        <div
          className="flex min-h-10 flex-wrap items-center justify-center gap-x-1 rounded-md border border-dashed px-3 py-2 text-xs text-muted-foreground"
          data-attachments-empty=""
        >
          {uploadOffered ? (
            <>
              <span>{t('detail.attachmentsDropHint', { defaultValue: 'Drop files here, or' })}</span>
              <button
                type="button"
                className="text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
                onClick={pickFiles}
                disabled={uploading}
              >
                {t('detail.attachmentsChooseFile', { defaultValue: 'choose a file' })}
              </button>
            </>
          ) : readOnly ? (
            t('detail.attachmentCount', { count: 0, defaultValue: '{{count}} attachment' })
          ) : (
            t('detail.noAttachments', { defaultValue: 'No attachments yet. Upload a file to get started.' })
          )}
        </div>
      ) : (
        <ul className="divide-y border-t">
          {rows.map((row) => {
            const name = row.file_name || row.file_id;
            const mayDownload = mayDownloadOthers || isOwnFile(row);
            const version = versionOfRow(row);
            const uploader = uploaderOf(row);
            return (
              // One 33 px row: type mark, name, size, uploader, date, ⋮. Size
              // and uploader step aside in a narrow container (a drawer).
              <li
                key={row.id}
                className={cn(
                  'flex h-[33px] items-center gap-2 px-1 text-sm transition-colors',
                  uploadQueue.justUploaded.has(row.id) && 'bg-emerald-50 dark:bg-emerald-500/10',
                )}
                data-attachment-row=""
              >
                <FileTypeIcon mimeType={row.mime_type} name={row.file_name} />
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  <button
                    type="button"
                    className={cn(
                      'min-w-0 truncate text-start hover:underline focus-visible:underline focus-visible:outline-none',
                      version < 2 && 'flex-1',
                    )}
                    title={name}
                    onClick={() => setPreviewId(row.id)}
                    data-attachment-preview=""
                  >
                    {name}
                  </button>
                  {version >= 2 && (
                    <button
                      type="button"
                      className="relative shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:before:absolute max-sm:before:-inset-y-3 max-sm:before:inset-x-0"
                      aria-label={t('detail.attachmentVersionOpen', {
                        defaultValue: 'Version {{version}} of {{name}}: show version history',
                        version,
                        name,
                      })}
                      onClick={() => setVersionStep({ kind: 'history', attachment: attachmentOfRow(row) })}
                      data-attachment-version-mark=""
                    >
                      {t('detail.attachmentVersion', { defaultValue: 'Version {{version}}', version })}
                    </button>
                  )}
                </span>
                <span className="hidden w-16 shrink-0 text-end text-xs text-muted-foreground tabular-nums @md:inline">
                  {formatSize(row.size)}
                </span>
                <span className="hidden max-w-[8rem] shrink-0 truncate text-xs text-muted-foreground @lg:inline" title={uploader || undefined}>
                  {uploader}
                </span>
                {uploadQueue.justUploaded.has(row.id) && (
                  <span
                    className="flex shrink-0 items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400"
                    data-attachment-uploaded=""
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                    {t('detail.attachmentUploadedMark', { defaultValue: 'Uploaded' })}
                  </span>
                )}
                <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground tabular-nums">{whenOf(row)}</span>
                {commentsOffered && (
                  <Button
                    variant="ghost"
                    className="h-11 w-12 shrink-0 justify-start gap-1 px-1.5 text-xs tabular-nums text-muted-foreground sm:h-7 sm:w-11"
                    aria-label={[
                      t('detail.attachmentComments', { defaultValue: 'Comments on {{name}}', name }),
                      openThreads?.[row.id] ? `(${openThreads[row.id]})` : '',
                    ].join(' ').trim()}
                    title={t('detail.comments', { defaultValue: 'Comments' })}
                    onClick={() => {
                      setCommentsOpen(true);
                      setPreviewId(row.id);
                    }}
                    data-attachment-comments=""
                  >
                    <MessageSquare className="h-3.5 w-3.5" aria-hidden />
                    {openThreads?.[row.id] ? <span aria-hidden="true">{openThreads[row.id]}</span> : null}
                  </Button>
                )}
                {/* objectui#12248: `data-fab-yield` on the row's actions. It
                    sits at the panel's right edge, and when the panel is the
                    page's last content the last row lands in the bottom-right
                    corner at full scroll — under the console assistant's
                    button, which no further scroll can move it out from. The
                    marker makes that button step aside while they overlap. */}
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-11 w-11 sm:h-7 sm:w-7 shrink-0 text-muted-foreground"
                      aria-label={t('detail.attachmentActions', { defaultValue: 'More for {{name}}', name })}
                      data-fab-yield=""
                    >
                      <MoreVertical className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    {mayDownload && (
                      <DropdownMenuItem onSelect={() => void handleDownload(row)}>
                        <Download className="me-2 h-4 w-4" />
                        {offersWatermarked
                          ? t('fields.filePreview.downloadOriginal', { defaultValue: 'Download original' })
                          : t('detail.downloadAttachment', { defaultValue: 'Download' })}
                      </DropdownMenuItem>
                    )}
                    {offersWatermarked && (
                      <DropdownMenuItem
                        disabled={marking}
                        onSelect={() => void handleWatermarkedDownload(row)}
                        data-attachment-watermarked=""
                      >
                        {mayDownload ? <Droplet className="me-2 h-4 w-4" /> : <Download className="me-2 h-4 w-4" />}
                        {t('fields.filePreview.downloadWatermarked', { defaultValue: 'Download watermarked copy' })}
                      </DropdownMenuItem>
                    )}
                    {canRename(row) && (
                      <DropdownMenuItem
                        onSelect={() => {
                          setError(null);
                          setRenaming(row);
                        }}
                      >
                        <Pencil className="me-2 h-4 w-4" />
                        {t('detail.renameAttachment', { defaultValue: 'Rename' })}
                      </DropdownMenuItem>
                    )}
                    {uploadOffered && (
                      <DropdownMenuItem disabled={uploading} onSelect={() => pickNewVersion(attachmentOfRow(row))}>
                        <ArrowUpToLine className="me-2 h-4 w-4" />
                        {t('detail.uploadAttachmentVersion', { defaultValue: 'Upload new version' })}
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem onSelect={() => setVersionStep({ kind: 'history', attachment: attachmentOfRow(row) })}>
                      <History className="me-2 h-4 w-4" />
                      {t('detail.attachmentVersionHistory', { defaultValue: 'Version history' })}
                    </DropdownMenuItem>
                    {canDeleteRow(row) && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          className="text-destructive focus:text-destructive"
                          onSelect={() => void handleDelete(row)}
                        >
                          <Trash2 className="me-2 h-4 w-4" />
                          {t('detail.deleteAttachment', { defaultValue: 'Delete attachment' })}
                        </DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            );
          })}
        </ul>
      )}
      <ActionConfirmDialog
        state={confirmState}
        onOpenChange={(open) => {
          if (!open) setConfirmState((s) => ({ ...s, open: false }));
        }}
      />
      {previewRow && (
        <FilePreviewDialog
          files={previewFiles}
          index={previewIndex}
          open
          onOpenChange={(open) => {
            if (!open) closePreview();
          }}
          onIndexChange={(index) => {
            setLook(null);
            setPreviewId(rows[index]?.id ?? null);
          }}
          fileControl={
            previewVersions && shownVersion && previewVersions.length > 1 ? (
              <React.Suspense fallback={null}>
                <PreviewVersionMenu
                  key={previewRow.id}
                  versions={previewVersions}
                  shown={shownVersion}
                  onShow={(version) =>
                    setLook(version.current ? null : { attachmentId: previewRow.id, versionNumber: version.versionNumber })
                  }
                  restore={(version, current, note) => restoreVersion(attachmentOfRow(previewRow), version, current, note)}
                  canChange={uploadOffered && !uploading && look?.restoredOver === undefined}
                  confirm={confirmDelete}
                  onRestored={() => ofPreviewed({ problem: undefined, restoredOver: currentVersion?.versionNumber })}
                  onProblem={(problem) => ofPreviewed({ problem })}
                  describeError={friendlyError}
                  t={t}
                />
              </React.Suspense>
            ) : undefined
          }
          fileNotice={
            previewVersions && oldVersion ? (
              <React.Suspense fallback={null}>
                <PreviewVersionNotice
                  key={`${previewRow.id} ${oldVersion.versionNumber}`}
                  version={oldVersion}
                  problem={look?.problem}
                  onShowLatest={() => setLook(null)}
                  t={t}
                />
              </React.Suspense>
            ) : undefined
          }
          resolveUrl={previewSignedUrl}
          resolvePreviewUrl={previewCopyUrl}
          resolveWatermarkedCopy={(file, signal) => watermarkedCopyOf(file.id!, signal)}
          onDownload={(file) =>
            void handleDownload({ file_id: file.id!, file_name: file.name, mime_type: file.mimeType ?? null, size: file.size ?? null })
          }
          panel={
            commentsOffered
              ? {
                  label: t('detail.comments', { defaultValue: 'Comments' }),
                  icon: <MessageSquare className="size-4" aria-hidden="true" />,
                  count: openThreads?.[previewRow.id],
                  open: commentsOpen,
                  onOpenChange: setCommentsOpen,
                  render: (close, overFile) => (
                    <React.Suspense
                      fallback={
                        <div className="flex h-full items-center justify-center text-muted-foreground">
                          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                        </div>
                      }
                    >
                      <AttachmentComments
                        key={link?.attachmentId === previewRow.id ? `${previewRow.id} ${linkKey}` : previewRow.id}
                        focusThreadId={link?.attachmentId === previewRow.id ? link.threadId : null}
                        focusCommentId={link?.attachmentId === previewRow.id ? link.commentId : null}
                        attachmentId={previewRow.id}
                        fileName={previewRow.file_name || previewRow.file_id}
                        parentObject={objectName}
                        parentId={recordId}
                        dataSource={dataSource}
                        currentUser={{ id: callerId!, name: user?.name ?? '', avatar: user?.image ?? undefined }}
                        confirmHandler={confirmDelete}
                        t={t}
                        overFile={overFile}
                        versions={previewVersions}
                        onClose={close}
                      />
                    </React.Suspense>
                  ),
                }
              : undefined
          }
        />
      )}
      <React.Suspense fallback={null}>
        {versionStep?.kind === 'history' && (
          <VersionHistoryDialog
            attachment={versionStep.attachment}
            loadVersions={loadVersions}
            restore={(version, current, note) => restoreVersion(versionStep.attachment, version, current, note)}
            download={(version) =>
              downloadFile({ file_id: version.fileId, file_name: version.fileName, mime_type: version.mimeType, size: version.size })
            }
            mayDownload={downloadableVersions}
            canChange={uploadOffered && !uploading}
            confirm={confirmDelete}
            describeError={friendlyError}
            onUploadNew={pickNewVersion}
            onClose={() => setVersionStep(null)}
            formatBytes={formatSize}
            t={t}
          />
        )}
        {newVersion && (
          <UploadVersionDialog
            attachment={newVersion.attachment}
            file={newVersion.file}
            onChangeFile={() => pickNewVersion(newVersion.attachment)}
            onUpload={(note) => {
              // The list shows the upload, so the history gives way to it.
              setVersionStep(null);
              setNewVersion(null);
              setError(null);
              startUploads([{ file: newVersion.file, versionOf: targetOf(newVersion.attachment, note) }]);
            }}
            onClose={() => setNewVersion(null)}
            formatBytes={formatSize}
            t={t}
          />
        )}
        {versionStep?.kind === 'sameName' && (
          <SameNameDialog
            matches={versionStep.matches}
            onUpload={(asVersion) => {
              const { files, matches } = versionStep;
              setVersionStep(null);
              startUploads(
                files.map((file) => {
                  const match = asVersion.has(file) ? matches.find((m) => m.file === file) : undefined;
                  return match ? { file, versionOf: targetOf(match.attachment) } : { file };
                }),
              );
            }}
            onClose={() => setVersionStep(null)}
            formatBytes={formatSize}
            t={t}
          />
        )}
        {changedUpload?.versionOf && (
          <VersionChangedDialog
            key={changedUpload.key}
            attachmentId={changedUpload.versionOf.attachmentId}
            loadVersions={loadVersions}
            onDiscard={() => {
              setVersionStep(null);
              uploadQueue.remove(changedUpload.key);
            }}
            onView={() => {
              setVersionStep(null);
              const row = rows.find(({ id }) => id === changedUpload.versionOf?.attachmentId);
              if (row) setPreviewId(row.id);
            }}
            onUploadNext={(current) => {
              setVersionStep(null);
              uploadQueue.resume(changedUpload.key, current.fileId);
            }}
            onClose={() => setVersionStep(null)}
            formatBytes={formatSize}
            t={t}
          />
        )}
      </React.Suspense>
      <AttachmentRenameDialog
        row={renaming}
        onOpenChange={(open) => {
          if (!open) setRenaming(null);
        }}
        onSubmit={(name) => (renaming ? handleRename(renaming, name) : Promise.resolve(false))}
        error={error}
        t={t}
      />
    </div>
  );
};

/**
 * The name prompt of a row's Rename. It writes nothing: it hands the trimmed
 * name to `onSubmit` and closes only when that resolves `true`. An empty name,
 * or the name the row already has, cannot be submitted.
 */
function AttachmentRenameDialog({
  row,
  onOpenChange,
  onSubmit,
  error,
  t,
}: {
  row: AttachmentRow | null;
  onOpenChange: (open: boolean) => void;
  onSubmit: (name: string) => Promise<boolean>;
  error: string | null;
  t: ReturnType<typeof useObjectTranslation>['t'];
}) {
  const inputId = React.useId();
  const current = row ? row.file_name || row.file_id : '';
  const [name, setName] = React.useState(current);
  const [submitting, setSubmitting] = React.useState(false);
  const submittingRef = React.useRef(false);

  // Each opening starts from the row's current name.
  React.useEffect(() => {
    if (row) setName(current);
  }, [row, current]);

  const trimmed = name.trim();
  const submittable = trimmed !== '' && trimmed !== current && !submitting;
  const submit = async () => {
    if (!submittable || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      if (await onSubmit(trimmed)) onOpenChange(false);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={!!row} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[420px]" data-testid="attachment-rename-dialog" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('detail.renameAttachmentTitle', { defaultValue: 'Rename attachment' })}</DialogTitle>
        </DialogHeader>
        <form
          className="grid gap-2 py-2"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <Label htmlFor={inputId}>{t('detail.attachmentNameLabel', { defaultValue: 'File name' })}</Label>
          <Input
            id={inputId}
            autoFocus
            value={name}
            maxLength={255}
            onChange={(e) => setName(e.target.value)}
            data-testid="attachment-rename-input"
          />
          {error && (
            <p className="text-xs text-destructive" role="alert">
              {error}
            </p>
          )}
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.cancel', { defaultValue: 'Cancel' })}
          </Button>
          <Button type="button" disabled={!submittable} onClick={() => void submit()} data-testid="attachment-rename-submit">
            {t('common.save', { defaultValue: 'Save' })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default RecordAttachmentsPanel;
