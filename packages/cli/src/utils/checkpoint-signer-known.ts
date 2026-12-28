// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Whether a declaration boot that holds no checkpoint signer can say that the
 * host registers none, for `os audit verify` (ADR-0154 D11).
 *
 * The boot composes the host's plugins for their declarations, so an empty
 * `audit.checkpointSigner` slot can also mean that the plugin that fills it did
 * not run here. Each case that can be told is a line of the answer:
 *
 *  - a plugin left out of the boot (`notComposed`): one that could not be
 *    composed or was refused, and an installed one that is disabled or waits
 *    for its uninstall;
 *  - a composed plugin that declares the slot in `providesServices` (ADR-0116)
 *    and registered nothing: it does so later than `init()`;
 *  - a plugin whose `init()` asked for a hook on a phase after the declarations
 *    (`kernel:bootstrapped`, `kernel:listening`), which this boot holds back.
 *
 * The platform's own plugins are outside the third case, `AppPlugin` included:
 * several register such a hook on every host, and the one of them that brings a
 * signer registers it in `init()` and declares it, which the second case reads.
 *
 * That a plugin has a `start()` is no case of its own: almost every plugin has
 * one. A plugin that registers the signer declares the slot, wherever it does so.
 *
 * What a boot cannot tell the operator can: `--expect-signer` states it, and
 * {@link signerOfRun} holds the run to the statement.
 */

import { AUDIT_CHECKPOINT_SIGNER_SERVICE } from '@objectstack/spec/contracts';
import type { SchemaMigrationComposition } from './schema-migration-plugins.js';

/** The namespace of the plugins this platform ships. */
const PLATFORM_PLUGIN_PREFIX = 'com.objectstack.';

type Composed = Pick<SchemaMigrationComposition, 'plugins' | 'notComposed'> & {
  lifecycle?: Pick<NonNullable<SchemaMigrationComposition['lifecycle']>, 'withheldHooks'>;
};

/** One line per plugin that may register the signer on the served host; empty when the slot is known to be empty there. */
export function mayRegisterCheckpointSigner({ plugins, notComposed, lifecycle }: Composed): string[] {
  const lines = [...(notComposed ?? [])];
  const byName = new Map<string, unknown>();
  for (const plugin of plugins) {
    const { name, providesServices } = plugin as { name?: unknown; providesServices?: unknown };
    byName.set(String(name), plugin);
    if (Array.isArray(providesServices) && providesServices.includes(AUDIT_CHECKPOINT_SIGNER_SERVICE)) {
      lines.push(`Plugin '${String(name)}': it declares that service, and its init() did not register it.`);
    }
  }
  for (const { plugin, phase } of lifecycle?.withheldHooks ?? []) {
    if (plugin.startsWith(PLATFORM_PLUGIN_PREFIX) || (byName.get(plugin) as object | undefined)?.constructor?.name === 'AppPlugin') continue;
    lines.push(`Plugin '${plugin}': its init() registers a '${phase}' hook, and this run does not reach that phase.`);
  }
  return lines;
}

/** The values of `os audit verify --expect-signer`, which are the values of the report's `signer`. */
export const EXPECTED_SIGNERS = ['local', 'registered'] as const;
export type AuditSigner = (typeof EXPECTED_SIGNERS)[number];

/** What the choice of the signer is read from. */
export interface SignerFacts {
  /** The operator's `--expect-signer`, when given. */
  expected: AuditSigner | undefined;
  /** Whether this run holds a registered checkpoint signer. */
  registered: boolean;
  /** Whether the database holds anything signed. */
  signedStored: boolean;
  /** {@link mayRegisterCheckpointSigner}'s answer for this run. */
  mayRegister: readonly string[];
}

/** Who a run judges the ledger with, or why it gives no verdict. */
export type SignerOfRun =
  | { signer: AuditSigner; /** Set when the local key was assumed: neither registered nor stated. */ note: string | null }
  | { error: 'signer_unknown' | 'signer_registered'; message: string; mayRegister: readonly string[] };

const HOW_TO_LOAD =
  'list the AI plugin that `os serve` adds in `plugins` of the config, enable an installed plugin that is disabled, and ' +
  'register a checkpoint signer in `init()`';

/**
 * Who this run judges the ledger with. A registered signer is the one asked,
 * unless the operator stated that there is none. With none registered the local
 * key is used when the operator stated it, or when no plugin may register one
 * (the report then says that the key was assumed). ⛔ Never the local key where
 * `registered` was stated, whatever is stored.
 */
export function signerOfRun({ expected, registered, signedStored, mayRegister }: SignerFacts): SignerOfRun {
  const slot = AUDIT_CHECKPOINT_SIGNER_SERVICE;
  if (registered) {
    if (expected !== 'local') return { signer: 'registered', note: null };
    return {
      error: 'signer_registered',
      message:
        `Not checked: --expect-signer local states that this deployment has no checkpoint signer of its own, and one ('${slot}') ` +
        'is registered in this run. No verdict is given. If this deployment seals with it, run again with --expect-signer ' +
        'registered. If it does not, take the plugin that registers it out of the deployment.',
      mayRegister: [],
    };
  }
  const listed = mayRegister.map((line) => `  - ${line}`).join('\n');
  if (expected === 'registered') {
    return {
      error: 'signer_unknown',
      message:
        `Not checked: the signer is not known. --expect-signer registered states that a registered checkpoint signer ('${slot}') ` +
        'signs for this deployment, and none is registered in this run, so no verdict is given under the local key, neither a ' +
        `pass nor a failure.\n${mayRegister.length > 0 ? `Plugin(s) that may register it:\n${listed}\n` : ''}` +
        `Make the plugin that registers it loadable here and run again: ${HOW_TO_LOAD}. Run the command with the config, the ` +
        'OS_HOME and the environment of the deployment. If this deployment has no signer of its own, run it with --expect-signer local.',
      mayRegister,
    };
  }
  if (expected === undefined && signedStored && mayRegister.length > 0) {
    return {
      error: 'signer_unknown',
      message:
        `Not checked: the signer is not known. No checkpoint signer ('${slot}') is registered in this run, and ` +
        `${mayRegister.length} plugin(s) of this deployment may register one that this run does not hold, so no verdict is given ` +
        `under the local key, neither a pass nor a failure.\n${listed}\n` +
        'State the signer and run again. If this deployment has no signer of its own, run with --expect-signer local: the check ' +
        'then uses the local key, and these plugins stay as they are. If one of them registers the signer, make it loadable ' +
        `here (${HOW_TO_LOAD}) and run with --expect-signer registered.`,
      mayRegister,
    };
  }
  return {
    signer: 'local',
    note: expected === undefined && signedStored
      ? "The signer was not stated: checked with this deployment's local key; if a plugin of yours registers a signer, run with " +
        '--expect-signer registered, and if none does, with --expect-signer local'
      : null,
  };
}
