// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The watermarked copy's door (objectstack#46319), apart from its route: which
 * files have one, how a refusal is answered, and what the copy is called. The
 * marking itself is the `file-download-control` service's
 * (`IWatermarkedCopyProvider`); the open edition registers none.
 */

import type {
  WatermarkedCopyAnswer,
  WatermarkedCopyContentType,
  WatermarkedCopyRefusalReason,
  WatermarkedCopyRequest,
} from '@objectstack/spec/contracts';
import type { ErrorCode } from '@objectstack/spec/api';
import type { IHttpRequest } from '@objectstack/spec/contracts';
import type { FileRecord } from './metadata-store.js';
import { previewableTypeOf } from './preview-converter.js';
import type { PreviewRefusalCode } from './preview-copy.js';
import type { PreviewTruncation } from './preview-door.js';
import { watermarkedCopyWords, type WatermarkedCopyRefusalWord } from './watermarked-copy-words.js';

/** Marks a copy of one file for the person already resolved. */
export type MakeWatermarkedCopy = (source: Pick<WatermarkedCopyRequest, 'sizeBytes' | 'read'>) => Promise<WatermarkedCopyAnswer>;

/**
 * Who makes the watermarked copy of `file` for this request's caller, whom the
 * download gate has resolved; `undefined` when none is offered. Bound by
 * `composeStorageRoutes` with the other seams.
 */
export type WatermarkedCopySource = (req: IHttpRequest, file: FileRecord) => Promise<MakeWatermarkedCopy | undefined>;

/** The types marked as they are, by the type recorded at upload. */
const MARKED_TYPES: ReadonlySet<string> = new Set(['application/pdf', 'image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
/** Their extensions, for a file recorded without a type of its own. */
const MARKED_EXTENSIONS = /\.(pdf|jpe?g|png|webp)$/i;

/**
 * What of a file is marked: the file `itself`, the PDF copy its online
 * `preview` shows, or `none`. The recorded type is the uploader's word, so the
 * provider judges the bytes again.
 */
export function markedFormOf(file: FileRecord): 'itself' | 'preview' | 'none' {
  const type = String(file.mime_type ?? '').split(';')[0]!.trim().toLowerCase();
  if (MARKED_TYPES.has(type)) return 'itself';
  if ((type === '' || type === 'application/octet-stream') && MARKED_EXTENSIONS.test(String(file.name ?? ''))) return 'itself';
  return previewableTypeOf(file) ? 'preview' : 'none';
}

/** The door's refusal codes, each registered under `@objectstack/service-storage` (ADR-0112). */
export type WatermarkedCopyCode =
  | 'WATERMARKED_COPY_NOT_OFFERED'
  | 'WATERMARKED_COPY_TYPE_UNSUPPORTED'
  | 'WATERMARKED_COPY_TOO_LARGE'
  | 'WATERMARKED_COPY_PASSWORD_PROTECTED'
  | 'WATERMARKED_COPY_FAILED'
  | 'WATERMARKED_COPY_BUSY'
  | 'WATERMARKED_COPY_LIMIT_REACHED';

export interface WatermarkedCopyRefusal {
  status: number;
  code: ErrorCode;
  message: string;
  /** The sentence for the person, in their language. */
  userMessage: (locale: string | undefined) => string;
  retryAfterSeconds?: number;
}

interface RefusalRow {
  status: number;
  code: ErrorCode;
  message: string;
  word: WatermarkedCopyRefusalWord;
}

const REFUSALS: Record<WatermarkedCopyCode, RefusalRow> = {
  WATERMARKED_COPY_NOT_OFFERED: {
    status: 404,
    code: 'WATERMARKED_COPY_NOT_OFFERED',
    message: 'This organization offers no watermarked copies.',
    word: 'notOffered',
  },
  WATERMARKED_COPY_TYPE_UNSUPPORTED: {
    status: 415,
    code: 'WATERMARKED_COPY_TYPE_UNSUPPORTED',
    message: 'This type of file has no watermarked copy: it is neither a PDF, a JPEG, PNG or WebP picture, nor a file the online preview converts.',
    word: 'typeUnsupported',
  },
  WATERMARKED_COPY_TOO_LARGE: {
    status: 413,
    code: 'WATERMARKED_COPY_TOO_LARGE',
    message: 'This file is over the size limit of a watermarked copy.',
    word: 'tooLarge',
  },
  WATERMARKED_COPY_PASSWORD_PROTECTED: {
    status: 422,
    code: 'WATERMARKED_COPY_PASSWORD_PROTECTED',
    message: 'This file needs a password to open, so it cannot be marked.',
    word: 'passwordProtected',
  },
  WATERMARKED_COPY_FAILED: {
    status: 422,
    code: 'WATERMARKED_COPY_FAILED',
    message: 'This file could not be marked.',
    word: 'failed',
  },
  WATERMARKED_COPY_BUSY: {
    status: 503,
    code: 'WATERMARKED_COPY_BUSY',
    message: 'No watermarked copy can be made at this moment. Ask again after the Retry-After seconds.',
    word: 'busy',
  },
  WATERMARKED_COPY_LIMIT_REACHED: {
    status: 403,
    code: 'WATERMARKED_COPY_LIMIT_REACHED',
    message: 'This environment has used up its watermarked copies for the month. The file can still be viewed online.',
    word: 'limitReached',
  },
};

const TOO_MANY_REQUESTS: RefusalRow = {
  status: 429,
  code: 'RATE_LIMIT_EXCEEDED',
  message: 'Too many watermarked copies were asked for in a short time. Ask again after the Retry-After seconds.',
  word: 'tooManyRequests',
};

const CODE_BY_REASON: Record<Exclude<WatermarkedCopyRefusalReason, 'too_many_requests'>, WatermarkedCopyCode> = {
  type_unsupported: 'WATERMARKED_COPY_TYPE_UNSUPPORTED',
  too_large: 'WATERMARKED_COPY_TOO_LARGE',
  password_protected: 'WATERMARKED_COPY_PASSWORD_PROTECTED',
  failed: 'WATERMARKED_COPY_FAILED',
  busy: 'WATERMARKED_COPY_BUSY',
  limit_reached: 'WATERMARKED_COPY_LIMIT_REACHED',
};

/** How long a caller waits when nobody said: a busy converter, or a provider that named no time. */
const DEFAULT_RETRY_AFTER_SECONDS = 5;

/** The refusal of a door code, or of a provider's reason. */
export function watermarkedCopyRefusal(
  why: WatermarkedCopyCode | WatermarkedCopyRefusalReason,
  told: { limitBytes?: number; retryAfterSeconds?: number } = {},
): WatermarkedCopyRefusal {
  const row =
    why === 'too_many_requests'
      ? TOO_MANY_REQUESTS
      : REFUSALS[why in REFUSALS ? (why as WatermarkedCopyCode) : CODE_BY_REASON[why as keyof typeof CODE_BY_REASON]];
  const waits = row.word === 'busy' || row.word === 'tooManyRequests';
  return {
    status: row.status,
    code: row.code,
    message: row.message,
    userMessage: (locale) => watermarkedCopyWords(locale).refusal(row.word, told.limitBytes),
    ...(waits ? { retryAfterSeconds: Math.max(1, Math.ceil(told.retryAfterSeconds ?? DEFAULT_RETRY_AFTER_SECONDS)) } : {}),
  };
}

/**
 * The refusal when an Office file has no PDF copy to mark. The preview's own
 * sentences send a person to the download, which this person may not have.
 */
export function refusalOfPreview(code: PreviewRefusalCode): WatermarkedCopyRefusal {
  switch (code) {
    case 'PREVIEW_NOT_CONFIGURED':
    case 'PREVIEW_TYPE_UNSUPPORTED':
      return watermarkedCopyRefusal('WATERMARKED_COPY_TYPE_UNSUPPORTED');
    case 'PREVIEW_SOURCE_TOO_LARGE':
      return watermarkedCopyRefusal('WATERMARKED_COPY_TOO_LARGE');
    case 'PREVIEW_PASSWORD_PROTECTED':
      return watermarkedCopyRefusal('WATERMARKED_COPY_PASSWORD_PROTECTED');
    case 'PREVIEW_LIMIT_REACHED':
      return {
        status: 403,
        code: 'PREVIEW_LIMIT_REACHED',
        message:
          'The watermarked copy of an Office file is made from its PDF preview. This file has none yet, and this deployment has used up its preview allowance for the month.',
        userMessage: (locale) => watermarkedCopyWords(locale).refusal('previewLimitReached'),
      };
    case 'PREVIEW_CONVERTER_BUSY':
    case 'PREVIEW_CONVERTER_UNREACHABLE':
    case 'PREVIEW_GENERATING':
      return watermarkedCopyRefusal('WATERMARKED_COPY_BUSY');
    case 'PREVIEW_CONVERSION_FAILED':
    case 'PREVIEW_CONVERTER_TIMEOUT':
      return watermarkedCopyRefusal('WATERMARKED_COPY_FAILED');
  }
}

/**
 * Says what a copy made from an Office file's preview leaves out:
 * `pages=50`, `sheet-rows=1000`, or both, separated by `; `. Absent on a whole
 * copy. A page count at the converter's cap counts as cut, since the PDF copy
 * does not say whether the file went on.
 */
export const INCOMPLETE_COPY_HEADER = 'x-objectstack-incomplete-copy';

export function incompleteCopyHeader(copy: {
  truncation: PreviewTruncation | undefined;
  maxPages: number | undefined;
  pageCount: number | undefined;
}): string | undefined {
  const { truncation, maxPages, pageCount } = copy;
  const parts: string[] = [];
  if (maxPages !== undefined && pageCount !== undefined && pageCount >= maxPages) parts.push(`pages=${maxPages}`);
  if (truncation) parts.push(`sheet-rows=${truncation.maxSheetRows}`);
  return parts.length > 0 ? parts.join('; ') : undefined;
}

const EXTENSION: Record<WatermarkedCopyContentType, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

/** `Contract.docx` → `Contract (watermarked).pdf`, saying so when it is not complete. */
export function watermarkedCopyName(
  original: string | null | undefined,
  contentType: WatermarkedCopyContentType,
  how: { locale: string | undefined; incomplete: boolean },
): string {
  const name = String(original ?? '').trim() || 'file';
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  // `.jpeg` stays `.jpeg`; any other extension becomes the copy's own.
  const kept = dot > 0 && contentType === 'image/jpeg' && /^jpe?g$/i.test(name.slice(dot + 1)) ? name.slice(dot + 1) : undefined;
  const words = watermarkedCopyWords(how.locale);
  return `${stem}${how.incomplete ? words.incompleteSuffix : words.suffix}.${kept ?? EXTENSION[contentType]}`;
}
