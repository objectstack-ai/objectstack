// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';

import type { BodyContext } from '../data/body-context';
import { handlerScriptMemoryMb, openHandlerFunction, refuseHandlerFunctionContradictions } from '../data/handler-function';
import { HookBodyCapability, ScriptBodySchema } from '../data/hook-body.zod';
import {
  identityAssignmentBodyWriteRefusal,
  identityAssignmentWritesNamedIn,
} from '../identity/identity-assignment-body-writes';
import { ROUTER_ADDRESSABLE_NAME_MESSAGE, ROUTER_ADDRESSABLE_NAME_PATTERN } from '../kernel/address-grammar';
import { lazySchema } from '../shared/lazy-schema';
import { bannedKeys, requiredOneOf } from '../shared/refinement-projection';
import { strictObject } from '../shared/strict-object';

/**
 * Upgrade scripts: code a package ships to correct the rows an earlier version
 * of it wrote. The platform runs each one after an upgrade, once per
 * organization, one batch at a time. The design is
 * `docs/design/48137-upgrade-scripts.md`.
 *
 * Not a metadata type: nobody lists, overlays or edits one in an environment.
 * It is a key of the package, and its code has the shape of a job's: a
 * `handler` function that `os build` bundles into a sandboxed `body`.
 */

/**
 * The first platform release that runs upgrade scripts. `os build` states it in
 * the package's `engines.platform`, so that a release which reads that range
 * refuses an older platform with both versions. Releases up to 19.1 do not read
 * it. The number is in every artifact built since, so it must be true when it
 * ships: a test of `@objectstack/cloud-connection` holds it to the release that
 * gets the runner.
 */
export const UPGRADE_SCRIPTS_PLATFORM_RELEASE = '19.2.0';

/** The longest time one batch may state. A longer one belongs in two batches. */
export const UPGRADE_SCRIPT_MAX_TIMEOUT_MS = 300_000;

/**
 * What an upgrade script may be granted. Three tokens of the sandbox are missing
 * on purpose: a repeated batch would send a message twice (`email.send`,
 * `notification.send`) or
 * write a timeline line on every row once more (`activity.append`).
 */
export const UPGRADE_SCRIPT_CAPABILITIES = ['api.read', 'api.write', 'api.transaction', 'crypto.uuid', 'log'] as const;

const capabilityRefusal = (token: unknown): string =>
  `An upgrade script cannot be granted '${String(token)}' (it can have ${UPGRADE_SCRIPT_CAPABILITIES.join(', ')}). `
  + (token === 'email.send' || token === 'notification.send' || token === 'activity.append'
    ? 'A batch that is repeated after an interruption would do it a second time, and nothing takes it back.'
    : 'Remove it.');

/** A release as `x.y.z`, with no prerelease: a script belongs to the release, whichever build of it comes first. */
const RELEASE_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

const BODY_TIMEOUT_REFUSED =
  '`timeoutMs` in the `body` of an upgrade script is refused: the limit of one batch is the script\'s own `timeoutMs`.';

const RUNS_NOTHING =
  'An upgrade script needs its code: give `handler` a function that a file in `logic/` exports, with `capabilities` '
  + 'beside it. `os build` writes the `body`.';

function refuseUngrantableCapabilities(
  script: { body?: { capabilities?: readonly string[]; source?: unknown }; capabilities?: readonly string[] },
  ctx: z.core.$RefinementCtx,
): void {
  const judge = (tokens: readonly string[] | undefined, path: (string | number)[]): void => {
    tokens?.forEach((token, i) => {
      if ((UPGRADE_SCRIPT_CAPABILITIES as readonly string[]).includes(token)) return;
      ctx.addIssue({ code: 'custom', path: [...path, i], message: capabilityRefusal(token) });
    });
  };
  judge(script.capabilities, ['capabilities']);
  judge(script.body?.capabilities, ['body', 'capabilities']);
  if (typeof script.body?.source !== 'string') return;
  for (const object of identityAssignmentWritesNamedIn(script.body.source)) {
    ctx.addIssue({
      code: 'custom', path: ['body', 'source'], message: identityAssignmentBodyWriteRefusal(object, 'upgrade script'),
    });
  }
}

export const UpgradeScriptSchema = lazySchema(() => strictObject({
  surface: 'this upgrade script',
  history: 'Declared closed from its first day: an unrecognized key is refused, never dropped.',
  aliases: {
    id: 'name', since: 'version', release: 'version', toVersion: 'version', object: 'objects', writes: 'objects',
    fn: 'handler', function: 'handler', run: 'handler', timeout: 'timeoutMs', memory: 'memoryMb',
  },
}, {
  name: z.string().regex(ROUTER_ADDRESSABLE_NAME_PATTERN, { message: ROUTER_ADDRESSABLE_NAME_MESSAGE }).describe(
    'Name of the script (snake_case), unique in the package for ever. The record of what has run is kept under it: a '
    + 'script that has finished is never run again, whatever its text says later, so new work gets a new name.',
  ),
  version: z.string().regex(RELEASE_PATTERN, {
    message: 'The release that brings this script, as x.y.z, for example 7.3.0. A prerelease of it counts as the release.',
  }).describe(
    'The release of the package that brings the script, as x.y.z. Scripts run oldest version first, then in the order '
    + 'they are declared. Not above the version of the package. A script stays in the package after its release, for the '
    + 'customers who skip versions.',
  ),
  description: z.string().trim().min(1).describe(
    'One sentence on what the script changes, for the administrator who decides on the upgrade.',
  ),
  objects: z.array(z.string().min(1)).min(1).describe(
    'The objects the script writes. They are shown before the upgrade, and a write to any other object fails the batch. '
    + 'Each is an object this package declares or extends, and never a platform object, even one it extends. What the script only reads is not listed.',
  ),
  /**
   * The code, as on a job. A function has no JSON form, so the key publishes as
   * an open value, as an action's does; the check below refuses one that is not
   * a function, and a built package carries `body` instead.
   */
  handler: openHandlerFunction.optional().describe(
    'The code of one batch: a function that a file in `logic/` exports, with `capabilities` beside it. `os build` '
    + 'bundles it with its imports into `body` and fails when it cannot. It is called as `(ctx)`. `ctx.cursor` is `null` '
    + 'in the first batch and then what the batch before returned. It returns `{ cursor, done, skipped? }`, and is '
    + 'called again until `done` is true. The cursor is JSON of at most 2 KB, and differs from the one before while '
    + '`done` is false. Write it so that a batch that runs twice does no harm.',
  ),
  capabilities: z.array(HookBodyCapability).optional().describe(
    `What the function in \`handler\` may use (${UPGRADE_SCRIPT_CAPABILITIES.join(', ')}; \`[]\` when it uses nothing). `
    + 'Required beside a function, refused without one.',
  ),
  memoryMb: handlerScriptMemoryMb,
  timeoutMs: z.number().int().positive().max(UPGRADE_SCRIPT_MAX_TIMEOUT_MS).optional().describe(
    'Time limit of ONE batch in milliseconds, at most 300000. When absent, the limits of a job\'s body hold. The whole '
    + 'run has no limit: it is as many batches as it takes.',
  ),
  body: ScriptBodySchema.refine(bannedKeys(['timeoutMs']), {
    message: BODY_TIMEOUT_REFUSED,
    path: ['timeoutMs'],
  }).optional().describe(
    'The sandboxed script, as `os build` writes it from `handler`: the shape of a job\'s `body`. It runs as the system '
    + 'in one organization, with no hook, flow or webhook of the app started by its writes.',
  ),
}).refine(requiredOneOf(['body', 'handler']), { message: RUNS_NOTHING, path: ['handler'] })
  .superRefine(refuseUngrantableCapabilities)
  .superRefine(refuseHandlerFunctionContradictions('upgrade script')));

export type UpgradeScript = z.input<typeof UpgradeScriptSchema>;
/** Post-parse shape of {@link UpgradeScript} (ADR-0122). */
export type UpgradeScriptParsed = z.infer<typeof UpgradeScriptSchema>;

/** Where the batch before ended: any JSON value, at most 2 KB. */
export type UpgradeScriptCursor = string | number | boolean | null | { readonly [key: string]: UpgradeScriptCursor } | readonly UpgradeScriptCursor[];

/** `ctx` of an upgrade script's body, for one batch in one organization. */
export interface UpgradeScriptContext<C extends UpgradeScriptCursor = any> extends Omit<BodyContext, 'activity' | 'notification' | 'workCalendar'> {
  /** What the batch before returned as `cursor`; `null` in the first one. */
  readonly cursor: C | null;
}

/** What one batch answers. */
export interface UpgradeScriptBatch {
  /** Where the next batch goes on. It moves with every batch that is not the last. */
  cursor: UpgradeScriptCursor;
  /** Whether nothing is left to do. */
  done: boolean;
  /** Rows the batch looked at and left. The platform counts the changed ones itself. */
  skipped?: number;
}

/**
 * Type-safe factory for one upgrade script.
 *
 * @example
 * ```ts
 * export const fillInvoiceOwner = defineUpgradeScript({
 *   name: 'fill_invoice_owner',
 *   version: '7.3.0',
 *   description: 'Gives an invoice without an owner the owner of its order.',
 *   objects: ['crm_invoice'],
 *   // A function that `src/logic/fill-invoice-owner.ts` exports.
 *   handler: fillOwnersOfInvoices,
 *   capabilities: ['api.read', 'api.write'],
 * });
 * ```
 */
export function defineUpgradeScript(config: z.input<typeof UpgradeScriptSchema>): UpgradeScriptParsed {
  return UpgradeScriptSchema.parse(config);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The numeric core of a version, its prerelease and build left out; `undefined` for one that is none. */
function releaseCore(version: unknown): [number, number, number] | undefined {
  const match = typeof version === 'string' ? /^(\d+)\.(\d+)\.(\d+)(?:[-+]|$)/.exec(version) : null;
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : undefined;
}

/**
 * The objects a package body declares or extends; a platform object is never its
 * own. `sys_` alone, not `hasPlatformObjectPrefix`: that one also holds `ai_` and
 * `cloud_`, which a package may have as its own namespace.
 */
function ownObjectsOf(body: Record<string, unknown>): ReadonlySet<unknown> {
  const names = (collection: unknown, key: string): unknown[] =>
    (Array.isArray(collection) ? collection.map((entry: unknown) => (isRecord(entry) ? entry[key] : undefined)) : []);
  return new Set([...names(body.objects, 'name'), ...names(body.objectExtensions, 'extend')]
    .filter((name) => typeof name === 'string' && !name.startsWith('sys_')));
}

/**
 * Refuse a script that does not fit the package that carries it: a `version`
 * above the package's own, which would never run there, and an entry of
 * `objects` the package neither declares nor extends. Judged per package: a
 * stack of several packages repeats their scripts at its top level, where no
 * one version is theirs.
 */
export function refuseUpgradeScriptUnfitForPackage(
  config: { manifest?: unknown; upgradeScripts?: unknown; packages?: unknown },
  ctx: z.core.$RefinementCtx,
): void {
  const judge = (body: Record<string, unknown>, version: unknown, path: (string | number)[]): void => {
    const own = releaseCore(version);
    if (!own || !Array.isArray(body.upgradeScripts)) return;
    const ownObjects = ownObjectsOf(body);
    body.upgradeScripts.forEach((script: unknown, i) => {
      if (!isRecord(script)) return;
      (Array.isArray(script.objects) ? script.objects : []).forEach((object: unknown, j) => {
        if (ownObjects.has(object)) return;
        ctx.addIssue({
          code: 'custom',
          path: [...path, i, 'objects', j],
          message: typeof object === 'string' && object.startsWith('sys_')
            ? `Upgrade script '${String(script.name)}' lists '${object}', a platform object. A script does not write one, `
              + 'even where the package extends it. Take it out of `objects`, and the write out of the script.'
            : `Upgrade script '${String(script.name)}' lists '${String(object)}', which this package neither declares nor `
              + 'extends. Correct the name, put the script in the package that declares the object, or keep an object an '
              + 'older script writes declared.',
        });
      });
      const at = releaseCore(script.version);
      if (!at || (at[0] - own[0] || at[1] - own[1] || at[2] - own[2]) <= 0) return;
      ctx.addIssue({
        code: 'custom',
        path: [...path, i, 'version'],
        message: `Upgrade script '${String(script.name)}' belongs to release `
          + `${String(script.version)}, and this package is version ${String(version)}. Raise `
          + '`manifest.version`, or state the release that brings the script.',
      });
    });
  };
  const packages = Array.isArray(config.packages) ? config.packages : [];
  if (packages.length === 0) {
    judge(config, isRecord(config.manifest) ? config.manifest.version : undefined, ['upgradeScripts']);
  }
  packages.forEach((entry: unknown, i) => {
    const body = isRecord(entry) ? entry.manifest : undefined;
    if (isRecord(body)) judge(body, body.version, ['packages', i, 'manifest', 'upgradeScripts']);
  });
}
