// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Whether a flow is switched off, and the mark that says so in Studio's list
 * of flows (objectstack#44357). The open flow's header (`AutomationsPillar`)
 * decides with the same function, so the two never disagree.
 *
 *  - a writable package's flow is switched by its own `status`, which the list
 *    already serves;
 *  - a read-only package's flow is switched in the activation ledger, whose
 *    state only the engine's `GET /automation/_status` row says. Until that
 *    read has answered, and when it fails, the flow has no known state and
 *    draws no mark.
 */

import * as React from 'react';
import { consoleApiFetch } from '../metadata-admin/metadataClientFactory.js';
import { Badge } from '@object-ui/components';
import { isCustomizationPackage } from '@objectstack/spec/browser-safe';
import { useMetadataAreaHost } from '../metadata-admin/metadataAreaHost.js';
import { isWritablePackageItem, type WritablePackageIds } from '../metadata-admin/studioListSource.js';
import { t } from '../metadata-admin/i18n.js';
import { flowRailStates, pairIdOf, type FlowRailState, type FlowRuntimeState } from './AutomationsFlowRail.js';

/** Whether a flow is on: its ledger row's flag where it is switched there, else its own `status`. A draft is not off. */
export function isFlowSwitchedOn(status: unknown, ledgerRow?: Pick<FlowRailState, 'enabled'>): boolean {
  return ledgerRow ? ledgerRow.enabled : status !== 'obsolete' && status !== 'invalid';
}

/** The engine's runtime rows, or `null` when it did not answer (offline, refused, an older backend). */
export async function readFlowRuntimeRows(): Promise<FlowRuntimeState[] | null> {
  try {
    const res = await consoleApiFetch()('/api/v1/automation/_status', { credentials: 'include', headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    const payload = (await res.json().catch(() => null)) as { data?: { flows?: FlowRuntimeState[] }; flows?: FlowRuntimeState[] } | null;
    const rows = payload?.data?.flows ?? payload?.flows ?? [];
    return Array.isArray(rows) ? rows : null;
  } catch {
    return null;
  }
}

// One read for every mark of the open list: the first mark that needs it asks,
// and the answer is dropped once the last one has left, so the next open of the
// list asks the server again.
let rows: FlowRuntimeState[] | null = null;
let read = 0;
let asked = false;
const marks = new Set<() => void>();
function subscribe(redraw: () => void): () => void {
  if (!asked) {
    asked = true;
    const mine = ++read;
    void readFlowRuntimeRows().then((answer) => {
      if (mine !== read) return;
      rows = answer;
      marks.forEach((mark) => mark());
    });
  }
  marks.add(redraw);
  return () => {
    marks.delete(redraw);
    // Asked after the commit: another page of the list swaps its rows in one.
    queueMicrotask(() => {
      if (marks.size > 0) return;
      read++;
      asked = false;
      rows = null;
    });
  };
}
const neverAsked = () => () => {};

/** The "Switched off" badge of one flow in the Studio list; no mark for a flow that is on or whose state is not known. */
export function FlowOffMark({ item, writable, locale }: {
  /** The flow as the list serves it. */
  item: Record<string, unknown>;
  /** The packages the author can write: the cross-package list has no package of its own to ask. */
  writable: WritablePackageIds;
  locale: string;
}): React.ReactElement | null {
  const host = useMetadataAreaHost();
  const packageId = typeof item._packageId === 'string' && item._packageId !== 'sys_metadata' ? item._packageId : null;
  // A flow its base's customization package adds is writable on a read-only base too.
  const ownStatus =
    packageId === null ||
    isCustomizationPackage(packageId) ||
    (host?.packageId ? !host.readOnly : isWritablePackageItem(item, writable));
  // Which packages are writable is still being read: neither source is known to be the flow's.
  const undecided = !ownStatus && !host?.packageId && writable.status === 'loading';
  const ledger = React.useSyncExternalStore(ownStatus || undecided ? neverAsked : subscribe, () => rows);
  const row = ownStatus || !ledger ? undefined : flowRailStates(ledger, [packageId, pairIdOf(packageId) ?? packageId])[String(item.name)];
  const known = ownStatus || (!undecided && ledger !== null);
  if (!known || isFlowSwitchedOn(item.status, row)) {
    // The table's columns are sized by their cells: a mark that can land late
    // keeps its room, so none moves when it does. On a phone nothing is beside it.
    return ownStatus ? null : (
      <Badge tone="neutral" className="invisible shrink-0 px-1.5 py-0 max-md:hidden" aria-hidden="true" data-testid="flow-off-room">
        {t('engine.studio.auto.off', locale)}
      </Badge>
    );
  }
  return (
    <Badge tone="neutral" className="shrink-0 px-1.5 py-0" data-testid="flow-off-mark">
      {t('engine.studio.auto.off', locale)}
    </Badge>
  );
}
