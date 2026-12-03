// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The hosted half of the upgrade stop (epic cloud#3652 Q3 「默认拒绝，需显式映射（推荐）」, #30887):
 * what `os package publish --install` and the ObjectOS Cloud target of
 * `os deploy` do with the control plane's schema upgrade refusal.
 *
 * ## The door, as cloud serves it
 *
 * A version POST with `install_env_id` (`POST /api/v1/cloud/packages/:id/versions`)
 * authorizes the install before any write. When the platform's verdict
 * (`schemaUpgradeVerdict`, `@objectstack/metadata-core`) lists a finding — an
 * undeclared suspected rename, a `needs_confirm` / `destructive` type change,
 * or an installed version the control plane cannot read — it answers 409
 * `SCHEMA_UPGRADE_CONFIRMATION_REQUIRED` with `details.findings` and
 * `details.findingSet`, and stores no version row. The same POST carrying the
 * token as {@link CONFIRM_UPGRADE_BODY_KEY} installs. A plan with no finding
 * (additions, declared renames) installs with no question.
 *
 * The refusal carries the verdict's findings, not the whole plan, and the
 * control plane previews only a version it already stores, so a version this
 * command is about to publish has no hosted plan to print first. What is
 * printed here is what the refusal carries, through the shared printer
 * (`utils/upgrade-plan.ts`), so the hosted and the self-hosted stop read the
 * same.
 */

import { printError } from './format.js';
import { readSchemaUpgradeRefusal, renderSchemaUpgradeRefusal, type SchemaUpgradeRefusal } from './upgrade-plan.js';

/**
 * The key the hosted install doors read the confirmation from
 * (`readSchemaUpgradeConfirmation` in cloud's `package-install/install.ts`).
 * Its value is the refusal's finding-set token, never `true`.
 */
export const CONFIRM_UPGRADE_BODY_KEY = 'confirm_schema_upgrade';

/** A refused version POST, as `os deploy` reads it after the embedded publish stopped. */
export interface PublishRefusal {
  status: number;
  code: string | null;
  message: string;
  details: unknown;
  /** Set when the refusal is the Q3 stop: its findings and the token that confirms exactly them. */
  schemaUpgrade: SchemaUpgradeRefusal | undefined;
}

/** Read a non-2xx version POST answer into a {@link PublishRefusal}. */
export function readPublishRefusal(answer: { status: number; body: any; error?: string }): PublishRefusal {
  const error = answer.body?.error;
  return {
    status: answer.status,
    code: typeof error?.code === 'string' ? error.code : null,
    message: answer.error ?? (typeof error?.message === 'string' ? error.message : ''),
    details: error?.details ?? null,
    schemaUpgrade: readSchemaUpgradeRefusal(answer.body),
  };
}

/**
 * Print the Q3 stop: every finding, then both ways forward — declare the
 * rename on the new field (`renamedFrom`, epic ruling D3: the mapping lives in
 * the package) and publish again, or confirm exactly these findings with
 * `retry --confirm-upgrade <token>`. Says nothing was published, which the
 * door guarantees (a refused install stores no version).
 */
export function printPublishSchemaUpgradeStop(refusal: SchemaUpgradeRefusal, retry: string): void {
  const { headline, lines } = renderSchemaUpgradeRefusal(refusal, retry, 'the control plane');
  printError(`${headline}. Nothing was published or installed.`);
  for (const line of lines) console.log(line);
}

/** One argv word as a shell reads it back: quoted only when it has to be. */
function shellWord(word: string): string {
  return /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`;
}

/**
 * The command a person re-runs to confirm: `prefix` and the argv this run
 * was given, without any `--confirm-upgrade` it already carried (the stale
 * token is replaced, never repeated).
 */
export function retryCommandOf(prefix: string, argv: readonly string[]): string {
  const kept: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--confirm-upgrade') { i++; continue; }
    if (argv[i].startsWith('--confirm-upgrade=')) continue;
    kept.push(shellWord(argv[i]));
  }
  return [prefix, ...kept].join(' ');
}
