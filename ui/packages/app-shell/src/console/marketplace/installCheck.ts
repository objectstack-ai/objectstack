// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Whether this system can run the version the package page offers, asked of the
 * install door before anyone presses Install (objectstack#47392).
 *
 * The question is the door's own dry run ({@link dryRunInstallLocal}): it
 * answers every refusal that says a package cannot be installed at all and
 * writes nothing. ⛔ No compatibility rule here: the browser does not read the
 * version's range.
 *
 * One dry run a visit, for the one package the page is about. It has the door
 * fetch and judge the whole package, so the catalog list does not ask it for
 * each card.
 */

import { useEffect, useState } from 'react';
import { dryRunInstallLocal } from './marketplaceApi.js';
import { useInstallRefusal, type InstallRefusal } from './installRefusal.js';

/**
 * The refusal when the door says it cannot run the version, else `null`: it can
 * be installed, or the refusal is about something else (which Install answers
 * then), or the door has not answered yet.
 */
export function useInstallCheck({ packageId, version, versionId, active, installedHere }: {
  packageId: string | undefined;
  /** The version Install would install: a new one is asked about again. */
  version: string | null;
  /** The id Install names that version by, when it names one. */
  versionId?: string;
  /** Whether the page offers an install from this door now. */
  active: boolean;
  installedHere: boolean;
}): InstallRefusal | null {
  const refusalOf = useInstallRefusal();
  const [refused, setRefused] = useState<{ packageId: string; version: string; error: unknown } | null>(null);
  useEffect(() => {
    if (!active || !packageId || !version) return;
    let cancelled = false;
    void dryRunInstallLocal(packageId, versionId).then(
      () => { if (!cancelled) setRefused(null); },
      (error: unknown) => { if (!cancelled) setRefused({ packageId, version, error }); },
    );
    return () => { cancelled = true; };
  }, [packageId, version, versionId, active]);
  if (!active || !refused || refused.packageId !== packageId || refused.version !== version) return null;
  const refusal = refusalOf(refused.error, { installedHere });
  return refusal.unfit === null ? null : refusal;
}
