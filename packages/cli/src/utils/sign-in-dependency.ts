// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { stackSuppliesAuthPlugin } from '@objectstack/core';

/**
 * A host plugin that depends on the sign-in plugin, on a boot that runs no
 * sign-in.
 *
 * `os serve` mounts `AuthPlugin` around a stack that brings none, so a plugin
 * whose `dependencies` name it boots there. A declaration boot
 * (`./schema-migration-plugins.ts`) mounts the plugin's objects alone
 * (`createIdentityObjectsPlugin()`), under that plugin's own name, and the
 * kernel then refused to order the dependent: "Dependency
 * 'com.objectstack.auth' not found".
 *
 * Two questions, answered apart:
 *
 *  - **The name.** A dependency on `com.objectstack.auth` is an order: my
 *    `init()` runs after that plugin's. {@link meetSignInDependency} composes a
 *    plugin of that name that does nothing, ordered after the identity objects
 *    where this boot declares them, so the order holds.
 *  - **The service.** Nothing registers `auth` here, and the stand-in does not
 *    pretend to. A plugin whose `init()` asks for it is told so in one sentence
 *    ({@link SignInNotRunError}), in place of the kernel's words about plugin
 *    order, which are wrong here: no order would supply it.
 */

/** `AuthPlugin`'s kernel plugin name, and the name of the service it registers. */
export const SIGN_IN_PLUGIN_NAME = 'com.objectstack.auth';
const SIGN_IN_SERVICE = 'auth';
/** The kernel plugin name of `createIdentityObjectsPlugin()` (`@objectstack/plugin-auth`). */
const IDENTITY_OBJECTS_PLUGIN_NAME = 'com.objectstack.auth.identity-objects';

/** What a declaration boot does about sign-in. One per boot, read while its plugins load. */
export interface SignInOnThisBoot {
  /** `false` once it is known that no plugin of this boot runs sign-in. */
  runs: boolean;
  /** Set by a caller that names a plugin it had to leave out, instead of ending the boot. */
  leaveOut: ((line: string) => void) | null;
}

export class SignInNotRunError extends Error {
  constructor(readonly plugin: string, options?: ErrorOptions) {
    super(
      `Plugin '${plugin}' needs the '${SIGN_IN_SERVICE}' service while it loads, and this command does not run sign-in: `
      + 'it loads the plugins only to read what they declare. Use the service in start(), or let init() finish '
      + 'without it, then run again.',
      options,
    );
    this.name = 'SignInNotRunError';
  }
}

interface Context { getService(name: string, ...rest: unknown[]): unknown }

/** The context's `getService`, with a missing `auth` service answered by {@link SignInNotRunError}. */
export function signInAwareGetService(ctx: object, plugin: string): Context['getService'] {
  return (name, ...rest) => {
    try {
      return Reflect.apply((ctx as Context).getService, ctx, [name, ...rest]);
    } catch (error) {
      // Registered as a factory: it is there, and the caller used the wrong accessor.
      if (name !== SIGN_IN_SERVICE || /is async/.test(String((error as Error)?.message))) throw error;
      throw new SignInNotRunError(plugin, { cause: error });
    }
  };
}

/** The plugin's `requiresServices` without `auth`: {@link initWithoutSignIn} answers for that one. */
export function requiredServicesWithoutSignIn(required: unknown): unknown {
  return Array.isArray(required) ? required.filter((service) => service !== SIGN_IN_SERVICE) : required;
}

/**
 * Run a host plugin's `init()` on a boot that runs no sign-in. One that needs
 * the `auth` service ends the boot with {@link SignInNotRunError}, or is left
 * out and named where the caller asked for that.
 */
export async function initWithoutSignIn(
  plugin: { requiresServices?: unknown },
  name: string,
  signIn: SignInOnThisBoot,
  ctx: object,
  init: () => unknown,
): Promise<unknown> {
  try {
    if (Array.isArray(plugin.requiresServices) && plugin.requiresServices.includes(SIGN_IN_SERVICE)) {
      signInAwareGetService(ctx, name)(SIGN_IN_SERVICE);
    }
    return await init();
  } catch (error) {
    if (signIn.leaveOut === null || !needsSignIn(error)) throw error;
    signIn.leaveOut(
      `Plugin '${name}': its init() needs the '${SIGN_IN_SERVICE}' service, and this command does not run sign-in, so the `
      + 'plugin did not finish loading.',
    );
    return undefined;
  }
}

/** The error, or one it was thrown for (a plugin that wraps what it catches). */
function needsSignIn(error: unknown): boolean {
  for (let at: unknown = error, depth = 0; at instanceof Error && depth < 5; at = at.cause, depth++) {
    if (at instanceof SignInNotRunError) return true;
  }
  return false;
}

const nameOf = (plugin: unknown): unknown => (plugin as { name?: unknown } | null | undefined)?.name;

/**
 * Compose the stand-in that answers for the sign-in plugin's NAME, when a
 * composed plugin depends on it and nothing here supplies it. Returns the note
 * for the composition, or `null` when nothing was needed.
 *
 * The stand-in declares no object. Where the caller asked for the served
 * platform the identity objects are composed beside it; a caller that did not
 * ask may run its schema changes at boot, and would create their tables.
 */
export function meetSignInDependency(plugins: unknown[], basePlugins: readonly unknown[]): string | null {
  const dependents = plugins.filter((plugin) => {
    const needs = (plugin as { dependencies?: unknown } | null | undefined)?.dependencies;
    return Array.isArray(needs) && needs.includes(SIGN_IN_PLUGIN_NAME);
  });
  if (dependents.length === 0 || stackSuppliesAuthPlugin([...basePlugins, ...plugins])) return null;
  const identity = plugins.find((plugin) => nameOf(plugin) === IDENTITY_OBJECTS_PLUGIN_NAME) as
    | { optionalDependencies?: string[] }
    | undefined;
  if (identity?.optionalDependencies) {
    // It is ordered after `AuthPlugin` where both are mounted. Here the stand-in
    // is ordered after it, and both edges would be a cycle.
    identity.optionalDependencies = identity.optionalDependencies.filter((name) => name !== SIGN_IN_PLUGIN_NAME);
  }
  plugins.push({
    name: SIGN_IN_PLUGIN_NAME,
    version: '0.0.0',
    type: 'standard',
    dependencies: identity ? [IDENTITY_OBJECTS_PLUGIN_NAME] : [],
    async init(): Promise<void> { /* Declares nothing, registers nothing: see the module header. */ },
    async start(): Promise<void> { /* No sign-in runs here. */ },
  });
  return (
    `${dependents.map((plugin) => `'${String(nameOf(plugin))}'`).join(', ')} depend(s) on the sign-in plugin `
    + `('${SIGN_IN_PLUGIN_NAME}'), which \`os serve\` mounts. This boot runs no sign-in: it answers for that plugin's `
    + `name only, and registers no '${SIGN_IN_SERVICE}' service.`
  );
}
