// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { KeptSampleRows } from './marketplaceApi.js';

type CountText = (key: string, options?: { count: number }) => string;

/** What to say about the rows a purge leaves in place: one sentence per reason a person can act on. */
export function keptSampleTexts(
  t: CountText,
  kept: KeptSampleRows | null | undefined,
): string[] {
  const unclear = kept?.unclear ?? 0;
  const edited = kept?.edited ?? 0;
  const neededByRecords = (kept?.count ?? 0) - unclear - edited;
  return [
    ...(neededByRecords > 0 ? [t('marketplace.detail.purgeKept', { count: neededByRecords })] : []),
    ...(edited > 0 ? [t('marketplace.detail.purgeEdited', { count: edited })] : []),
    ...(unclear > 0 ? [t('marketplace.detail.purgeUnclear', { count: unclear })] : []),
    // Why they are unclear, when the server says so (objectstack#48121).
    ...(unclear > 0 && kept?.auditLogUnread ? [t('marketplace.detail.purgeAuditLogUnread', { count: unclear })] : []),
  ];
}

/**
 * What a purge that answered did, in one note: the rows that went, the rows it
 * left on purpose, and the rows it could not delete. Any of those last makes
 * the note a failure, so a partly failed purge never reads as a complete one.
 */
export function purgeResultNote(
  t: CountText,
  purged: { deleted?: number; errors?: number; kept?: KeptSampleRows },
): { ok: boolean; text: string } {
  const deleted = purged.deleted ?? 0;
  const errors = purged.errors ?? 0;
  const texts = [
    ...(deleted > 0 ? [t('marketplace.detail.purgeSuccess', { count: deleted })] : []),
    ...(errors > 0 ? [t('marketplace.detail.purgeErrors', { count: errors })] : []),
    ...keptSampleTexts(t, purged.kept),
  ];
  return { ok: errors === 0, text: texts.length > 0 ? texts.join(' ') : t('marketplace.detail.purgeNoData') };
}
