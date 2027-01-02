// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { useCallback, useEffect, useState } from 'react';
import { countHostedSampleData, purgeHostedSampleData, type SampleDataCount } from './marketplaceApi.js';
import { purgeResultNote } from './keptSampleTexts.js';

/**
 * objectstack#48217 — the sample data of one app on a hosted environment.
 *
 * `offer` is what the environment answers now, or `null` where the page offers
 * no purge: not a hosted environment, an environment without the door, a
 * person who may not purge, or nothing left. The page reads it from the
 * environment alone, never from what the control plane noted at the install.
 * It is read on every visit, again once an install or update is served
 * (`served`), and again after every purge, also one that failed.
 */
export function useHostedSampleData(appId: string | null, served: boolean): {
  offer: SampleDataCount | null;
  purge(t: (key: string, options?: { count: number }) => string): Promise<{ ok: boolean; text: string }>;
} {
  const [read, setRead] = useState<SampleDataCount | null>(null);
  const [reads, setReads] = useState(0);
  useEffect(() => {
    if (!appId) return;
    let cancelled = false;
    void countHostedSampleData(appId).then((count) => { if (!cancelled) setRead(count); });
    return () => { cancelled = true; };
  }, [appId, served, reads]);

  const purge = useCallback<ReturnType<typeof useHostedSampleData>['purge']>(async (t) => {
    if (!appId) return { ok: false, text: t('marketplace.detail.purgeNotReady') };
    const purged = await purgeHostedSampleData(appId);
    setReads((n) => n + 1);
    if (purged.ok) return purgeResultNote(t, purged);
    return {
      ok: false,
      text: purged.refused === 'denied'
        ? t('marketplace.detail.purgeDenied')
        : purged.refused === 'notReady'
          ? t('marketplace.detail.purgeNotReady')
          : t('marketplace.detail.purgeUnfinished'),
    };
  }, [appId]);

  const offer = read && read.manifestId === appId && (read.count > 0 || read.kept) ? read : null;
  return { offer, purge };
}
