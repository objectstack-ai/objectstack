// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { KeptSampleRows } from './marketplaceApi.js';

/** What to say about the rows a purge leaves in place: one sentence per reason a person can act on. */
export function keptSampleTexts(
  t: (key: string, options: { count: number }) => string,
  kept: KeptSampleRows | null | undefined,
): string[] {
  const unclear = kept?.unclear ?? 0;
  const neededByRecords = (kept?.count ?? 0) - unclear;
  return [
    ...(neededByRecords > 0 ? [t('marketplace.detail.purgeKept', { count: neededByRecords })] : []),
    ...(unclear > 0 ? [t('marketplace.detail.purgeUnclear', { count: unclear })] : []),
    // Why they are unclear, when the server says so (objectstack#48121).
    ...(unclear > 0 && kept?.auditLogUnread ? [t('marketplace.detail.purgeAuditLogUnread', { count: unclear })] : []),
  ];
}
