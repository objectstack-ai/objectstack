/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * FileTypeIcon: what kind of file a row, chip or link stands for
 * (objectstack#46000). Every place that lists files draws this, so a Word file
 * looks the same in the Attachments tab, a form and a line grid.
 *
 * Each kind has its own SHAPE; the colour only repeats it, so the kinds stay
 * apart in greyscale. The shapes are plain ones, never a vendor's logo. The
 * icon is hidden from assistive tech: the file's name stands beside it.
 */

import * as React from 'react';
import {
  File as FileGlyph,
  FileArchive,
  FileImage,
  FileMusic,
  FilePlay,
  FileSpreadsheet,
  FileText,
  FileType,
  Presentation,
} from 'lucide-react';
import { cn } from '../lib/utils';

export type FileTypeKind =
  | 'word'
  | 'spreadsheet'
  | 'presentation'
  | 'pdf'
  | 'image'
  | 'archive'
  | 'audio'
  | 'video'
  | 'text'
  | 'other';

/**
 * Types that say nothing about the file: only then does the extension decide.
 * The common MIME tables give `application/vnd.ms-works` to every `.wps` file.
 */
const UNSPECIFIC_TYPES = new Set(['', 'application/octet-stream', 'binary/octet-stream', 'application/vnd.ms-works']);

/** Whole types, or prefixes covering a family (templates, macro-enabled files). */
const TYPE_PREFIXES: ReadonlyArray<readonly [prefix: string, kind: FileTypeKind]> = [
  ['application/msword', 'word'],
  ['application/vnd.ms-word', 'word'],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml', 'word'],
  ['application/vnd.oasis.opendocument.text', 'word'],
  ['application/rtf', 'word'],
  ['text/rtf', 'word'],
  ['application/x-rtf', 'word'],
  ['application/wps-office.wps', 'word'],
  ['application/kswps', 'word'],
  ['application/vnd.ms-excel', 'spreadsheet'],
  ['application/vnd.openxmlformats-officedocument.spreadsheetml', 'spreadsheet'],
  ['application/vnd.oasis.opendocument.spreadsheet', 'spreadsheet'],
  ['application/wps-office.et', 'spreadsheet'],
  ['application/kset', 'spreadsheet'],
  ['application/csv', 'spreadsheet'],
  ['text/csv', 'spreadsheet'],
  ['text/x-csv', 'spreadsheet'],
  ['text/comma-separated-values', 'spreadsheet'],
  ['text/tab-separated-values', 'spreadsheet'],
  ['application/vnd.ms-powerpoint', 'presentation'],
  ['application/vnd.openxmlformats-officedocument.presentationml', 'presentation'],
  ['application/vnd.oasis.opendocument.presentation', 'presentation'],
  ['application/wps-office.dps', 'presentation'],
  ['application/ksdps', 'presentation'],
  ['application/pdf', 'pdf'],
  ['application/x-pdf', 'pdf'],
  ['application/zip', 'archive'],
  ['application/x-zip', 'archive'],
  ['application/gzip', 'archive'],
  ['application/x-gzip', 'archive'],
  ['application/x-tar', 'archive'],
  ['application/x-gtar', 'archive'],
  ['application/x-compressed', 'archive'],
  ['application/x-7z-compressed', 'archive'],
  ['application/vnd.rar', 'archive'],
  ['application/x-rar', 'archive'],
  ['application/x-bzip', 'archive'],
  ['application/x-xz', 'archive'],
  ['application/json', 'text'],
  ['application/xml', 'text'],
  ['image/', 'image'],
  ['audio/', 'audio'],
  ['video/', 'video'],
  // Last: the word and spreadsheet families above own some `text/` types.
  ['text/', 'text'],
];

const EXTENSIONS: Readonly<Record<Exclude<FileTypeKind, 'other'>, string>> = {
  word: 'doc docx docm dot dotx dotm odt rtf wps',
  spreadsheet: 'xls xlsx xlsm xlsb xlt xltx xltm ods et csv tsv',
  presentation: 'ppt pptx pptm pps ppsx pot potx odp dps',
  pdf: 'pdf',
  image: 'png jpg jpeg gif webp svg bmp tif tiff heic heif avif ico',
  archive: 'zip rar 7z tar gz tgz bz2 xz',
  audio: 'mp3 wav m4a aac ogg oga flac opus wma',
  video: 'mp4 m4v mov avi mkv webm wmv mpg mpeg',
  text: 'txt log md json xml yaml yml',
};

const KIND_BY_EXTENSION: ReadonlyMap<string, FileTypeKind> = new Map(
  (Object.keys(EXTENSIONS) as Array<keyof typeof EXTENSIONS>).flatMap((kind) =>
    EXTENSIONS[kind].split(' ').map((ext) => [ext, kind] as const),
  ),
);

/**
 * The kind of a file. Its MIME type decides; the name's extension decides only
 * when the type is missing or unspecific (a browser that does not know a file
 * uploads it as `application/octet-stream`). A type that is known but not
 * listed is `other`, whatever the name claims.
 */
export function fileTypeKind(mimeType?: string | null, name?: string | null): FileTypeKind {
  const type = (mimeType ?? '').split(';')[0]!.trim().toLowerCase();
  if (!UNSPECIFIC_TYPES.has(type)) {
    const listed = TYPE_PREFIXES.find(([prefix]) => type.startsWith(prefix))?.[1];
    // `application/ld+json`, `application/atom+xml`: text by their suffix.
    return listed ?? (/^application\/.+\+(json|xml)$/.test(type) ? 'text' : 'other');
  }
  const ext = /\.([^.]+)$/.exec((name ?? '').trim())?.[1]?.toLowerCase();
  return (ext && KIND_BY_EXTENSION.get(ext)) || 'other';
}

/** A page whose lower half is solid: the one kind Lucide has no glyph for. */
function FilePdf(props: React.ComponentProps<typeof FileGlyph>) {
  return (
    <FileGlyph {...props}>
      <path d="M4 14h16v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" fill="currentColor" />
    </FileGlyph>
  );
}

/** Shape and colour per kind; each token has its own light and dark value. */
const FACE: Readonly<Record<FileTypeKind, readonly [icon: React.ElementType, tone: string]>> = {
  word: [FileText, 'text-info-subtle-foreground'],
  spreadsheet: [FileSpreadsheet, 'text-success-subtle-foreground'],
  presentation: [Presentation, 'text-warning-subtle-foreground'],
  pdf: [FilePdf, 'text-destructive'],
  image: [FileImage, 'text-muted-foreground'],
  archive: [FileArchive, 'text-muted-foreground'],
  audio: [FileMusic, 'text-muted-foreground'],
  video: [FilePlay, 'text-muted-foreground'],
  text: [FileType, 'text-muted-foreground'],
  other: [FileGlyph, 'text-muted-foreground'],
};

export interface FileTypeIconProps {
  /** The stored or picked file's MIME type. */
  mimeType?: string | null;
  /** The file's name; its extension decides when the type says nothing. */
  name?: string | null;
  /** Size and placement; 16px by default. The colour belongs to the kind. */
  className?: string;
}

export function FileTypeIcon({ mimeType, name, className }: FileTypeIconProps) {
  const kind = fileTypeKind(mimeType, name);
  const [Icon, tone] = FACE[kind];
  return <Icon className={cn('size-4 shrink-0', tone, className)} data-file-kind={kind} aria-hidden="true" />;
}
