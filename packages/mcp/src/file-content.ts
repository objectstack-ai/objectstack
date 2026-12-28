// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import {
  READ_FILE_PDF_MAX_PAGES,
  READ_FILE_TEXT_MAX_CHARS,
  ReadFileExtractionBusyError,
  activeReadFileExtractionLimits,
  extractFileContent,
  type ExtractedContent,
} from '@objectstack/core/document-text';

/**
 * [#30892] What `read_file` hands an agent from a file a record carries: the
 * file's words, or the image itself, beside its size, the cap that applied
 * and a short-lived download link.
 *
 * The words come from the shared document extractor,
 * `@objectstack/core/document-text`: its caps (100,000 characters, 200 PDF
 * pages, the inflated `.docx` body, the image size), its two host bounds
 * (`OS_MCP_READ_FILE_CPU_BUDGET_MS`, `OS_MCP_READ_FILE_MAX_CONCURRENT`; the
 * plugin's `init` reads them at boot) and its worker pool live there, shared
 * with every other caller in the process. This module owns what is
 * `read_file`'s alone:
 *
 *  - {@link READ_FILE_MAX_BYTES}: the largest file whose bytes are read at
 *    all. A larger file answers its size, the cap and the link, and nothing
 *    is extracted.
 *  - the file bridge ({@link McpFileBridge}) the runtime implements over the
 *    storage plugin, and
 *  - the answer ({@link renderReadFile}): the file's facts as JSON, then its
 *    text or its image.
 */

/** The largest file `read_file` reads the bytes of: 10 MiB. */
export const READ_FILE_MAX_BYTES = 10 * 1024 * 1024;

/** The file the bridge read, as `read_file` renders it. */
export interface McpReadFile {
  fileId: string;
  name: string;
  mimeType: string | null;
  size: number | null;
  /** The file field that holds it, for a field file. */
  field?: string;
  /** The `sys_attachment` row, for an attachment. */
  attachmentId?: string;
  /** The byte cap the read was asked under. */
  maxBytes: number;
  /** The file's bytes, present only when the file is within {@link maxBytes}. */
  bytes?: Uint8Array;
  /** A short-lived download link, or `null` when the storage adapter can issue none or the caller may view the file and not download it. */
  download: { url: string; expiresAt: string } | null;
}

/** One file a record carries, as `read_file` lists it when no file is named. */
export interface McpRecordFileEntry {
  fileId: string;
  name: string;
  mimeType: string | null;
  size: number | null;
  field?: string;
  attachmentId?: string;
}

/** Which of a record's files `read_file` reads: one a file field holds, or one attachment. */
export type McpRecordFileTarget = { field: string; fileId?: string } | { attachmentId: string };

/** Where a `create_upload_link` link lands: a file field, or the record's attachments. */
export type McpUploadLinkTarget = { field: string } | { attachments: true };

/** A single-use upload link, as the bridge mints it. */
export interface McpUploadLink {
  /** The absolute link the user opens. */
  url: string;
  /** When it stops working (ISO 8601). */
  expiresAt: string;
}

/**
 * [#32686] A single-use upload link for a file field of a record not yet
 * created, with the file id(s) the upload is stored under: the value the
 * agent writes into the field when it creates the record. An array so that a
 * link taking several files answers more entries, not a second key.
 */
export interface McpNewRecordUploadLink extends McpUploadLink {
  fileIds: string[];
}

/**
 * [#30892] The file seam of the HTTP MCP tools, implemented by the runtime
 * over the storage plugin's `file-attachments` service. Every member runs AS
 * the authenticated principal and throws ADR-0112 coded refusals. OPTIONAL,
 * member by member, like {@link McpDataBridge.aggregate}: a host that cannot
 * reach a record's files omits them, and `read_file` / `create_upload_link`
 * are not registered.
 */
export interface McpFileBridge {
  /** The files the caller can read on the record. */
  listRecordFiles?(object: string, recordId: string): Promise<McpRecordFileEntry[]>;
  /** One of the record's files, with its bytes when within `maxBytes`, and a download link. */
  readRecordFile?(
    object: string,
    recordId: string,
    target: McpRecordFileTarget,
    options: { maxBytes: number },
  ): Promise<McpReadFile>;
  /** A single-use upload link bound to exactly this record and field (or its attachments). */
  createUploadLink?(object: string, recordId: string, target: McpUploadLinkTarget): Promise<McpUploadLink>;
  /**
   * [#32686] A single-use upload link for a file field of a record the caller
   * is about to create. Optional on its own: a host without it serves links
   * for existing records only, and `create_upload_link` then needs `recordId`.
   * [#32747] `count`: how many files the user will upload through it (a
   * multi-file field), answered as that many `fileIds`.
   */
  createUploadLinkForNewRecord?(object: string, target: { field: string; count?: number }): Promise<McpNewRecordUploadLink>;
}

/** One MCP tool-result content block `read_file` answers with. */
export type FileContentBlock = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };

// ── The answer ───────────────────────────────────────────────────────────

/**
 * [#46121] A note as it reads beside this file's link. The extractor's notes
 * end by sending the reader to the download link; a file with none (the caller
 * may view it and not download it) says where to look instead.
 */
function noteFor(file: McpReadFile, note: string): string {
  if (file.download) return note;
  return note.replace(
    /(?:Download (?:it|the file) with the link instead|download the file for the rest)\.$/,
    (advice) => (advice.startsWith('D') ? 'Open' : 'open') + ' the record in the app to see the file; it has no download link here.',
  );
}

/**
 * `read_file`'s content blocks: first the file's facts as JSON (what it is,
 * its size, the cap, the link and how the content was read), then its text or
 * its image when there is one. Throws {@link ReadFileExtractionBusyError} when
 * the process already runs as many extractions as the host allows.
 */
export async function renderReadFile(file: McpReadFile): Promise<FileContentBlock[]> {
  // Outside the extractors' net: a host variable that is malformed fails the
  // call naming the variable, never reads as "could not be read".
  activeReadFileExtractionLimits();
  const facts: Record<string, unknown> = {
    fileId: file.fileId,
    name: file.name,
    mimeType: file.mimeType,
    size: file.size,
    ...(file.field !== undefined ? { field: file.field } : {}),
    ...(file.attachmentId !== undefined ? { attachmentId: file.attachmentId } : {}),
    maxBytes: file.maxBytes,
    download: file.download,
  };
  let extracted: ExtractedContent;
  if (!file.bytes) {
    extracted = {
      kind: 'none',
      reason:
        file.size !== null && file.size > file.maxBytes
          ? `The file is ${file.size} bytes, over the ${file.maxBytes}-byte cap read_file reads, so its content is not included. Download it with the link instead.`
          : 'The file\'s content could not be read here. Download it with the link instead.',
    };
  } else {
    try {
      extracted = await extractFileContent(file.bytes, file.mimeType, file.name);
    } catch (err) {
      // The process-wide cap's refusal is the one throw that is the answer:
      // the door renders it as a coded, retryable tool error.
      if (err instanceof ReadFileExtractionBusyError) throw err;
      // Every extractor answers its own sentence; this is the net under them,
      // so a file never fails the tool.
      extracted = { kind: 'none', reason: 'The file\'s content could not be read. Download it with the link instead.' };
    }
  }
  if (extracted.kind === 'text') {
    facts.content = 'text';
    facts.format = extracted.format;
    if (extracted.truncated) {
      facts.truncated = true;
      facts.note = noteFor(
        file,
        extracted.note ??
          `The text is cut at ${READ_FILE_TEXT_MAX_CHARS} characters (or ${READ_FILE_PDF_MAX_PAGES} PDF pages); download the file for the rest.`,
      );
    }
    return [
      { type: 'text', text: JSON.stringify(facts, null, 2) },
      { type: 'text', text: extracted.text },
    ];
  }
  if (extracted.kind === 'image') {
    facts.content = 'image';
    return [
      { type: 'text', text: JSON.stringify(facts, null, 2) },
      { type: 'image', data: extracted.data, mimeType: extracted.mimeType },
    ];
  }
  facts.content = 'none';
  facts.note = noteFor(file, extracted.reason);
  return [{ type: 'text', text: JSON.stringify(facts, null, 2) }];
}
