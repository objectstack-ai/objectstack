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
