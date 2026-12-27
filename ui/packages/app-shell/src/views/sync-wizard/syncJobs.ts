// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** Which jobs copy into an object, what they read, and what a failed copy says to a person (objectstack#32064). */

import { t, tFormat, type SupportedLocale } from '../metadata-admin/i18n.js';

type Row = Record<string, unknown>;

export interface SyncJobAddress { packageId: string; job: string }

/** `_env`: how the start door names the holder of a job no package holds. */
const holderOf = (row: Row) => (typeof row._packageId === 'string' && row._packageId ? row._packageId : '_env');

/** The switched-on pull jobs whose mapping writes `objectName`; a job and its mapping share a package. */
export function syncJobsOf(objectName: string, mappings: readonly Row[], jobs: readonly Row[]): SyncJobAddress[] {
  const into = new Set(mappings.filter((m) => m.targetObject === objectName).map((m) => `${holderOf(m)} ${String(m.name)}`));
  return jobs
    .filter((job) => job.enabled !== false && into.has(`${holderOf(job)} ${String((job.pull as Row | undefined)?.mapping)}`))
    .map((job) => ({ packageId: holderOf(job), job: String(job.name) }));
}

/**
 * What a run of `source` read into `objectName` from that web service: the
 * address or the operation its mapping names, or `''` where no mapping says.
 */
export function serviceReadOf(objectName: string, source: string, mappings: readonly Row[]): string {
  const block = mappings.find((m) => m.targetObject === objectName && (m.connectorSource as Row | undefined)?.connector === source)?.connectorSource as Row | undefined;
  const path = (block?.input as Row | undefined)?.path;
  return typeof path === 'string' ? path : block && block.action !== 'request' ? String(block.action) : '';
}

/** The closed reason codes a person can act on, in their language. Every other one keeps the server's sentence. */
export function syncReasonText(reason: string | null | undefined, sentence: string | null, locale: SupportedLocale): string | null {
  switch (reason) {
    case 'source_column_missing': {
      // The column is read out of the sentence until the run row carries it as data.
      const column = /has no column '([^']+)'/.exec(sentence ?? '')?.[1];
      if (column) return tFormat('engine.studio.sync.reason.columnGone', locale, { column });
      // A web service's sentence names each missing field, and what it was copied onto.
      const fields = [...(sentence ?? '').matchAll(/'([^']+)' \(copied onto /g)].map(([, name]) => name);
      return fields.length > 0 ? tFormat('engine.studio.sync.reason.fieldGone', locale, { column: fields.join(', ') }) : sentence;
    }
    case 'upstream_not_ok': return t('engine.studio.sync.reason.upstream', locale);
    case 'source_watermark_missing': return t('engine.studio.sync.reason.timeEmpty', locale);
    case 'paging_cursor_repeated':
    case 'paging_not_advancing': return t('engine.studio.sync.reason.paging', locale);
    case 'connector_degraded': return t('engine.studio.sync.reason.serviceDown', locale);
    case 'trial_running': return t('engine.studio.sync.reason.testRunning', locale);
    case 'pull_running': return t('engine.studio.sync.reason.running', locale);
    case 'sync_purge_running': return t('engine.studio.sync.reason.purging', locale);
    case 'interrupted': return t('engine.studio.sync.reason.interrupted', locale);
    case 'source_key_not_exact': return t('engine.studio.sync.reason.keyInexact', locale);
    case 'run_record_unavailable':
    case 'sync_lease_unavailable': return t('engine.studio.sync.reason.unavailable', locale);
    case 'job_disabled': return t('engine.studio.sync.reason.disabled', locale);
    default: return sentence;
  }
}
