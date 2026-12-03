/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import { cn, Button, Progress } from '@object-ui/components';
import { AlertCircle, CheckCircle2, Loader2, RefreshCw, UploadCloud, X } from 'lucide-react';
import type { UploadAdapter } from '@object-ui/types';
import type { useObjectTranslation } from '@object-ui/react';

/**
 * The Attachments panel's upload states (objectstack#39274): what the user
 * sees between dropping or picking a file and the file standing in the list.
 *
 *   - while dragging files over the panel, a dashed outline and a centred
 *     「Drop to upload」 hint (`AttachmentDropHint`);
 *   - while a file uploads, its own row at the top of the list: name,
 *     uploaded / total size, a progress bar, the percentage and a cancel;
 *   - when it is attached, the list's row for it is marked 「Uploaded」 for a
 *     moment, and a toast counts the files the batch uploaded;
 *   - when it fails, its row turns red and says why, with Retry and Remove on
 *     that row, while the other files carry on.
 *
 * Each file uploads on its own: one file's failure or cancel never stops
 * another. Progress is the adapter's own report (`UploadOptions.onProgress`,
 * per byte through XHR in the ObjectStack adapter); until the adapter reports,
 * the bar is indeterminate and no percentage is shown, never a made-up one.
 */

/** Where one file's upload stands. */
export type AttachmentUploadState = 'uploading' | 'failed' | 'done';

export interface AttachmentUpload {
  /** Stable key of this upload in the panel, across retries. */
  key: string;
  file: File;
  state: AttachmentUploadState;
  /** 0–1 once the adapter has reported progress; `null` until then. */
  progress: number | null;
  /** Failed only: the sentence the row shows. */
  reason?: string;
  /** Failed only: the raw error text, offered as the reason's tooltip. */
  detail?: string;
  /** Done only: the `sys_attachment` row the upload's completion wrote. */
  attachmentId?: string;
}

/** How long a just-uploaded row keeps its 「Uploaded」 mark. */
const UPLOADED_MARK_MS = 4000;

export interface UseAttachmentUploadsOptions {
  adapter: UploadAdapter;
  /**
   * A file was uploaded and attached as `attachmentId`: the panel announces
   * it and re-reads its list.
   */
  onUploaded: (attachmentId: string) => void;
  /**
   * Nothing is uploading any more, and `count` files were uploaded since the
   * last time nothing was: the panel's toast.
   */
  onBatchSettled: (count: number) => void;
  /**
   * An upload started for an earlier record, or before the panel was closed,
   * was attached to that record as `attachmentId`: announced, never re-read
   * or counted on the record shown now.
   */
  onUploadedElsewhere: (attachmentId: string) => void;
  /** The sentence a failed row shows for `err`. */
  describeFailure: (err: unknown) => string;
  /** Uploads belong to one record: a change of scope clears the rows. */
  scope: string;
}

export interface AttachmentUploads {
  /** Every upload the panel still shows, newest first. */
  uploads: AttachmentUpload[];
  /** How many files are uploading now. */
  activeCount: number;
  /** Attachment ids uploaded in the last {@link UPLOADED_MARK_MS}. */
  justUploaded: ReadonlySet<string>;
  start: (files: File[]) => void;
  cancel: (key: string) => void;
  retry: (key: string) => void;
  remove: (key: string) => void;
}

function isAbort(err: unknown): boolean {
  return (err as { name?: unknown } | null)?.name === 'AbortError';
}

/** The per-file upload queue behind the panel's upload rows. */
export function useAttachmentUploads(options: UseAttachmentUploadsOptions): AttachmentUploads {
  const [uploads, setUploads] = React.useState<AttachmentUpload[]>([]);
  const [justUploaded, setJustUploaded] = React.useState<ReadonlySet<string>>(() => new Set());
  const controllers = React.useRef(new Map<string, AbortController>());
  const uploadedInBatch = React.useRef(0);
  const nextKey = React.useRef(0);
  const timers = React.useRef(new Set<ReturnType<typeof setTimeout>>());
  /**
   * Which record the uploads in flight belong to: bumped when the record
   * changes or the panel goes away. An upload started under an older
   * generation keeps going and attaches to the record it started on, but
   * never patches this panel's rows, re-reads its list or counts toward its
   * batch.
   */
  const generation = React.useRef(0);
  // The newest callbacks, read when an upload settles rather than when it began.
  const latest = React.useRef(options);
  React.useLayoutEffect(() => {
    latest.current = options;
  });

  // Another record: its rows start empty. The previous record's uploads still
  // in flight carry on for that record (see below).
  const [scope, setScope] = React.useState(options.scope);
  if (scope !== options.scope) {
    setScope(options.scope);
    setUploads([]);
    setJustUploaded(new Set());
  }

  // A change of record, or the panel going away (switching record tabs may
  // unmount it), never aborts an upload: the user's file still lands on the
  // record it was dropped on. It starts a fresh batch instead, and the uploads
  // already in flight leave this panel's books.
  React.useEffect(() => {
    const inFlight = controllers.current;
    return () => {
      generation.current += 1;
      inFlight.clear();
      uploadedInBatch.current = 0;
    };
  }, [options.scope]);

  React.useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending) clearTimeout(timer);
      pending.clear();
    };
  }, []);

  const patch = React.useCallback((key: string, next: Partial<AttachmentUpload>) => {
    setUploads((prev) => prev.map((u) => (u.key === key ? { ...u, ...next } : u)));
  }, []);

  const markUploaded = React.useCallback((key: string, attachmentId: string) => {
    setJustUploaded((prev) => new Set(prev).add(attachmentId));
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      setJustUploaded((prev) => {
        const next = new Set(prev);
        next.delete(attachmentId);
        return next;
      });
      setUploads((prev) => prev.filter((u) => u.key !== key));
    }, UPLOADED_MARK_MS);
    timers.current.add(timer);
  }, []);

  const run = React.useCallback(
    async (key: string, file: File) => {
      const controller = new AbortController();
      const startedIn = generation.current;
      const current = () => generation.current === startedIn;
      controllers.current.set(key, controller);
      try {
        const uploaded = await latest.current.adapter.upload(file, {
          signal: controller.signal,
          onProgress: (ratio) => {
            if (current() && Number.isFinite(ratio)) patch(key, { progress: Math.min(1, Math.max(0, ratio)) });
          },
        });
        const attachmentId = (uploaded.meta as { attachmentId?: unknown } | undefined)?.attachmentId;
        if (typeof attachmentId !== 'string' || !attachmentId) {
          throw new Error('The server completed the upload but did not attach it to this record');
        }
        if (!current()) {
          latest.current.onUploadedElsewhere(attachmentId);
          return;
        }
        patch(key, { state: 'done', progress: 1, attachmentId });
        uploadedInBatch.current += 1;
        markUploaded(key, attachmentId);
        latest.current.onUploaded(attachmentId);
      } catch (err) {
        if (!current()) return;
        if (controller.signal.aborted || isAbort(err)) {
          // A cancel takes the row away: nothing was attached, nothing failed.
          setUploads((prev) => prev.filter((u) => u.key !== key));
        } else {
          const anyErr = err as { message?: unknown } | null;
          patch(key, {
            state: 'failed',
            reason: latest.current.describeFailure(err),
            detail: String(anyErr?.message ?? err ?? ''),
          });
        }
      } finally {
        if (current()) controllers.current.delete(key);
        if (current() && controllers.current.size === 0 && uploadedInBatch.current > 0) {
          const count = uploadedInBatch.current;
          uploadedInBatch.current = 0;
          latest.current.onBatchSettled(count);
        }
      }
    },
    [patch, markUploaded],
  );

  const start = React.useCallback(
    (files: File[]) => {
      if (files.length === 0) return;
      const added = files.map<AttachmentUpload>((file) => ({
        key: `upload-${++nextKey.current}`,
        file,
        state: 'uploading',
        progress: null,
      }));
      setUploads((prev) => [...added, ...prev]);
      for (const item of added) void run(item.key, item.file);
    },
    [run],
  );

  const cancel = React.useCallback((key: string) => {
    controllers.current.get(key)?.abort();
  }, []);

  const retry = React.useCallback(
    (key: string) => {
      const item = uploads.find((u) => u.key === key);
      if (!item || item.state !== 'failed') return;
      patch(key, { state: 'uploading', progress: null, reason: undefined, detail: undefined });
      void run(key, item.file);
    },
    [uploads, patch, run],
  );

  const remove = React.useCallback((key: string) => {
    setUploads((prev) => prev.filter((u) => u.key !== key || u.state === 'uploading'));
  }, []);

  const activeCount = uploads.filter((u) => u.state === 'uploading').length;
  return { uploads, activeCount, justUploaded, start, cancel, retry, remove };
}

type Translate = ReturnType<typeof useObjectTranslation>['t'];

/**
 * The hint over the whole panel while files are dragged over it. It takes no
 * pointer events, so the drag keeps landing on the panel beneath it.
 */
export function AttachmentDropHint({ t }: { t: Translate }) {
  return (
    <div
      className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-1 rounded-md bg-background/90 text-center"
      data-testid="attachments-drop-hint"
      aria-hidden
    >
      <UploadCloud className="h-6 w-6 text-primary" />
      <span className="text-sm font-medium text-primary">
        {t('detail.attachmentsDropTitle', { defaultValue: 'Drop to upload' })}
      </span>
      <span className="text-xs text-muted-foreground">
        {t('detail.attachmentsDropSeveral', { defaultValue: 'You can drop several files' })}
      </span>
    </div>
  );
}

/** One file's row while it uploads, after it failed, or just after it was attached. */
export function AttachmentUploadRow({
  upload,
  onCancel,
  onRetry,
  onRemove,
  formatBytes,
  t,
}: {
  upload: AttachmentUpload;
  onCancel: () => void;
  onRetry: () => void;
  onRemove: () => void;
  formatBytes: (bytes: number) => string;
  t: Translate;
}) {
  const { file, state, progress } = upload;
  const name = file.name;
  const pct = progress == null ? null : Math.round(progress * 100);
  const sent = progress == null ? 0 : Math.round(progress * file.size);
  return (
    <li
      className={cn(
        'flex flex-col gap-1 px-1 py-1.5 text-sm',
        state === 'failed' && 'rounded-sm bg-destructive/5 text-destructive',
        state === 'done' && 'rounded-sm bg-emerald-50 dark:bg-emerald-500/10',
      )}
      data-attachment-upload={state}
    >
      <div className="flex min-h-7 items-center gap-2">
        {state === 'uploading' ? (
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" aria-hidden />
        ) : state === 'failed' ? (
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden />
        ) : (
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
        )}
        <span className="min-w-0 flex-1 truncate" title={name}>
          {name}
        </span>
        {state === 'uploading' && (
          <>
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums" data-upload-bytes="">
              {formatBytes(sent)} / {formatBytes(file.size)}
            </span>
            {pct != null && (
              <span className="w-9 shrink-0 text-right text-xs text-muted-foreground tabular-nums" data-upload-percent="">
                {pct}%
              </span>
            )}
            {/* Once every byte is sent the upload is completing: the server may
                already be attaching the file, so it can no longer be taken back. */}
            {progress === 1 ? (
              <span className="h-11 w-11 sm:h-7 sm:w-7 shrink-0" aria-hidden />
            ) : (
              <Button
                variant="ghost"
                size="icon"
                className="h-11 w-11 sm:h-7 sm:w-7 shrink-0 text-muted-foreground"
                aria-label={t('detail.cancelAttachmentUpload', { defaultValue: 'Cancel uploading {{name}}', name })}
                onClick={onCancel}
              >
                <X className="h-4 w-4" />
              </Button>
            )}
          </>
        )}
        {state === 'failed' && (
          <>
            <Button variant="outline" size="sm" className="h-11 sm:h-7 shrink-0 px-2 text-xs" onClick={onRetry}>
              <RefreshCw className="mr-1 h-3.5 w-3.5" />
              {t('common.retry', { defaultValue: 'Retry' })}
            </Button>
            <Button variant="ghost" size="sm" className="h-11 sm:h-7 shrink-0 px-2 text-xs" onClick={onRemove}>
              {t('detail.removeFailedUpload', { defaultValue: 'Remove' })}
            </Button>
          </>
        )}
        {state === 'done' && (
          <span className="shrink-0 text-xs font-medium text-emerald-700 dark:text-emerald-400" data-attachment-uploaded="">
            {t('detail.attachmentUploadedMark', { defaultValue: 'Uploaded' })}
          </span>
        )}
      </div>
      {state === 'uploading' && (
        // The shared `Progress` paints `value` but does not hand it to the
        // progressbar root, so the root never states it: the value is stated
        // here for assistive technology. Indeterminate (no report yet) states none.
        <Progress
          value={pct}
          className={cn('h-1.5', pct == null && 'animate-pulse')}
          aria-label={t('detail.attachmentUploadProgress', { defaultValue: 'Upload progress of {{name}}', name })}
          aria-valuenow={pct ?? undefined}
          aria-valuetext={pct == null ? undefined : `${pct}%`}
          data-upload-progress={pct == null ? 'indeterminate' : 'determinate'}
        />
      )}
      {state === 'failed' && (
        <p className="pl-6 text-xs" role="alert" title={upload.detail || undefined}>
          {upload.reason}
        </p>
      )}
    </li>
  );
}
