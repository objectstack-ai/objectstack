// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The hosted plan before install (#30887, epic cloud#3652 Q3): what
 * `os package publish --install` and the ObjectOS Cloud target of `os deploy`
 * print BEFORE the version POST that installs.
 *
 * ## The door, as cloud serves it (objectstack-ai/cloud#5409)
 *
 * The version POST (`POST /api/v1/cloud/packages/:id/versions`) with
 * `install_env_id` and `dry_run: true` runs every check the real publish runs,
 * then the install's own authorization, and answers the upgrade-plan door's
 * preview shape — `{ dry_run: true, plan, verdict, environment, renames, ... }`
 * — storing nothing: no version row, no installation, no audit row.
 *
 * ## ⛔ Only after the control plane says it offers it
 *
 * A control plane from before that card does not read `dry_run`: it would take
 * the dry run for a real publish and STORE the version. Reading the answer
 * afterwards is too late, so the key is sent only after a capability read
 * that cannot write on either kind of control plane:
 * {@link controlPlaneOffersDryRun} posts `{ dry_run: true }` with no
 * environment and no version. A control plane that reads `dry_run` refuses it
 * first, 400 `VALIDATION_ERROR` naming `install_env_id` (it judges `dry_run`
 * before any other key, "so a caller who asked for a dry run never gets a
 * stored version"); one that does not refuses it for the missing `version`,
 * which it requires before any write. Anything but the first answer reads as
 * "not offered", and the command keeps the stop-and-confirm it had before:
 * no plan first, the control plane's refusal printed when the install stops.
 */

import chalk from 'chalk';
import { printStep } from './format.js';
import { SCHEMA_UPGRADE_CONFIRMATION_REQUIRED } from '@objectstack/metadata-core';
import { ACCESS_UPGRADE_CONFIRMATION_REQUIRED, readAccessVerdict, type AccessUpgradeStop, type UpgradeStops } from './publish-access-upgrade.js';
import { renderUpgradePlan, type SchemaUpgradeRefusal, type SchemaUpgradeRefusalFinding } from './upgrade-plan.js';
import type { PublishRefusal } from './publish-confirm-upgrade.js';

/** The body key that asks the version POST for a dry run (cloud#5409). */
export const DRY_RUN_BODY_KEY = 'dry_run';

/** How the publish command posts JSON (its own `postJson`). */
export type PostJson = (
  url: string,
  body: unknown,
  token: string | undefined,
  timeoutMs: number,
) => Promise<{ ok: boolean; status: number; body: any; error?: string }>;

/**
 * Whether the control plane behind `versionsUrl` reads `dry_run`. Writes
 * nothing on any control plane (header). `true` only on the exact answer a
 * control plane that reads the key gives; a network failure, a 404 package,
 * a 403, an older control plane all read `false`.
 */
export async function controlPlaneOffersDryRun(
  post: PostJson,
  versionsUrl: string,
  token: string | undefined,
  timeoutMs: number,
): Promise<boolean> {
  const answer = await post(versionsUrl, { [DRY_RUN_BODY_KEY]: true }, token, timeoutMs);
  const error = answer.body?.error;
  return !answer.ok
    && answer.status === 400
    && error?.code === 'VALIDATION_ERROR'
    && error?.details?.field === 'install_env_id';
}

/** A dry run's answer: the plan the install would apply, and the verdict it would judge. */
export interface PublishPreview {
  /** `comparePackageVersions` output; `null` on a first install (nothing to compare with). */
  plan: any;
  /** The environment's readings beside the plan (row counts, seed overwrites); may be absent. */
  environment: any;
  manifestId: string | null;
  previousVersion: string | null;
  version: string | null;
  /** Set when the install would stop (Q3): the findings and the token that confirms exactly them. */
  wouldStop: SchemaUpgradeRefusal | undefined;
  /** Set when the install would stop on access findings (`access_verdict`): the same pair for that gate. */
  accessStop: AccessUpgradeStop | undefined;
  /**
   * The permission widening the version asks for over the installation's
   * grant, by kind (`permissions.widened`); `null` when it asks for none. The
   * install refuses it until it is accepted.
   */
  widenedPermissions: Record<string, string[]> | null;
  /** The readings the control plane could not get from the environment (`environment`, `renames`, `access`). */
  unavailable: string[];
}

/** Read a 2xx dry-run answer. `undefined` unless it says `dry_run: true`. */
export function readDryRunAnswer(body: any): PublishPreview | undefined {
  const data = body?.data ?? body;
  if (!data || data[DRY_RUN_BODY_KEY] !== true) return undefined;
  const verdict = data.verdict ?? {};
  const findings: SchemaUpgradeRefusalFinding[] = Array.isArray(verdict.findings) ? verdict.findings : [];
  const wouldStop = verdict.requires_confirmation === true && typeof verdict.findingSet === 'string' && verdict.findingSet !== ''
    ? { findings, findingSet: verdict.findingSet as string }
    : undefined;
  return {
    plan: data.plan ?? null,
    environment: data.environment ?? null,
    manifestId: typeof data.manifest_id === 'string' ? data.manifest_id : null,
    previousVersion: typeof data.previous_version === 'string' ? data.previous_version : null,
    version: typeof data.version === 'string' ? data.version : null,
    wouldStop,
    accessStop: readAccessVerdict(data.access_verdict),
    widenedPermissions: data.permissions?.requires_reconsent === true && data.permissions?.widened && typeof data.permissions.widened === 'object'
      ? data.permissions.widened as Record<string, string[]>
      : null,
    unavailable: [
      ...(data.environment_unavailable ? ['environment'] : []),
      ...(data.renames_unavailable ? ['renames'] : []),
      ...(data.access_adjustments_unavailable ? ['access'] : []),
    ],
  };
}

/** Print the plan the install would apply, grouped by change (the shared printer). */
export function printPublishPreview(preview: PublishPreview, manifestId: string, where: string): void {
  console.log('');
  if (!preview.plan) {
    printStep(`Upgrade plan for ${where}: a first install of ${manifestId}, so there is nothing installed to compare with.`);
    if (preview.unavailable.includes('access')) console.log(ACCESS_UNREAD_LINE);
    return;
  }
  printStep(`Upgrade plan for ${where}: ${manifestId} ${preview.previousVersion ?? '?'} → ${preview.version ?? '?'}`);
  for (const line of renderUpgradePlan({ plan: preview.plan, environment: preview.environment })) console.log(line);
  for (const line of permissionLines(preview)) console.log(line);
  for (const line of unavailableLines(preview)) console.log(line);
}

/** The permission widening group: each kind with the names the version newly asks for. */
export function permissionLines(preview: PublishPreview): string[] {
  const widened = Object.entries(preview.widenedPermissions ?? {}).filter(([, names]) => Array.isArray(names) && names.length > 0);
  if (widened.length === 0) return [];
  return [
    '  Permission widening (the install asks for these beyond what the installation granted)',
    ...widened.map(([kind, names]) => `    + ${kind}: ${names.join(', ')}`),
  ];
}

const ACCESS_UNREAD_LINE = '  Not every access choice made in the environment could be read, so a change to one may be missing here; '
  + 'the install asks again, and stops if the environment cannot answer.';

/** One line per reading the control plane could not get; a missing reading is never shown as zero rows. */
export function unavailableLines(preview: PublishPreview): string[] {
  const lines: string[] = [];
  if (preview.unavailable.includes('environment')) {
    lines.push("  The environment's own readings (rows held, rows a seed would overwrite) could not be read, so none are shown.");
  }
  if (preview.unavailable.includes('renames')) {
    lines.push('  Whether the environment can carry the declared renames could not be read; the install waits until it can.');
  }
  if (preview.unavailable.includes('access')) lines.push(ACCESS_UNREAD_LINE);
  return lines;
}

/** The renames the package declared (`renamedFrom`) that the install applied, one line each. */
export function declaredRenameLines(preview: PublishPreview | undefined): string[] {
  const renames = Array.isArray(preview?.plan?.declaredRenames) ? preview!.plan.declaredRenames : [];
  return renames.map((r: any) => `${r.object}.${r.from} → ${r.to}`);
}

/** Print {@link declaredRenameLines} under the install result, when there are any. */
export function printDeclaredRenames(preview: PublishPreview | undefined): void {
  const lines = declaredRenameLines(preview);
  if (lines.length === 0) return;
  console.log('');
  console.log(chalk.bold('  Renamed (declared by renamedFrom; the values were carried)'));
  for (const line of lines) console.log(`    ${line}`);
}

/** The stops a dry run found, of either kind. */
export function previewStops(preview: PublishPreview): UpgradeStops {
  return { access: preview.accessStop, schema: preview.wouldStop };
}

/**
 * The stop the real POST would answer, read off the dry run: the same status,
 * code, findings and token, so `os deploy` asks and `--json` reports the stop
 * exactly as it does for the control plane's own refusal (a script keyed on
 * `refusal.code` still matches) — and no version or install was sent.
 * `details.fromDryRun: true` says the dry run predicted it. With both kinds of
 * finding the code and details are the access gate's, which the control plane
 * judges first; both stops are carried beside them.
 */
export function previewRefusal(preview: PublishPreview, manifestId: string, stops: UpgradeStops): PublishRefusal {
  const stop = (stops.access ?? stops.schema)!;
  return {
    status: 409,
    code: stops.access ? ACCESS_UPGRADE_CONFIRMATION_REQUIRED : SCHEMA_UPGRADE_CONFIRMATION_REQUIRED,
    message: stops.access
      ? `The dry run says the upgrade of ${manifestId} would change what access choices made in the environment cover.`
      : `The dry run says the upgrade of ${manifestId} would change stored fields in a way the schema sync does not carry.`,
    details: {
      manifest_id: manifestId,
      previous_version: preview.previousVersion,
      version: preview.version,
      findingSet: stop.findingSet,
      findings: stop.findings,
      fromDryRun: true,
    },
    schemaUpgrade: stops.schema,
    accessUpgrade: stops.access,
  };
}
