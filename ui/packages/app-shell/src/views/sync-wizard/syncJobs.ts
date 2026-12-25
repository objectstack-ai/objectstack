// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** Which jobs copy into an object, and what a failed copy says to a person (objectstack#32064). */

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

/** The closed reason codes a person can act on, in their language. Every other one keeps the server's sentence. */
export function syncReasonText(reason: string | null | undefined, sentence: string | null, locale: SupportedLocale): string | null {
  switch (reason) {
    case 'source_column_missing': {
      // The column is read out of the sentence until the run row carries it as data.
      const column = /has no column '([^']+)'/.exec(sentence ?? '')?.[1];
      return column ? tFormat('engine.studio.sync.reason.columnGone', locale, { column }) : sentence;
    }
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
