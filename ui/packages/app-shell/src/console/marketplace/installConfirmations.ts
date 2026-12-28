// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The confirmations an install-local install can be stopped for, read from
 * the door's refusal, and the body that resends the install with them
 * (objectstack#39183).
 *
 * The install-local door (`packages/cloud-connection/src/marketplace-install-local-plugin.ts`)
 * stops an install `409` for three decisions, one at a time, in this order:
 *
 * 1. `UNIQUE_SCOPE_CONFIRMATION_REQUIRED` (ADR-0120 D5e): uniques the package
 *    declares installation-wide under the `isolated` posture. `details.findings`
 *    lists each with its `id`; the confirmation is `confirmGlobalUniques`, the
 *    ids confirmed (the door's own `confirmWith.body`). Confirming some ids
 *    still stops on the rest, so the ids sent are exactly the ones listed.
 * 2. `ACCESS_UPGRADE_CONFIRMATION_REQUIRED` (ADR-0126 §6 wall 3): an upgrade
 *    that would change what access choices made in this system cover.
 *    `details.findings` lists each with its `describe`; the confirmation is
 *    `confirmAccessUpgrade`, the finding set's token `details.findingSet`.
 * 3. `SCHEMA_UPGRADE_CONFIRMATION_REQUIRED`: read by `schemaUpgradeRefusalOf`
 *    (`schemaUpgradePlan.ts`, objectstack#39149); the confirmation is
 *    `confirmSchemaUpgrade`, its token.
 *
 * A decision confirmed is recorded by the door only when the install goes
 * through, so the resend after a later refusal carries every confirmation sent
 * before it ({@link confirmationsWith}). Nothing here judges the install: the
 * door judges each resend again, and a token that no longer matches is refused
 * again with the fresh findings.
 *
 * The tenant-runtime door (`POST /api/v1/cloud-connection/install`) forwards
 * the schema and access families' tokens, which the control plane asks for
 * ({@link hostedDoorConfirms}); the unique-scope family is this door's alone.
 */

import { closedSetsOf, type ClosedPermissionSet } from './closedSets.js';
import { schemaUpgradeRefusalOf, SCHEMA_UPGRADE_CONFIRMATION_REQUIRED, type SchemaUpgradeReading } from './schemaUpgradePlan.js';

/** The unique-scope refusal's code (`GLOBAL_UNIQUE_CONFIRMATION_REQUIRED` in `@objectstack/types`). */
export const UNIQUE_SCOPE_CONFIRMATION_REQUIRED = 'UNIQUE_SCOPE_CONFIRMATION_REQUIRED';
/** The access upgrade refusal's code. */
export const ACCESS_UPGRADE_CONFIRMATION_REQUIRED = 'ACCESS_UPGRADE_CONFIRMATION_REQUIRED';

/** One finding of the unique-scope or access family: the door's own sentence. */
export interface InstallConfirmFinding {
  /** The unique-scope finding's id, the one `confirmGlobalUniques` names. */
  id?: string;
  describe: string;
}

/** A refusal the install-local door answered, read with its findings and the confirmation that answers them. */
export type InstallConfirmRefusal =
  | { family: 'uniqueScope'; findings: InstallConfirmFinding[]; ids: string[] }
  /** `closedSets`, here and below: the sets the update would leave granting nothing, which no token confirms. */
  | { family: 'accessUpgrade'; findings: InstallConfirmFinding[]; findingSet: string; closedSets?: ClosedPermissionSet[] }
  | { family: 'schemaUpgrade'; plan: Extract<SchemaUpgradeReading, { status: 'confirm' }>; closedSets?: ClosedPermissionSet[] };

export type InstallConfirmFamily = InstallConfirmRefusal['family'];

/** Who refused an install: this runtime's install-local door, or the control plane. */
export type InstallConfirmDoor = 'controlPlane' | 'runtime';

/** Whether a hosted install can send this family's confirmation (objectstack#39149, objectstack#42663). */
export function hostedDoorConfirms(family: InstallConfirmFamily): boolean {
  return family === 'schemaUpgrade' || family === 'accessUpgrade';
}

/** The confirmations a resend carries, in the install-local door's own body keys. */
export interface InstallConfirmations {
  confirmGlobalUniques?: string[];
  confirmAccessUpgrade?: string;
  confirmSchemaUpgrade?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const str = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);

function familyOfCode(code: unknown): InstallConfirmFamily | null {
  if (typeof code !== 'string') return null;
  switch (code.toUpperCase()) {
    case UNIQUE_SCOPE_CONFIRMATION_REQUIRED: return 'uniqueScope';
    case ACCESS_UPGRADE_CONFIRMATION_REQUIRED: return 'accessUpgrade';
    case SCHEMA_UPGRADE_CONFIRMATION_REQUIRED: return 'schemaUpgrade';
    default: return null;
  }
}

/** A unique-scope finding: its id, and the door's sentence (else its spelling, else its id). */
function uniqueScopeFindingOf(entry: unknown): InstallConfirmFinding | null {
  if (!isRecord(entry)) return null;
  const id = str(entry.id);
  if (!id) return null;
  return { id, describe: str(entry.describe) ?? str(entry.spelling) ?? id };
}

/** An access finding: the door's sentence, which every finding carries. */
function accessFindingOf(entry: unknown): InstallConfirmFinding | null {
  if (typeof entry === 'string' && entry !== '') return { describe: entry };
  if (!isRecord(entry)) return null;
  const describe = str(entry.describe);
  return describe ? { describe } : null;
}

/**
 * Which confirmation an install error asks for, and what it carries:
 *
 * - `null` — the error is none of the three refusals.
 * - `{ family, refusal: null }` — the refusal, but its answer lists no findings
 *   with what confirms them, so nothing here can be confirmed.
 * - `{ family, refusal }` — the findings to show and what confirms them.
 */
export function installConfirmRefusalOf(error: unknown): { family: InstallConfirmFamily; refusal: InstallConfirmRefusal | null } | null {
  const e = error as { code?: unknown; details?: unknown } | null | undefined;
  const family = familyOfCode(e?.code);
  if (!family) return null;
  const closed = closedSetsOf(e?.details);
  const beside = closed.length > 0 ? { closedSets: closed } : {};
  if (family === 'schemaUpgrade') {
    const plan = schemaUpgradeRefusalOf(error);
    return { family, refusal: plan && plan.status === 'confirm' ? { family, plan, ...beside } : null };
  }
  const details = e && isRecord(e.details) ? e.details : null;
  const raw = details && Array.isArray(details.findings) ? details.findings : null;
  if (!raw || raw.length === 0) return { family, refusal: null };
  if (family === 'uniqueScope') {
    const findings = raw.map(uniqueScopeFindingOf);
    if (findings.some((f) => f === null)) return { family, refusal: null };
    const listed = findings as InstallConfirmFinding[];
    return { family, refusal: { family, findings: listed, ids: listed.map((f) => f.id as string) } };
  }
  const findingSet = str(details?.findingSet);
  const findings = raw.map(accessFindingOf);
  if (!findingSet || findings.some((f) => f === null)) return { family, refusal: null };
  return { family, refusal: { family, findings: findings as InstallConfirmFinding[], findingSet, ...beside } };
}

/** The confirmations sent before, with this refusal's confirmation added (replacing that family's earlier one). */
export function confirmationsWith(previous: InstallConfirmations, refusal: InstallConfirmRefusal): InstallConfirmations {
  switch (refusal.family) {
    case 'uniqueScope': {
      const ids = [...new Set([...(previous.confirmGlobalUniques ?? []), ...refusal.ids])];
      return { ...previous, confirmGlobalUniques: ids };
    }
    case 'accessUpgrade':
      return { ...previous, confirmAccessUpgrade: refusal.findingSet };
    case 'schemaUpgrade':
      return { ...previous, confirmSchemaUpgrade: refusal.plan.findingSet };
  }
}

/** The i18n key that says a refusal of this family could not be confirmed here, its answer listing nothing to confirm. */
export function installConfirmUnreadableKey(family: InstallConfirmFamily, door: InstallConfirmDoor = 'runtime'): string {
  switch (family) {
    case 'uniqueScope': return 'marketplace.install.uniqueScope.refusedUnreadable';
    case 'accessUpgrade': return door === 'controlPlane'
      ? 'marketplace.install.accessUpgrade.refusedUnreadableControlPlane'
      : 'marketplace.install.accessUpgrade.refusedUnreadable';
    case 'schemaUpgrade': return door === 'controlPlane'
      ? 'marketplace.install.schemaUpgrade.refusedUnreadable'
      : 'marketplace.install.schemaUpgrade.refusedUnreadableLocal';
  }
}

/** The i18n key of the button that confirms this family's findings and sends the install again. */
export function installConfirmActionKey(family: InstallConfirmFamily): string {
  switch (family) {
    case 'uniqueScope': return 'marketplace.install.uniqueScope.confirm';
    case 'accessUpgrade': return 'marketplace.install.accessUpgrade.confirm';
    case 'schemaUpgrade': return 'marketplace.install.schemaUpgrade.confirm';
  }
}
