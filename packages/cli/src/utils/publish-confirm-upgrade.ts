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
 * The refusal carries the verdict's findings, not the whole plan. Where the
 * control plane offers a dry run of the install (cloud#5409), the plan is read
 * and printed first and the stop is read off it (`utils/publish-dry-run.ts`);
 * where it does not, what is printed is what the refusal carries. Both go
 * through the shared printer (`utils/upgrade-plan.ts`), so the hosted and the
 * self-hosted stop read the same.
 */

import { printError } from './format.js';
import { readSchemaUpgradeRefusal, renderSchemaUpgradeRefusal, shellWord, type SchemaUpgradeRefusal } from './upgrade-plan.js';

export { withFlagsBeforeTail } from './upgrade-plan.js';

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

/** What the retry builder needs to know of one oclif flag: whether it takes a value, its short form. */
export interface RetryFlagSpec {
  type: 'option' | 'boolean';
  char?: string;
  allowNo?: boolean;
}

/**
 * The flags `os package publish`'s printed retry keeps: every flag that
 * selects what is published and where, and none that carries a credential.
 * An allowlist, not a denylist: `--token` / `-t` is not on it, `--confirm-upgrade`
 * is not on it (the stale token is replaced, never repeated), and a flag added
 * to the command later stays out of the printed line until it is named here.
 */
export const PUBLISH_RETRY_FLAGS: ReadonlySet<string> = new Set([
  'server', 'manifest-id', 'version', 'display-name', 'description', 'category', 'visibility', 'org', 'env',
  'install', 'seed-sample-data', 'pre-release', 'submit', 'auto-approve', 'readme', 'readme-file', 'icon-url',
  'icon-file', 'homepage-url', 'license', 'note', 'timeout',
]);

/**
 * The command a person re-runs to confirm: `prefix`, the positionals this run
 * was given, the flags of `keep` exactly as they were typed, then `append`.
 * Every other flag is dropped with its value — `flags` says which ones take
 * a value, so a dropped `--token KEY` never leaves `KEY` behind as a
 * positional. A credential is never printed: it is not on any keep list, so
 * whoever re-runs the line passes the key again (the flag, `OS_CLOUD_API_KEY`
 * or `os cloud login`).
 */
export function retryCommandOf(
  prefix: string,
  argv: readonly string[],
  flags: Readonly<Record<string, RetryFlagSpec>>,
  keep: ReadonlySet<string>,
  append: readonly string[] = [],
): string {
  const byChar = new Map<string, string>();
  for (const [name, spec] of Object.entries(flags)) if (spec.char) byChar.set(spec.char, name);
  const kept: string[] = [];
  let tail: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const word = argv[i];
    if (word === '--') {
      tail = argv.slice(i).map(shellWord);
      break;
    }
    if (!word.startsWith('-') || word === '-') {
      kept.push(shellWord(word));
      continue;
    }
    // `--name`, `--name=value`, `--no-name`, `-c`, `-c value`, `-c=value`, `-cvalue`.
    let name: string | undefined;
    let inline: string | undefined;
    if (word.startsWith('--')) {
      const eq = word.indexOf('=');
      name = eq === -1 ? word.slice(2) : word.slice(2, eq);
      if (eq !== -1) inline = word.slice(eq + 1);
      if (!flags[name] && name.startsWith('no-') && flags[name.slice(3)]?.allowNo) name = name.slice(3);
    } else {
      name = byChar.get(word[1]);
      const rest = word.slice(2);
      if (rest) inline = rest.startsWith('=') ? rest.slice(1) : rest;
    }
    const spec = name ? flags[name] : undefined;
    const words = [word];
    if (spec?.type === 'option' && inline === undefined && i + 1 < argv.length) words.push(argv[++i]);
    if (name && spec && keep.has(name)) kept.push(...words.map(shellWord));
  }
  // `append` goes before a `--` tail: after it, `--env X` would parse as positionals.
  return [prefix, ...kept, ...append.map(shellWord), ...tail].join(' ');
}
