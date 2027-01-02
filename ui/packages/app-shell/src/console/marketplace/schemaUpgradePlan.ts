// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The schema upgrade verdict of a hosted install, read BEFORE the install so
 * the marketplace dialog can show what needs confirming and send the token
 * that confirms it.
 *
 * A managed upgrade whose plan renames or retypes stored fields is refused
 * `409 SCHEMA_UPGRADE_CONFIRMATION_REQUIRED` until the same request carries
 * the finding set's token (`confirm_schema_upgrade`). Two answers carry the
 * findings and the token, and both are read here:
 *
 * - The plan, read ahead of the install at
 *   `GET /api/v1/cloud/packages/:id/upgrade-plan?environment_id=`, in the
 *   `{ success, data }` envelope: the findings at `data.findings` and the
 *   token at `data.verdict.findingSet`, where the install action's declared
 *   `preflight` shows and seeds them (`path: data`, `fields: findings`,
 *   `seed: verdict.findingSet` — `content/docs/protocol/objectui/actions.mdx`,
 *   and the answer the param dialog's preflight test serves). A verdict that
 *   carries its own `findings` (the framework's `SchemaUpgradeVerdict`,
 *   `@objectstack/metadata-core`) is read there when `data.findings` is absent.
 * - The refusal itself: `error.details.findings` and `error.details.findingSet`
 *   (the envelope `readSchemaUpgradeRefusal` in `packages/cli` reads, and the
 *   install-local door answers), when the control plane carries them.
 *
 * Nothing here judges the upgrade. The control plane judges again at install
 * time: a token for another finding set is refused there, and the dialog then
 * takes the refusal's findings, or reads the plan again.
 *
 * Only the control-plane door reads the plan: the route is the control plane's
 * own, same-origin only when this runtime IS the control plane. The other two
 * doors serve no plan route, and refuse with the findings and the token in
 * `error.details`: the install-local door (`confirmSchemaUpgrade`) and the
 * tenant-runtime door (`POST /api/v1/cloud-connection/install`, which relays
 * the control plane's refusal and forwards `confirm_schema_upgrade`). There
 * the findings are the refusal's own (`useSchemaUpgradePlan` with
 * `readable: false`), and a refusal that carries none says the changes could
 * not be read.
 */

import { useEffect, useRef, useState } from 'react';
import { createAuthenticatedFetch } from '@object-ui/auth';

const SERVER_URL = (import.meta.env.VITE_SERVER_URL || '').replace(/\/$/, '');

/** One finding, as the control plane names it. */
export interface SchemaUpgradeFinding {
  /** The finding's kind (`suspected_rename`, `type_change`, …); absent when the answer names none. */
  kind?: string;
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
  /** The finding's own scalar entries, in answer order: what is said of a finding with no known kind and no `describe`. */
  facts: Array<[string, string]>;
}

/**
 * What the read answered.
 *
 * - `none`: the verdict lists no finding; the install is sent as before.
 * - `confirm`: findings to show, and the token that confirms exactly them.
 * - `unreadable`: no findings and token could be read (refused, unreachable,
 *   or another shape). ⛔ Never taken for "nothing to confirm": the dialog says so, and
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

function findingOf(entry: unknown): SchemaUpgradeFinding | null {
  if (typeof entry === 'string' && entry !== '') return { describe: entry, facts: [] };
  if (!isRecord(entry)) return null;
  const raw = entry;
  const candidates = Array.isArray(raw.candidates)
    ? raw.candidates.filter(isRecord).flatMap((c) => {
      const field = str(c.field);
      return field ? [{ field, ...(str(c.type) ? { type: str(c.type) } : {}) }] : [];
    })
    : undefined;
  const facts = Object.entries(raw).flatMap(([k, v]): Array<[string, string]> =>
    (typeof v === 'string' && v !== '') || typeof v === 'number' || typeof v === 'boolean' ? [[k, String(v)]] : []);
  return {
    kind: str(raw.kind),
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
    facts,
  };
}

/** A finding list and its token, read as one answer. */
function readingOf(rawFindings: unknown, rawFindingSet: unknown): SchemaUpgradeReading {
  if (!Array.isArray(rawFindings)) return { status: 'unreadable' };
  if (rawFindings.length === 0) return { status: 'none' };
  const findings = rawFindings.map(findingOf);
  const findingSet = str(rawFindingSet);
  if (!findingSet || findings.some((f) => f === null)) return { status: 'unreadable' };
  return { status: 'confirm', findings: findings as SchemaUpgradeFinding[], findingSet };
}

/** Read the plan route's answer body: findings at `data.findings` (else `data.verdict.findings`), token at `data.verdict.findingSet`. */
export function schemaUpgradeReadingOf(payload: unknown): SchemaUpgradeReading {
  if (!isRecord(payload) || payload.success === false || !isRecord(payload.data)) return { status: 'unreadable' };
  const { data } = payload;
  const verdict = isRecord(data.verdict) ? data.verdict : {};
  return readingOf(Array.isArray(data.findings) ? data.findings : verdict.findings, verdict.findingSet);
}

/** The refusal code a schema upgrade answers until it is confirmed. */
export const SCHEMA_UPGRADE_CONFIRMATION_REQUIRED = 'SCHEMA_UPGRADE_CONFIRMATION_REQUIRED';

/**
 * The findings and token a `409 SCHEMA_UPGRADE_CONFIRMATION_REQUIRED` refusal
 * carries in `error.details` (thrown by `installPackage` as `code` and
 * `details`), or `null` when the error is another one or carries no findings
 * with a token.
 */
export function schemaUpgradeRefusalOf(error: unknown): SchemaUpgradeReading | null {
  const e = error as { code?: unknown; details?: unknown } | null | undefined;
  if (typeof e?.code !== 'string' || e.code.toUpperCase() !== SCHEMA_UPGRADE_CONFIRMATION_REQUIRED) return null;
  if (!isRecord(e.details)) return null;
  const reading = readingOf(e.details.findings, e.details.findingSet);
  return reading.status === 'confirm' ? reading : null;
}

/**
 * `GET /api/v1/cloud/packages/:id/upgrade-plan?environment_id=` on the control plane, read as a verdict:
 * of the latest release, or of the `version` the install names.
 */
export async function readSchemaUpgradePlan(packageId: string, environmentId: string, version?: string): Promise<SchemaUpgradeReading> {
  try {
    const res = await createAuthenticatedFetch()(
      `${SERVER_URL}/api/v1/cloud/packages/${encodeURIComponent(packageId)}/upgrade-plan`
        + `?environment_id=${encodeURIComponent(environmentId)}`
        + (version ? `&version=${encodeURIComponent(version)}` : ''),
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
 * `refuse(reading)` records that the install was refused for want of a
 * confirmation, so whatever the dialog knew is stale: the refusal's own
 * findings are shown when it carried them (`reading`), otherwise the plan is
 * read again for the same pair, `installed` or not.
 *
 * `readable: false` is a door with no plan route (the tenant-runtime door):
 * nothing is ever read, `installed` asks for nothing, and only a refusal makes
 * a view: its own findings, or `unreadable` when it carried none. `refused` stays set until
 * `clearRefusal()` or until the dialog stops being able to install. A view
 * never shows an answer read for another pair or before the last refusal.
 */
export function useSchemaUpgradePlan(input: {
  packageId: string | undefined;
  environmentId: string;
  /** The version the install names, when it names one. */
  version?: string;
  active: boolean;
  installed: boolean;
  /** The door serves the plan route; `false` reads nothing and shows only a refusal's findings. Default `true`. */
  readable?: boolean;
}): {
  plan: SchemaUpgradePlanView;
  refused: boolean;
  refuse: (reading: SchemaUpgradeReading | null) => void;
  clearRefusal: () => void;
} {
  const { packageId, environmentId, version, active, installed, readable = true } = input;
  const pair = packageId && environmentId ? `${packageId}|${environmentId}${version ? `|${version}` : ''}` : '';
  const [forced, setForced] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const [answer, setAnswer] = useState<{ key: string; reading: SchemaUpgradeReading } | null>(null);
  const [refusedPair, setRefusedPair] = useState<string | null>(null);
  // The key whose answer a refusal supplied: no read is sent for it.
  const adoptedKey = useRef<string | null>(null);

  const reads = active && pair !== '' && ((readable && installed) || forced === pair);
  const key = `${pair}|${nonce}`;

  // A forced read lasts while the dialog stays able to install: once it is
  // not, the next opening reads only what `installed` asks for.
  const [wasActive, setWasActive] = useState(active);
  if (wasActive !== active) {
    setWasActive(active);
    if (!active) {
      setForced(null);
      setRefusedPair(null);
    }
  }

  useEffect(() => {
    if (!reads || !readable || !packageId || adoptedKey.current === key) return;
    let cancelled = false;
    void readSchemaUpgradePlan(packageId, environmentId, version).then((reading) => {
      if (!cancelled) setAnswer({ key, reading });
    });
    return () => { cancelled = true; };
  }, [reads, readable, packageId, environmentId, version, key]);

  // A door with no plan route has only what a refusal carried: nothing else is coming.
  const plan: SchemaUpgradePlanView = !reads
    ? { status: 'idle' }
    : answer?.key === key ? answer.reading : readable ? { status: 'loading' } : { status: 'unreadable' };
  const refuse = (reading: SchemaUpgradeReading | null) => {
    if (!pair) return;
    const next = `${pair}|${nonce + 1}`;
    if (reading) {
      adoptedKey.current = next;
      setAnswer({ key: next, reading });
    }
    setRefusedPair(pair);
    setForced(pair);
    setNonce(nonce + 1);
  };
  const clearRefusal = () => setRefusedPair(null);
  return { plan, refused: reads && refusedPair === pair, refuse, clearRefusal };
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
 * knows is said from its facts, any other in the control plane's `describe`,
 * and a finding with neither by its own scalar entries.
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
  if (f.describe) return f.describe;
  // A finding the answer neither kinds nor describes is said by its own entries, never as raw JSON.
  if (f.facts.length > 0) return f.facts.map(([k, v]) => `${k}: ${v}`).join(', ');
  return t('marketplace.install.schemaUpgrade.undescribed');
}
