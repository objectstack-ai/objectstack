// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The schema upgrade verdict of a hosted install, read BEFORE the install so
 * the marketplace dialog can show what needs confirming and send the token
 * that confirms it.
 *
 * A managed upgrade whose plan renames or retypes stored fields is refused
 * `409 SCHEMA_UPGRADE_CONFIRMATION_REQUIRED` until the same request carries
 * the finding set's token (`confirm_schema_upgrade`). The control plane serves
 * the verdict ahead of the install at
 * `GET /api/v1/cloud/packages/:id/upgrade-plan?environment_id=`, in the
 * `{ success, data }` envelope, under `data.verdict`: the shape the install
 * action's declared `preflight` seeds its token from (`path: 'data'`,
 * `seed: verdict.findingSet`; the generic param dialog reads it the same way).
 * `verdict` is the framework's `SchemaUpgradeVerdict`
 * (`@objectstack/metadata-core`, `package-upgrade-verdict.ts`): `findings`,
 * each with a `kind` and a `describe` sentence, and `findingSet`.
 *
 * Nothing here judges the upgrade. The control plane judges again at install
 * time: a token for another finding set is refused there, and the dialog then
 * reads the verdict again ({@link useSchemaUpgradePlan}'s `reread`).
 *
 * Only the control-plane door reads it: the route is the control plane's own,
 * same-origin only when this runtime IS the control plane.
 */

import { useEffect, useState } from 'react';
import { createAuthenticatedFetch } from '@object-ui/auth';

const SERVER_URL = (import.meta.env.VITE_SERVER_URL || '').replace(/\/$/, '');

/** One finding of the verdict, as the control plane names it. */
export interface SchemaUpgradeFinding {
  kind: string;
  /** The control plane's own sentence; drawn only for a kind the dialog has no sentence of its own for. */
  describe?: string;
  object?: string;
  field?: string;
  type?: string;
  candidates?: Array<{ field: string; type?: string }>;
  from?: string;
  to?: string;
  category?: string;
  renamedFrom?: string;
  /** Records holding a value in the installed column; `null` when the control plane could not count them. */
  rows?: number | null;
}

/**
 * What the read answered.
 *
 * - `none`: the verdict lists no finding; the install is sent as before.
 * - `confirm`: findings to show, and the token that confirms exactly them.
 * - `unreadable`: no verdict could be read (refused, unreachable, or another
 *   shape). ⛔ Never taken for "nothing to confirm": the dialog says so, and
 *   the install is sent as before, so the control plane still decides.
 */
export type SchemaUpgradeReading =
  | { status: 'none' }
  | { status: 'confirm'; findings: SchemaUpgradeFinding[]; findingSet: string }
  | { status: 'unreadable' };

/** Where the dialog's read stands: `idle` when nothing is read (a fresh install, another door). */
export type SchemaUpgradePlanView = SchemaUpgradeReading | { status: 'idle' } | { status: 'loading' };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const str = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);

function findingOf(raw: Record<string, unknown>): SchemaUpgradeFinding | null {
  const kind = str(raw.kind);
  if (!kind) return null;
  const candidates = Array.isArray(raw.candidates)
    ? raw.candidates.filter(isRecord).flatMap((c) => {
      const field = str(c.field);
      return field ? [{ field, ...(str(c.type) ? { type: str(c.type) } : {}) }] : [];
    })
    : undefined;
  return {
    kind,
    describe: str(raw.describe),
    object: str(raw.object),
    field: str(raw.field),
    type: str(raw.type),
    candidates,
    from: str(raw.from),
    to: str(raw.to),
    category: str(raw.category),
    renamedFrom: str(raw.renamedFrom),
    rows: typeof raw.rows === 'number' || raw.rows === null ? (raw.rows as number | null) : undefined,
  };
}

/** Read the verdict out of the route's answer body. */
export function schemaUpgradeReadingOf(payload: unknown): SchemaUpgradeReading {
  if (!isRecord(payload) || payload.success === false || !isRecord(payload.data)) return { status: 'unreadable' };
  const verdict = payload.data.verdict;
  if (!isRecord(verdict) || !Array.isArray(verdict.findings)) return { status: 'unreadable' };
  if (verdict.findings.length === 0) return { status: 'none' };
  const findings = verdict.findings.map((f) => (isRecord(f) ? findingOf(f) : null));
  const findingSet = str(verdict.findingSet);
  if (!findingSet || findings.some((f) => f === null)) return { status: 'unreadable' };
  return { status: 'confirm', findings: findings as SchemaUpgradeFinding[], findingSet };
}

/** `GET /api/v1/cloud/packages/:id/upgrade-plan?environment_id=` on the control plane, read as a verdict. */
export async function readSchemaUpgradePlan(packageId: string, environmentId: string): Promise<SchemaUpgradeReading> {
  try {
    const res = await createAuthenticatedFetch()(
      `${SERVER_URL}/api/v1/cloud/packages/${encodeURIComponent(packageId)}/upgrade-plan`
        + `?environment_id=${encodeURIComponent(environmentId)}`,
      { credentials: 'include', headers: { 'Accept': 'application/json' } },
    );
    if (!res.ok) return { status: 'unreadable' };
    return schemaUpgradeReadingOf(await res.json().catch(() => null));
  } catch {
    return { status: 'unreadable' };
  }
}

/**
 * The verdict for the package and the picked environment, read while
 * `active` (the hosted install dialog is open on the control-plane door) and
 * the environment holds the package (`installed`): a fresh install has no
 * installed side and is read nothing.
 *
 * `reread()` reads again for the same pair, `installed` or not: the install
 * was refused for want of a confirmation, so whatever the dialog knew is
 * stale. A view never shows an answer read for another pair or before the
 * last `reread()`.
 */
export function useSchemaUpgradePlan(input: {
  packageId: string | undefined;
  environmentId: string;
  active: boolean;
  installed: boolean;
}): { plan: SchemaUpgradePlanView; reread: () => void } {
  const { packageId, environmentId, active, installed } = input;
  const pair = packageId && environmentId ? `${packageId}|${environmentId}` : '';
  const [forced, setForced] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const [answer, setAnswer] = useState<{ key: string; reading: SchemaUpgradeReading } | null>(null);

  const reads = active && pair !== '' && (installed || forced === pair);
  const key = `${pair}|${nonce}`;

  // A forced read lasts while the dialog stays able to install: once it is
  // not, the next opening reads only what `installed` asks for.
  const [wasActive, setWasActive] = useState(active);
  if (wasActive !== active) {
    setWasActive(active);
    if (!active) setForced(null);
  }

  useEffect(() => {
    if (!reads || !packageId) return;
    let cancelled = false;
    void readSchemaUpgradePlan(packageId, environmentId).then((reading) => {
      if (!cancelled) setAnswer({ key, reading });
    });
    return () => { cancelled = true; };
  }, [reads, packageId, environmentId, key]);

  const plan: SchemaUpgradePlanView = !reads
    ? { status: 'idle' }
    : answer?.key === key ? answer.reading : { status: 'loading' };
  const reread = () => {
    if (!pair) return;
    setForced(pair);
    setNonce((n) => n + 1);
  };
  return { plan, reread };
}

/** The translate function the sentences are said through. */
type T = (key: string, opts?: Record<string, unknown>) => string;

function subject(f: SchemaUpgradeFinding, t: T): string {
  const name = `${f.object}.${f.field}`;
  return f.renamedFrom
    ? t('marketplace.install.schemaUpgrade.renamedSubject', { name, renamedFrom: f.renamedFrom })
    : name;
}

/**
 * The sentence of one finding, in the reader's language: a kind the console
 * knows is said from its facts, any other in the control plane's `describe`.
 */
export function schemaUpgradeFindingText(f: SchemaUpgradeFinding, t: T): string {
  if (f.kind === 'suspected_rename' && f.object && f.field && f.candidates && f.candidates.length > 0) {
    return t('marketplace.install.schemaUpgrade.suspectedRename', {
      name: `${f.object}.${f.field}`,
      added: f.candidates.map((c) => `${f.object}.${c.field}`).join(', '),
    });
  }
  if (f.kind === 'type_change' && f.object && f.field && f.from && f.to) {
    return t(
      f.category === 'destructive'
        ? 'marketplace.install.schemaUpgrade.typeChangeDestructive'
        : 'marketplace.install.schemaUpgrade.typeChange',
      { name: subject(f, t), from: f.from, to: f.to },
    );
  }
  if (f.kind === 'installed_record_unreadable') return t('marketplace.install.schemaUpgrade.installedRecordUnreadable');
  if (f.kind === 'installed_record_missing') return t('marketplace.install.schemaUpgrade.installedRecordMissing');
  return f.describe ?? f.kind;
}
