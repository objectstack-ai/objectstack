// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The attachments panel's version dialogs (objectstack#46526): the note on a new
 * version, the version history, the question after somebody else changed the
 * attachment first, and the question about files named like listed attachments.
 *
 * Loaded when the first of them opens: the panel is in the console's first load
 * and these are not. They read and write only through the functions the panel
 * hands them.
 */

import * as React from 'react';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FileTypeIcon,
  Label,
  MobileDialogContent,
  RadioGroup,
  RadioGroupItem,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  cn,
  useIsMobile,
} from '@object-ui/components';
import { ArrowUpToLine, ChevronLeft, Download, Loader2, RefreshCw, Undo2 } from 'lucide-react';
import { formatDateTime, type ConfirmationHandler } from '@object-ui/core';
import { useDisplayLocale, type TranslateFn } from '@object-ui/i18n';

/** The server's limit on a version's note. */
const NOTE_MAX_LENGTH = 1024;

/** One version, as `GET /api/v1/attachments/:id/versions` answers it. */
export interface AttachmentVersion {
  versionNumber: number;
  /** Exactly one version is; not always the first of the list. */
  current: boolean;
  fileId: string;
  fileName: string | null;
  mimeType: string | null;
  size: number | null;
  uploadedBy: string | null;
  /** Left out when the reader may not read that user. */
  uploadedByName?: string;
  uploadedAt: string | null;
  note: string | null;
}

/** The attachment a dialog is about, at the version its user saw. */
export interface VersionedAttachment {
  id: string;
  name: string;
  fileId: string;
  versionNumber: number;
}

type FormatBytes = (bytes?: number | null) => string;

/** On a phone a dialog comes up from the bottom edge, as wide as the screen. */
const PHONE_SHEET =
  'max-h-[90dvh] overflow-y-auto max-sm:bottom-0 max-sm:top-auto max-sm:max-w-full max-sm:translate-y-0 max-sm:rounded-t-xl';

const PHONE_BUTTON = 'max-sm:h-12 max-sm:w-full';

function FileCard({ file, formatBytes, children }: { file: File; formatBytes: FormatBytes; children?: React.ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <FileTypeIcon mimeType={file.type} name={file.name} className="size-5" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium" title={file.name}>
          {file.name}
        </p>
        <p className="text-xs text-muted-foreground">{formatBytes(file.size)}</p>
      </div>
      {children}
    </div>
  );
}

/** The chosen file and an optional note, before the next version is uploaded. */
export function UploadVersionDialog({
  attachment,
  file,
  onChangeFile,
  onUpload,
  onClose,
  formatBytes,
  t,
}: {
  attachment: VersionedAttachment;
  file: File;
  onChangeFile: () => void;
  onUpload: (note: string | undefined) => void;
  onClose: () => void;
  formatBytes: FormatBytes;
  t: TranslateFn;
}) {
  const noteId = React.useId();
  const [note, setNote] = React.useState('');
  const version = attachment.versionNumber;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className={cn('sm:max-w-[480px]', PHONE_SHEET)} data-testid="attachment-version-upload">
        <DialogHeader className="min-w-0 pe-8 text-start">
          <DialogTitle>{t('detail.uploadAttachmentVersion', { defaultValue: 'Upload new version' })}</DialogTitle>
          <DialogDescription className="break-words">
            {t('detail.attachmentVersionOf', { defaultValue: '{{name}}, now version {{version}}', name: attachment.name, version })}
          </DialogDescription>
        </DialogHeader>
        <div className="min-w-0 rounded-lg border p-3">
          <FileCard file={file} formatBytes={formatBytes}>
            <Button type="button" variant="link" className="h-11 shrink-0 px-1 sm:h-8" onClick={onChangeFile}>
              {t('detail.attachmentVersionChangeFile', { defaultValue: 'Choose another file' })}
            </Button>
          </FileCard>
        </div>
        <div className="grid gap-2">
          <Label htmlFor={noteId}>
            {t('detail.attachmentVersionNote', { defaultValue: 'What changed' })}{' '}
            <span className="font-normal text-muted-foreground">
              {t('detail.attachmentVersionNoteOptional', { defaultValue: '(optional)' })}
            </span>
          </Label>
          <Textarea id={noteId} value={note} maxLength={NOTE_MAX_LENGTH} rows={3} onChange={(e) => setNote(e.target.value)} />
        </div>
        <p className="text-sm text-muted-foreground">
          {t('detail.attachmentVersionUploadHint', {
            defaultValue: 'This becomes version {{next}}. Version {{version}} is kept, and you can restore it at any time.',
            next: version + 1,
            version,
          })}
        </p>
        <DialogFooter>
          <Button type="button" variant="outline" className="max-sm:hidden" onClick={onClose}>
            {t('common.cancel', { defaultValue: 'Cancel' })}
          </Button>
          <Button type="button" className={PHONE_BUTTON} onClick={() => onUpload(note.trim() || undefined)}>
            {t('detail.uploadAttachment', { defaultValue: 'Upload' })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Who made a version, when, and how large its file is. */
function useVersionFacts(formatBytes: FormatBytes) {
  const locale = useDisplayLocale();
  return (version: AttachmentVersion) => ({
    who: version.uploadedByName ?? '',
    when: version.uploadedAt ? formatDateTime(version.uploadedAt, { locale }) : '',
    size: formatBytes(version.size),
  });
}

/**
 * The versions of one attachment: a dialog on a computer, a page on a phone.
 * Restoring asks first, then reads the list again.
 */
export function VersionHistoryDialog({
  attachment,
  loadVersions,
  restore,
  download,
  mayDownload,
  canChange,
  confirm,
  describeError,
  onUploadNew,
  onClose,
  formatBytes,
  t,
}: {
  attachment: VersionedAttachment;
  loadVersions: (attachmentId: string) => Promise<AttachmentVersion[]>;
  /** Make `version` the current one again, over `current`, the one the user saw. */
  restore: (version: AttachmentVersion, current: AttachmentVersion | undefined, note: string) => Promise<void>;
  download: (version: AttachmentVersion) => Promise<void>;
  /** Which of these versions the reader may download. */
  mayDownload: (versions: AttachmentVersion[]) => Promise<(version: AttachmentVersion) => boolean>;
  /** Whether a new version or a restore is offered. */
  canChange: boolean;
  confirm: ConfirmationHandler;
  describeError: (err: unknown) => string;
  onUploadNew: (attachment: VersionedAttachment) => void;
  onClose: () => void;
  formatBytes: FormatBytes;
  t: TranslateFn;
}) {
  const isMobile = useIsMobile();
  const factsOf = useVersionFacts(formatBytes);
  const [shown, setShown] = React.useState<{
    versions: AttachmentVersion[];
    downloadable: (version: AttachmentVersion) => boolean;
  } | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [restoring, setRestoring] = React.useState(false);

  // Read through a ref: the panel's functions change with every render of it,
  // and only the attachment decides when the list is read.
  const doors = React.useRef({ loadVersions, mayDownload });
  React.useLayoutEffect(() => {
    doors.current = { loadVersions, mayDownload };
  });
  const run = React.useRef(0);
  const read = React.useCallback(async () => {
    const mine = ++run.current;
    setFailed(false);
    try {
      const versions = await doors.current.loadVersions(attachment.id);
      const downloadable = await doors.current.mayDownload(versions);
      if (run.current === mine) setShown({ versions, downloadable });
    } catch {
      if (run.current === mine) setFailed(true);
    }
  }, [attachment.id]);
  React.useEffect(() => {
    void read();
    return () => {
      run.current += 1;
    };
  }, [read]);

  const versions = shown?.versions ?? [];
  const current = versions.find((version) => version.current);
  // The one the server gives next: above every number the list shows.
  const next = Math.max(attachment.versionNumber, ...versions.map((version) => version.versionNumber)) + 1;

  const askRestore = async (version: AttachmentVersion) => {
    const number = version.versionNumber;
    const confirmed = await confirm(
      t('detail.restoreAttachmentVersionConfirm', {
        defaultValue:
          'The content of version {{version}} becomes the new version {{next}}, which is what people see when they open the attachment. Version {{current}} stays in the history.',
        version: number,
        next,
        current: current?.versionNumber ?? attachment.versionNumber,
      }),
      {
        title: t('detail.restoreAttachmentVersionTitle', { defaultValue: 'Restore version {{version}}?', version: number }),
        confirmText: t('detail.restoreAttachmentVersion', { defaultValue: 'Restore' }),
      },
    );
    if (!confirmed) return;
    setNotice(null);
    setRestoring(true);
    try {
      await restore(
        version,
        current,
        t('detail.attachmentVersionRestoredNote', { defaultValue: 'Restored from version {{version}}', version: number }),
      );
    } catch (err) {
      setNotice(
        (err as { code?: unknown } | null)?.code === 'ATTACHMENT_VERSION_CHANGED'
          ? t('detail.attachmentVersionsMoved', {
              defaultValue: 'Someone updated this attachment first, so nothing was restored. The list now shows the latest versions.',
            })
          : describeError(err),
      );
    }
    await read();
    setRestoring(false);
  };
  const runDownload = async (version: AttachmentVersion) => {
    setNotice(null);
    try {
      await download(version);
    } catch (err) {
      setNotice(describeError(err));
    }
  };

  // A newer version than the one this was opened on can carry another file
  // name. For the one it was opened on the row knows better: a rename changes
  // the row and not the version.
  const name =
    current && current.versionNumber !== attachment.versionNumber ? (current.fileName ?? attachment.name) : attachment.name;
  const title = t('detail.attachmentVersionHistory', { defaultValue: 'Version history' });
  const numberOf = (version: AttachmentVersion) => (
    <span className="inline-flex items-center gap-2 whitespace-nowrap font-medium">
      {t('detail.attachmentVersion', { defaultValue: 'Version {{version}}', version: version.versionNumber })}
      {version.current && <Badge>{t('detail.attachmentVersionCurrent', { defaultValue: 'Current' })}</Badge>}
    </span>
  );
  const noteOf = (version: AttachmentVersion) =>
    version.note ? (
      <span className="whitespace-pre-wrap break-words">{version.note}</span>
    ) : (
      <span className="text-muted-foreground">{t('detail.attachmentVersionNoNote', { defaultValue: 'No note' })}</span>
    );
  const downloadLabel = (version: AttachmentVersion) =>
    t('detail.downloadAttachmentVersion', { defaultValue: 'Download version {{version}}', version: version.versionNumber });
  const restoreLabel = (version: AttachmentVersion) =>
    t('detail.restoreAttachmentVersionLabel', { defaultValue: 'Restore version {{version}}', version: version.versionNumber });
  const canRestore = (version: AttachmentVersion) => canChange && !version.current;
  const uploadNew = () =>
    onUploadNew(
      current
        ? { ...attachment, name, fileId: current.fileId, versionNumber: current.versionNumber }
        : attachment,
    );

  const cards = () => (
    <ul className="grid gap-3">
      {versions.map((version) => {
        const { who, when, size } = factsOf(version);
        return (
          <li key={version.versionNumber} className="grid gap-1 rounded-lg border p-3.5" data-attachment-version={version.versionNumber}>
            {numberOf(version)}
            <p className="text-sm">{noteOf(version)}</p>
            <p className="text-xs text-muted-foreground">
              {/* Each part keeps its own direction, so a date does not run into a name written the other way. */}
              {[who, when, size].filter(Boolean).map((part, index) => (
                <React.Fragment key={index}>
                  {index > 0 && ' · '}
                  <bdi>{part}</bdi>
                </React.Fragment>
              ))}
            </p>
            {(shown?.downloadable(version) || canRestore(version)) && (
              <div className="mt-2 flex gap-2">
                {shown?.downloadable(version) && (
                  <Button type="button" variant="outline" className="h-11 flex-1" aria-label={downloadLabel(version)} onClick={() => void runDownload(version)}>
                    <Download className="me-2 size-4" aria-hidden="true" />
                    {t('detail.downloadAttachment', { defaultValue: 'Download' })}
                  </Button>
                )}
                {canRestore(version) && (
                  <Button type="button" variant="outline" className="h-11 flex-1" aria-label={restoreLabel(version)} disabled={restoring} onClick={() => void askRestore(version)}>
                    <Undo2 className="me-2 size-4" aria-hidden="true" />
                    {t('detail.restoreAttachmentVersion', { defaultValue: 'Restore' })}
                  </Button>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
  const table = () => (
    <Table className="[&_td]:px-2 [&_th]:px-2">
      <TableHeader>
        <TableRow>
          <TableHead>{t('detail.attachmentVersionColumn', { defaultValue: 'Version' })}</TableHead>
          <TableHead className="w-full">{t('detail.attachmentVersionNote', { defaultValue: 'What changed' })}</TableHead>
          <TableHead className="whitespace-nowrap">{t('detail.attachmentVersionUploader', { defaultValue: 'Uploaded by' })}</TableHead>
          <TableHead>{t('detail.attachmentVersionTime', { defaultValue: 'Time' })}</TableHead>
          <TableHead>{t('detail.attachmentVersionSize', { defaultValue: 'Size' })}</TableHead>
          <TableHead className="sticky end-0 bg-background" />
        </TableRow>
      </TableHeader>
      <TableBody>
        {versions.map((version) => {
          const { who, when, size } = factsOf(version);
          return (
            <TableRow key={version.versionNumber} className="hover:bg-transparent" data-attachment-version={version.versionNumber}>
              <TableCell>{numberOf(version)}</TableCell>
              <TableCell className="min-w-40 max-w-0">{noteOf(version)}</TableCell>
              <TableCell className="max-w-32 truncate" title={who || undefined}>{who}</TableCell>
              <TableCell className="whitespace-nowrap tabular-nums">{when}</TableCell>
              <TableCell className="whitespace-nowrap tabular-nums">{size}</TableCell>
              {/* A window too narrow for every column scrolls the table under the buttons. */}
              <TableCell className="sticky end-0 bg-background">
                <span className="flex items-center justify-end gap-1">
                  {canRestore(version) && (
                    <Button type="button" variant="outline" size="sm" aria-label={restoreLabel(version)} disabled={restoring} onClick={() => void askRestore(version)}>
                      {t('detail.restoreAttachmentVersion', { defaultValue: 'Restore' })}
                    </Button>
                  )}
                  {shown?.downloadable(version) && (
                    <Button type="button" variant="ghost" size="icon" className="size-8" aria-label={downloadLabel(version)} title={downloadLabel(version)} onClick={() => void runDownload(version)}>
                      <Download className="size-4" aria-hidden="true" />
                    </Button>
                  )}
                </span>
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <MobileDialogContent
        className="flex flex-col gap-0 p-0 sm:max-w-[920px] sm:p-0"
        showCloseButton={!isMobile}
        data-testid="attachment-version-history"
      >
        <header className={cn('flex shrink-0 items-center gap-1', isMobile ? 'min-h-14 border-b pe-4 ps-1' : 'pb-2 pe-12 ps-6 pt-6')}>
          {isMobile && (
            <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0" aria-label={t('common.back', { defaultValue: 'Back' })} onClick={onClose}>
              <ChevronLeft className="size-5 rtl:rotate-180" aria-hidden="true" />
            </Button>
          )}
          <div className="min-w-0">
            <DialogTitle className={cn(isMobile && 'text-base')}>{title}</DialogTitle>
            <DialogDescription className="mt-1 truncate" title={name}>{name}</DialogDescription>
          </div>
        </header>
        <div className={cn('min-h-0 flex-1 overflow-y-auto', isMobile ? 'p-3.5' : 'px-6')}>
          {notice && (
            <p className="pb-2 text-sm text-destructive" role="alert">{notice}</p>
          )}
          {failed ? (
            <div className="flex flex-col items-start gap-2 py-4 text-sm text-muted-foreground" role="alert">
              {t('detail.attachmentVersionsLoadFailed', { defaultValue: 'The version history could not be loaded.' })}
              <Button type="button" variant="outline" size="sm" className="max-sm:h-11" onClick={() => void read()}>
                <RefreshCw className="me-1 size-4" aria-hidden="true" />
                {t('common.retry', { defaultValue: 'Retry' })}
              </Button>
            </div>
          ) : !shown ? (
            <div className="flex justify-center py-8 text-muted-foreground" data-testid="attachment-versions-loading">
              <Loader2 className="size-5 animate-spin" aria-hidden="true" />
            </div>
          ) : isMobile ? (
            cards()
          ) : (
            table()
          )}
          {isMobile && shown && !failed && <VersionLimit t={t} className="pt-3" />}
        </div>
        {(!isMobile || canChange) && (
          <footer className={cn('flex shrink-0 items-center justify-between gap-4', isMobile ? 'border-t p-3.5' : 'px-6 pb-6 pt-4')}>
            {!isMobile && <VersionLimit t={t} />}
            {canChange && (
              <Button type="button" variant={isMobile ? 'default' : 'outline'} className={cn('shrink-0', isMobile && 'h-12 w-full')} disabled={!shown || failed || restoring} onClick={uploadNew}>
                <ArrowUpToLine className="me-2 size-4" aria-hidden="true" />
                {t('detail.uploadAttachmentVersion', { defaultValue: 'Upload new version' })}
              </Button>
            )}
          </footer>
        )}
      </MobileDialogContent>
    </Dialog>
  );
}

function VersionLimit({ t, className }: { t: TranslateFn; className?: string }) {
  return (
    <p className={cn('text-xs text-muted-foreground', className)}>
      {t('detail.attachmentVersionLimit', { defaultValue: 'Up to 100 versions are kept. After that, the oldest are removed first.' })}
    </p>
  );
}

/**
 * Somebody else changed the attachment while this file was uploading. The file
 * is with the server and in use nowhere: leave it, look at the new version
 * first, or make it the version after that one.
 */
export function VersionChangedDialog({
  attachmentId,
  loadVersions,
  onDiscard,
  onView,
  onUploadNext,
  onClose,
  formatBytes,
  t,
}: {
  attachmentId: string;
  loadVersions: (attachmentId: string) => Promise<AttachmentVersion[]>;
  /** Give the upload up. */
  onDiscard: () => void;
  onView: () => void;
  onUploadNext: (current: AttachmentVersion) => void;
  /** Close and leave the upload waiting in its row. */
  onClose: () => void;
  formatBytes: FormatBytes;
  t: TranslateFn;
}) {
  const factsOf = useVersionFacts(formatBytes);
  const [current, setCurrent] = React.useState<AttachmentVersion | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);
  const load = React.useRef(loadVersions);
  React.useLayoutEffect(() => {
    load.current = loadVersions;
  });
  React.useEffect(() => {
    let live = true;
    setFailed(false);
    load.current(attachmentId).then(
      (versions) => {
        const found = versions.find((version) => version.current);
        if (live) found ? setCurrent(found) : setFailed(true);
      },
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [attachmentId, attempt]);

  const facts = current && factsOf(current);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className={cn('sm:max-w-[480px]', PHONE_SHEET)} data-testid="attachment-version-changed">
        <DialogHeader className="pe-8 text-start">
          <DialogTitle className="leading-tight">
            {t('detail.attachmentVersionChanged', { defaultValue: 'Someone just updated this attachment' })}
          </DialogTitle>
          <DialogDescription className="pt-2 leading-relaxed">
            {failed
              ? t('detail.attachmentVersionsLoadFailed', { defaultValue: 'The version history could not be loaded.' })
              : !current || !facts
                ? t('common.loading', { defaultValue: 'Loading…' })
                : facts.who
                  ? t('detail.attachmentVersionChangedBy', {
                      defaultValue: 'While you were uploading, {{name}} added version {{version}} ({{time}}). Your file is uploaded but not in use yet.',
                      name: facts.who,
                      version: current.versionNumber,
                      time: facts.when,
                    })
                  : t('detail.attachmentVersionChangedAt', {
                      defaultValue: 'While you were uploading, version {{version}} was added ({{time}}). Your file is uploaded but not in use yet.',
                      version: current.versionNumber,
                      time: facts.when,
                    })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:space-x-0">
          <Button type="button" variant="outline" className={PHONE_BUTTON} onClick={onDiscard}>
            {t('common.cancel', { defaultValue: 'Cancel' })}
          </Button>
          {failed && (
            <Button type="button" className={PHONE_BUTTON} onClick={() => setAttempt((n) => n + 1)}>
              {t('common.retry', { defaultValue: 'Retry' })}
            </Button>
          )}
          {current && !failed && (
            <>
              <Button type="button" variant="outline" className={PHONE_BUTTON} onClick={onView}>
                {t('detail.viewAttachmentVersion', { defaultValue: 'View version {{version}}', version: current.versionNumber })}
              </Button>
              <Button type="button" className={PHONE_BUTTON} onClick={() => onUploadNext(current)}>
                {t('detail.uploadAsAttachmentVersion', { defaultValue: 'Upload as version {{version}}', version: current.versionNumber + 1 })}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Picked files that are named like listed attachments: one choice for each. */
export function SameNameDialog({
  matches,
  onUpload,
  onClose,
  formatBytes,
  t,
}: {
  matches: ReadonlyArray<{ file: File; attachment: VersionedAttachment }>;
  /** The matches to upload as a new version; the others become attachments of their own. */
  onUpload: (asVersion: ReadonlySet<File>) => void;
  onClose: () => void;
  formatBytes: FormatBytes;
  t: TranslateFn;
}) {
  const ids = React.useId();
  const [asVersion, setAsVersion] = React.useState<ReadonlySet<File>>(() => new Set());
  const choose = (file: File, version: boolean) =>
    setAsVersion((prev) => {
      const next = new Set(prev);
      if (version) next.add(file);
      else next.delete(file);
      return next;
    });
  const option = (index: number, value: 'keep' | 'version', chosen: boolean, label: string, hint: string) => (
    <label
      htmlFor={`${ids}-${index}-${value}`}
      className={cn('flex cursor-pointer items-start gap-2 rounded-lg border p-3', chosen && 'border-foreground')}
    >
      <RadioGroupItem id={`${ids}-${index}-${value}`} value={value} className="mt-0.5 shrink-0" />
      <span className="min-w-0">
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className={cn('sm:max-w-[560px]', PHONE_SHEET)} aria-describedby={undefined} data-testid="attachment-same-name">
        <DialogHeader className="pe-8 text-start">
          <DialogTitle className="leading-tight">
            {t('detail.attachmentSameName', {
              count: matches.length,
              defaultValue: '{{count}} files have the same name as an attachment',
            })}
          </DialogTitle>
        </DialogHeader>
        <ul className="grid min-w-0 gap-3">
          {matches.map(({ file, attachment }, index) => {
            const version = asVersion.has(file);
            return (
              <li key={attachment.id} className="grid min-w-0 gap-3 rounded-lg border p-3.5">
                <FileCard file={file} formatBytes={formatBytes} />
                <RadioGroup
                  value={version ? 'version' : 'keep'}
                  onValueChange={(value) => choose(file, value === 'version')}
                  aria-label={file.name}
                  className="sm:grid-cols-2"
                >
                  {option(
                    index,
                    'keep',
                    !version,
                    t('detail.attachmentSameNameKeep', { defaultValue: 'Keep both' }),
                    t('detail.attachmentSameNameKeepHint', { defaultValue: 'Saved as a separate attachment' }),
                  )}
                  {option(
                    index,
                    'version',
                    version,
                    t('detail.attachmentSameNameVersion', { defaultValue: 'Upload as a new version' }),
                    t('detail.attachmentSameNameVersionHint', {
                      defaultValue: 'Becomes version {{version}}; the old version is kept',
                      version: attachment.versionNumber + 1,
                    }),
                  )}
                </RadioGroup>
              </li>
            );
          })}
        </ul>
        <DialogFooter className="gap-2 sm:space-x-0">
          <Button type="button" variant="outline" className={PHONE_BUTTON} onClick={onClose}>
            {t('common.cancel', { defaultValue: 'Cancel' })}
          </Button>
          <Button type="button" className={PHONE_BUTTON} onClick={() => onUpload(asVersion)}>
            {t('detail.uploadAttachment', { defaultValue: 'Upload' })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
