// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The sharing floor: a kernel that composes SecurityPlugin boots only with an
 * enforcing record-sharing service.
 *
 * Record-level reads are scoped by the record-sharing service
 * (`@objectstack/plugin-sharing`) and the engine middleware it installs; this
 * plugin decides which objects and operations a principal may use, and the
 * sharing service decides which rows. So a kernel that admits members through
 * this plugin boots only with that middleware installed, whatever objects it
 * registers at boot: objects can still be registered after the boot (a package
 * install, a manifest registered on a later request), and the rows of every
 * one of them are scoped by the same middleware. Otherwise the boot is refused,
 * naming the fix. SecurityPlugin does not mount the sharing service itself:
 * the two packages stay independent, and the composition says so out loud.
 *
 * ## What it judges, and where
 *
 * - **Per kernel.** The question is asked of the kernel this plugin is mounted
 *   on, about the `sharing` service that kernel registers. A host that runs
 *   several kernels (one per environment) has each one judged on its own
 *   composition; a sharing service on another kernel in the same process does
 *   not count.
 * - **At `kernel:bootstrapped`.** The sharing service and its middleware are
 *   installed from a `kernel:ready` handler, whose order against this plugin's
 *   is not declared; by `kernel:bootstrapped` every `kernel:ready` handler has
 *   settled, so "not installed" is final (AGENTS.md, startup registry reads).
 *   A throw there fails `bootstrap()` on both kernels, before
 *   `kernel:listening` opens any socket.
 * - **Only on a kernel that starts this plugin.** A boot that composes it for
 *   its declarations alone (`os migrate`, which suppresses `start()`) serves no
 *   member and is not judged by the floor (the boot-phase-hook refusal below
 *   is asked in `init()`, so it holds for that boot too).
 * - **Never on a kernel that withholds its boot-phase hooks.** Such a kernel
 *   (`ObjectKernelConfig.bootPhaseHooks: false`) fires neither `kernel:ready`,
 *   where the sharing service installs its middleware, nor
 *   `kernel:bootstrapped`, where this floor judges. So this plugin refuses
 *   such a kernel ({@link refuseWithheldBootPhaseHooks}): a kernel that
 *   composes SecurityPlugin boots only if it dispatches its boot-phase hooks.
 *   The kernel's own `dispatchesBootPhaseHooks()` is asked at the head of
 *   `init()`, where a throw fails the boot whatever the kernel's other
 *   options are (`rollbackOnFailure: false` softens only a `start()` failure);
 *   the option is fixed at construction, so the answer cannot change later.
 * - **Not on the objects.** No object registry is read: the rule holds for a
 *   kernel that registers no object at all, and an engine whose registry
 *   cannot be read is judged by the same one question.
 *
 * ## What "enforcing" means
 *
 * A `sharing` service whose engine middleware is installed: plugin-sharing
 * sets `byIdWriteGateInstalled` on its service in the same step that registers
 * the middleware (one middleware serves the read filter and the by-id write
 * gate). A service registered without it (an engine with no middleware API)
 * does not count. There is no switch that turns either check off.
 */

import type { PluginContext } from '@objectstack/core';

/** Is `service` a record-sharing service whose engine middleware is installed? */
export function isEnforcingSharingService(service: unknown): boolean {
  return Boolean(service) && (service as { byIdWriteGateInstalled?: unknown }).byIdWriteGateInstalled === true;
}

/**
 * The boot refusal for a kernel that composes SecurityPlugin without an
 * enforcing record-sharing service.
 */
export class SecurityWithoutSharingError extends Error {
  constructor() {
    super(
      'SecurityPlugin cannot boot: a kernel that composes SecurityPlugin boots only with an enforcing '
        + 'record-sharing service, and this kernel has none. Mount SharingServicePlugin from '
        + '@objectstack/plugin-sharing on this kernel '
        + "(under `os serve --preset minimal`, list 'sharing' in `requires`). "
        + 'On a host that runs one kernel per environment, mount it on every kernel that composes SecurityPlugin.',
    );
    this.name = 'SecurityWithoutSharingError';
  }
}

/**
 * Run from a `kernel:bootstrapped` handler (see the module header): throws
 * {@link SecurityWithoutSharingError} when this kernel has no enforcing
 * `sharing` service.
 */
export function refuseSecurityWithoutSharing(ctx: PluginContext): void {
  let sharing: unknown;
  try {
    sharing = ctx.getService('sharing');
  } catch {
    sharing = undefined;
  }
  if (isEnforcingSharingService(sharing)) return;
  throw new SecurityWithoutSharingError();
}

/**
 * The boot refusal for a kernel that composes SecurityPlugin and does not
 * dispatch its boot-phase hooks.
 */
export class SecurityWithoutBootPhaseHooksError extends Error {
  constructor() {
    super(
      'SecurityPlugin cannot boot: a kernel that composes SecurityPlugin boots only if it dispatches its '
        + 'boot-phase hooks (kernel:ready, kernel:bootstrapped), and this kernel withholds them. The '
        + 'record-sharing service installs in those hooks and the sharing floor is judged there. Remove '
        + '`bootPhaseHooks: false` from this kernel\'s configuration, or do not compose SecurityPlugin on it.',
    );
    this.name = 'SecurityWithoutBootPhaseHooksError';
  }
}

/**
 * Run at the head of SecurityPlugin's `init()`: throws
 * {@link SecurityWithoutBootPhaseHooksError} when the kernel this plugin runs
 * on does not answer `true` from `dispatchesBootPhaseHooks()` (an answer of
 * `false`, or a kernel with no such reader). Every kernel the platform ships
 * carries the reader. A context with no kernel to ask (a test double whose
 * `getKernel` is absent or answers nothing) is not judged.
 */
export function refuseWithheldBootPhaseHooks(ctx: PluginContext): void {
  if (typeof (ctx as { getKernel?: unknown }).getKernel !== 'function') return;
  const kernel: unknown = ctx.getKernel();
  if (kernel === undefined || kernel === null) return;
  const reader = (kernel as { dispatchesBootPhaseHooks?: unknown } | undefined)?.dispatchesBootPhaseHooks;
  if (typeof reader === 'function' && (reader as () => unknown).call(kernel) === true) return;
  throw new SecurityWithoutBootPhaseHooksError();
}
