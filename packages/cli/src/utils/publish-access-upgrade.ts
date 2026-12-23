// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The access half of the hosted upgrade stop (ADR-0126 §6 wall 3 at the
 * control plane, cloud#6072): what `os package publish --install` and the
 * ObjectOS Cloud target of `os deploy` do when a new version would change what
 * the access choices made in the environment cover.
 *
 * ## The door, as cloud serves it
 *
 * The version POST with `install_env_id` asks the environment before any
 * write. Findings answer 409 `ACCESS_UPGRADE_CONFIRMATION_REQUIRED` with
 * `details.findings` and `details.findingSet`, and no version row is stored;
 * the same POST carrying the token as {@link CONFIRM_ACCESS_UPGRADE_BODY_KEY}
 * passes. This gate is judged BEFORE the schema one
 * (`utils/publish-confirm-upgrade.ts`), so an upgrade with both kinds is
 * refused twice in a row, one kind each time: a retry must repeat the token
 * already accepted beside the new one, or it is sent back to the first stop.
 * The dry run answers both at once (`verdict` and `access_verdict`), so there
 * both are printed together, with one command that confirms both.
 *
 * A self-hosted runtime has the same stop on its own door; `os package
 * install` prints that one and sends it as `confirmAccessUpgrade`.
 */

import { printError, printWarning } from './format.js';
import { renderSchemaUpgradeRefusal, withFlagsBeforeTail, type SchemaUpgradeRefusal } from './upgrade-plan.js';

/** The key the hosted install doors read the access confirmation from; its value is the finding-set token, never `true`. */
export const CONFIRM_ACCESS_UPGRADE_BODY_KEY = 'confirm_access_upgrade';

/** The refusal's code, the same at the hosted and the self-hosted door. */
export const ACCESS_UPGRADE_CONFIRMATION_REQUIRED = 'ACCESS_UPGRADE_CONFIRMATION_REQUIRED';

/** One access finding, worded by the platform (`describe`). */
export interface AccessUpgradeFinding {
  kind?: string;
  describe?: string;
}

/** An access stop: its findings and the token that confirms exactly them. */
export interface AccessUpgradeStop {
  findings: AccessUpgradeFinding[];
  findingSet: string;
}

/** The stops one answer carries: a refusal has one, a dry run can have both. */
export interface UpgradeStops {
  access?: AccessUpgradeStop;
  schema?: SchemaUpgradeRefusal;
}

/** The confirmation tokens a run sends (`--confirm-access-upgrade`, `--confirm-upgrade`). */
export interface UpgradeConfirmations {
  access?: string;
  schema?: string;
}

function accessStop(source: any): AccessUpgradeStop | undefined {
  if (typeof source?.findingSet !== 'string' || source.findingSet === '') return undefined;
  return { findings: Array.isArray(source.findings) ? source.findings : [], findingSet: source.findingSet };
}

/** Read an access stop from a refusal's body; another code, or a refusal without a token, is not one. */
export function readAccessUpgradeRefusal(body: unknown): AccessUpgradeStop | undefined {
  const error = (body as { error?: { code?: unknown; details?: unknown } } | null | undefined)?.error;
  return error?.code === ACCESS_UPGRADE_CONFIRMATION_REQUIRED ? accessStop(error.details) : undefined;
}

/** Read an access stop from a dry run's `access_verdict`; absent on a control plane from before the gate. */
export function readAccessVerdict(verdict: unknown): AccessUpgradeStop | undefined {
  return (verdict as { requires_confirmation?: unknown } | null | undefined)?.requires_confirmation === true
    ? accessStop(verdict)
    : undefined;
}

/** The stops the tokens sent do not already confirm. */
export function unconfirmedStops(stops: UpgradeStops, sent: UpgradeConfirmations): UpgradeStops {
  return {
    ...(stops.access && stops.access.findingSet !== sent.access ? { access: stops.access } : {}),
    ...(stops.schema && stops.schema.findingSet !== sent.schema ? { schema: stops.schema } : {}),
  };
}

export function hasStop(stops: UpgradeStops): boolean {
  return stops.access !== undefined || stops.schema !== undefined;
}

/** The tokens a confirmed retry sends: each stop's own, and what this run already sent for the other kind. */
export function confirmationsFor(stops: UpgradeStops, sent: UpgradeConfirmations): UpgradeConfirmations {
  return {
    access: stops.access?.findingSet ?? sent.access,
    schema: stops.schema?.findingSet ?? sent.schema,
  };
}

/** Confirmation tokens as the flags both commands take. */
export function confirmationFlags(tokens: UpgradeConfirmations): string[] {
  return [
    ...(tokens.access !== undefined ? ['--confirm-access-upgrade', tokens.access] : []),
    ...(tokens.schema !== undefined ? ['--confirm-upgrade', tokens.schema] : []),
  ];
}

/** `retry` with the flags that confirm exactly these stops. */
export function confirmCommand(retry: string, stops: UpgradeStops, sent: UpgradeConfirmations): string {
  return withFlagsBeforeTail(retry, confirmationFlags(confirmationsFor(stops, sent)));
}

function findingLines(stop: AccessUpgradeStop): string[] {
  return stop.findings.map((finding) => `  • ${finding.describe ?? JSON.stringify(finding)}`);
}

/**
 * The lines under the headline(s): every finding of every stop, then ONE
 * command that confirms them all. The schema half is the shared printer's,
 * handed a retry that already carries the access token.
 */
function stopLines(stops: UpgradeStops, retry: string, sent: UpgradeConfirmations): { access: string[]; schema: string[] } {
  if (!stops.schema) {
    return {
      access: stops.access
        ? ['', ...findingLines(stops.access), '', '  Review each finding. To upgrade anyway, confirm exactly these findings:', `    ${confirmCommand(retry, stops, sent)}`]
        : [],
      schema: [],
    };
  }
  const access = stops.access?.findingSet ?? sent.access;
  const withAccess = access !== undefined ? withFlagsBeforeTail(retry, confirmationFlags({ access })) : retry;
  return {
    access: stops.access
      ? ['', ...findingLines(stops.access), '', '  Review each finding. The command below confirms these together with the schema findings.', '']
      : [],
    schema: renderSchemaUpgradeRefusal(stops.schema, withAccess, 'the control plane').lines,
  };
}

/** Print the stop(s) of a refused publish. Nothing was published: a refused install stores no version. */
export function printPublishUpgradeStops(stops: UpgradeStops, retry: string, sent: UpgradeConfirmations): void {
  const lines = stopLines(stops, retry, sent);
  if (stops.access) {
    printError('Upgrade stopped — it would change what access choices made in the environment cover. Nothing was published or installed.');
    for (const line of lines.access) console.log(line);
  }
  if (stops.schema) {
    printError(`${renderSchemaUpgradeRefusal(stops.schema, retry, 'the control plane').headline}. Nothing was published or installed.`);
    for (const line of lines.schema) console.log(line);
  }
}

/** Print the stop(s) a `--dry-run` found: reported, not refused. */
export function printPreviewedStops(stops: UpgradeStops, retry: string, sent: UpgradeConfirmations): void {
  const lines = stopLines(stops, retry, sent);
  if (stops.access) {
    console.log('');
    printWarning('The install would stop here: it changes what access choices made in the environment cover.');
    for (const line of lines.access) console.log(line);
  }
  if (stops.schema) {
    console.log('');
    printWarning('The install would stop here: it renames or retypes stored fields without carrying their values.');
    for (const line of lines.schema) console.log(line);
  }
}
