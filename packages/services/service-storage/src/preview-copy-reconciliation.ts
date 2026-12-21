// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { IStorageService } from '@objectstack/spec/contracts';
import { PREVIEW_DERIVED_PREFIX } from './preview-door.js';

/**
 * Preview-copy reconciliation — the read an operator runs to find the PDF
 * copies the preview door made whose source file is gone.
 *
 * A derived preview PDF ({@link PREVIEW_DERIVED_PREFIX}) has no `sys_file` row,
 * so the row walks (`verifyFileReferences`, the stranded-orphan inventory)
 * cannot see it. `deleteFileBytes` deletes the copy wherever a source's bytes
 * are deleted; a copy is left behind only when that second delete failed, when
 * a conversion finished writing after its source was reaped, or when bytes were
 * removed outside the platform. This walks the storage side instead: every key
 * under the preview sub-prefix, matched against `sys_file` by the id in its
 * name. A copy whose row is gone is listed, with its size.
 *
 * A copy whose source row still exists is not listed, whatever the row's
 * status: a tombstoned row is on the reap path, and its copy goes with its
 * bytes when the sweep reaps it.
 *
 * ⛔ It writes nothing, tombstones nothing, deletes nothing. It is the same
 * operator-invoked read as `verifyFileReferences` (ADR-0057 §3.3: no second
 * sweeper); deleting what it lists is a person's decision.
 *
 * It needs the storage adapter's `list()`. On an adapter without one it says
 * so (`listed: false`) and reports nothing else: a store that could not be
 * listed is not a clean store.
 */

/** Reads are system-context: an orphaned copy has no one to read it as. */
const SYSTEM_CTX = { isSystem: true } as const;

/** Keys listed per storage page. */
const LIST_PAGE_SIZE = 1000;

/** Ids matched against `sys_file` per read. */
const ROW_BATCH_SIZE = 200;

/** Default number of orphaned copies carried back by key. */
const DEFAULT_SAMPLE_LIMIT = 50;

const COPY_KEY = new RegExp(`^${PREVIEW_DERIVED_PREFIX.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(.+)\\.pdf$`);

export interface PreviewCopyOrphan {
  /** The copy's storage key. */
  key: string;
  /** The source file id its key names. */
  fileId: string;
  /** The copy's size in bytes, as the adapter listed it. */
  size: number;
}

export interface PreviewCopyReconciliation {
  /**
   * False when the storage adapter cannot list. Every other figure is then
   * zero and means nothing: the store was not read.
   */
  listed: boolean;
  /** Why the store could not be listed, when `listed` is false. */
  listError?: string;
  /** Keys found under the preview sub-prefix. */
  copiesScanned: number;
  /** Copies whose source `sys_file` row is gone. */
  orphans: number;
  /** Summed size of those copies. */
  orphanBytes: number;
  /**
   * Keys under the preview sub-prefix that are not `<fileId>.pdf`. Nothing the
   * platform writes; listed so an operator sees them, never counted as orphans.
   */
  unrecognizedKeys: string[];
  /** Orphaned copies, up to `sampleLimit`, in key order. */
  samples: PreviewCopyOrphan[];
  /** True when `maxCopies` stopped the walk: the counts are lower bounds. */
  truncated: boolean;
}

export interface PreviewCopyReconciliationOptions {
  /** Safety bound on copies read. Exceeding it sets `truncated`. Omit for a complete walk. */
  maxCopies?: number;
  /** Orphaned copies to carry back by key (default 50). */
  sampleLimit?: number;
}

/** Engine surface the reconciliation needs — duck-typed like the other storage seams. */
export interface PreviewCopyReconciliationEngine {
  find(object: string, options: Record<string, unknown>): Promise<Array<Record<string, unknown>>>;
}

/**
 * List the derived preview PDFs whose source `sys_file` row is gone.
 */
export async function reconcilePreviewCopies(
  storage: Pick<IStorageService, 'list'>,
  engine: PreviewCopyReconciliationEngine,
  options: PreviewCopyReconciliationOptions = {},
): Promise<PreviewCopyReconciliation> {
  const sampleLimit = options.sampleLimit ?? DEFAULT_SAMPLE_LIMIT;
  const report: PreviewCopyReconciliation = {
    listed: false,
    copiesScanned: 0,
    orphans: 0,
    orphanBytes: 0,
    unrecognizedKeys: [],
    samples: [],
    truncated: false,
  };
  if (typeof storage.list !== 'function') {
    report.listError = 'the storage adapter has no list()';
    return report;
  }

  const pending: Array<{ key: string; fileId: string; size: number }> = [];
  const judge = async () => {
    if (pending.length === 0) return;
    const batch = pending.splice(0, pending.length);
    const ids = [...new Set(batch.map((c) => c.fileId))];
    const rows = await engine.find('sys_file', {
      where: { id: { $in: ids } },
      fields: ['id'],
      context: { ...SYSTEM_CTX },
    });
    const present = new Set(rows.map((r) => String(r?.id)));
    for (const copy of batch) {
      if (present.has(copy.fileId)) continue;
      report.orphans += 1;
      report.orphanBytes += copy.size;
      if (report.samples.length < sampleLimit) report.samples.push(copy);
    }
  };

  let cursor: string | undefined;
  try {
    do {
      const page = await storage.list(PREVIEW_DERIVED_PREFIX, { limit: LIST_PAGE_SIZE, ...(cursor ? { cursor } : {}) });
      for (const item of page.items) {
        if (options.maxCopies !== undefined && report.copiesScanned >= options.maxCopies) {
          report.truncated = true;
          break;
        }
        report.copiesScanned += 1;
        const match = COPY_KEY.exec(item.key);
        if (!match) {
          report.unrecognizedKeys.push(item.key);
          continue;
        }
        pending.push({ key: item.key, fileId: match[1], size: Number.isFinite(item.size) ? item.size : 0 });
        if (pending.length >= ROW_BATCH_SIZE) await judge();
      }
      cursor = report.truncated ? undefined : page.nextCursor;
    } while (cursor);
  } catch (err) {
    if (report.copiesScanned === 0) {
      // The first page is where an adapter that cannot list says so (the
      // swappable service rejects rather than leaving `list` absent).
      report.listError = (err as Error)?.message ?? String(err);
      return report;
    }
    throw err;
  }
  await judge();
  report.listed = true;
  return report;
}

/** Render a report as human-readable lines (CLI / CI log output). */
export function formatPreviewCopyReconciliation(report: PreviewCopyReconciliation): string {
  if (!report.listed) {
    return `Preview copies were not reconciled: the store could not be listed (${report.listError ?? 'unknown reason'}).`;
  }
  const lines: string[] = [
    `Scanned ${report.copiesScanned} preview PDF cop${report.copiesScanned === 1 ? 'y' : 'ies'} under ${PREVIEW_DERIVED_PREFIX}.`,
  ];
  if (report.truncated) lines.push('⚠ The walk was truncated by maxCopies — the counts below are lower bounds.');
  if (report.orphans === 0) {
    lines.push('✅ Every preview copy has its source file.');
  } else {
    lines.push(`• ${report.orphans} cop${report.orphans === 1 ? 'y has' : 'ies have'} no source file (${report.orphanBytes} bytes):`);
    for (const s of report.samples) lines.push(`   ${s.key} (${s.size} bytes)`);
    if (report.orphans > report.samples.length) lines.push(`   … and ${report.orphans - report.samples.length} more`);
    lines.push('  Nothing was deleted. These keys can be deleted by hand.');
  }
  if (report.unrecognizedKeys.length > 0) {
    lines.push(`• ${report.unrecognizedKeys.length} key(s) under the preview prefix are not <fileId>.pdf and were left alone:`);
    for (const k of report.unrecognizedKeys.slice(0, 20)) lines.push(`   ${k}`);
  }
  return lines.join('\n');
}
