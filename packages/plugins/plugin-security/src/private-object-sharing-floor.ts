// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The sharing floor: a kernel that serves an object whose org-wide default is
 * `private` boots only with an enforcing record-sharing service.
 *
 * A `private` sharing model is enforced by the record-sharing service
 * (`@objectstack/plugin-sharing`) and the engine middleware it installs. So a
 * kernel that admits members through this plugin and registers a private
 * object boots only with that middleware installed; otherwise the boot is
 * refused, naming the objects and the fix.
 *
 * ## What it judges, and where
 *
 * - **Per kernel.** The question is asked of the kernel this plugin is mounted
 *   on, about the objects that kernel's engine registers and the `sharing`
 *   service that kernel registers. A host that runs several kernels (one per
 *   environment) has each one judged on its own composition; a kernel that
 *   serves no private object is never refused for another kernel's objects.
 * - **At `kernel:bootstrapped`.** The sharing service and its middleware are
 *   installed from a `kernel:ready` handler, whose order against this plugin's
 *   is not declared; by `kernel:bootstrapped` every `kernel:ready` handler has
 *   settled, so "not installed" is final (AGENTS.md, startup registry reads).
 *   A throw there fails `bootstrap()` on both kernels, before
 *   `kernel:listening` opens any socket.
 * - **Only on a kernel that starts this plugin and runs its boot-phase hooks.**
 *   A boot that composes it for its declarations alone (`os migrate`, which
 *   suppresses `start()`) serves no member and is not judged; nor is a kernel
 *   built with `bootPhaseHooks: false`, which never fires `kernel:bootstrapped`
 *   (`ObjectKernelConfig.bootPhaseHooks` states what such a kernel withholds).
 * - **Or it refuses.** An engine whose registry cannot be read (no `registry`,
 *   or no `getAllObjects` on it) is not read as "no private objects": the boot
 *   is refused with {@link SharingFloorRegistryUnreadableError}, and a registry
 *   that throws propagates its own error (discriminate or propagate, #8895 /
 *   #9285, as `@objectstack/objectql`'s plugin reads the same registry).
 *
 * ## Which objects count
 *
 * The objects whose rows record sharing scopes for a member: an effective
 * org-wide default of `private` (declared `private`, an unrecognised value, or
 * no declaration on a non-platform object, ADR-0090 D1) on an object that
 * carries the `owner_id` column the scope is written over. The reading is
 * plugin-sharing's `effectiveSharingModel`, through the mirror `explain()`
 * already reads (`describeOwd`, `explain-engine.ts`), because this package does
 * not depend on plugin-sharing.
 *
 * ## What "enforcing" means
 *
 * A `sharing` service whose engine middleware is installed: plugin-sharing
 * sets `byIdWriteGateInstalled` on its service in the same step that registers
 * the middleware (one middleware serves the read filter and the by-id write
 * gate). A service registered without it — an engine with no middleware API —
 * does not count. There is no switch that turns this check off.
 */

import type { PluginContext } from '@objectstack/core';
import type { IObjectQLEngine } from '@objectstack/spec/contracts';
import { describeOwd } from './explain-engine.js';

/** The column a private object's read scope is written over. */
const OWNER_COLUMN = 'owner_id';

/**
 * Does record sharing scope this object's rows for a member? The effective
 * org-wide default is `private` and the object carries the owner column.
 */
export function isSharingScopedPrivateObject(schema: unknown): boolean {
  if (!schema || typeof schema !== 'object') return false;
  const fields = (schema as { fields?: unknown }).fields;
  if (!fields || typeof fields !== 'object' || !(OWNER_COLUMN in fields)) return false;
  // An unrecognised stored value fails closed to private (ADR-0090 D4).
  return describeOwd(schema).effect === 'private';
}

/** Is `service` a record-sharing service whose engine middleware is installed? */
export function isEnforcingSharingService(service: unknown): boolean {
  return Boolean(service) && (service as { byIdWriteGateInstalled?: unknown }).byIdWriteGateInstalled === true;
}

/**
 * The boot refusal for a kernel that serves a private object without an
 * enforcing record-sharing service. `privateObjects` names every such object
 * the kernel registers.
 */
export class PrivateObjectsWithoutSharingError extends Error {
  readonly privateObjects: readonly string[];

  constructor(privateObjects: readonly string[]) {
    super(
      'SecurityPlugin cannot boot: a kernel that serves objects with a private sharing model boots only with '
        + 'an enforcing record-sharing service, and this kernel registers '
        + `${privateObjects.join(', ')} with none. Mount @objectstack/plugin-sharing on this kernel `
        + "(SharingServicePlugin; under `os serve --preset minimal`, list 'sharing' in `requires`). "
        + 'On a host that runs one kernel per environment, mount it on each kernel that serves such objects.',
    );
    this.name = 'PrivateObjectsWithoutSharingError';
    this.privateObjects = [...privateObjects];
  }
}

/**
 * The boot refusal for a kernel whose object registry the sharing floor cannot
 * read: it cannot tell whether the kernel serves a private object, so it does
 * not boot as though it served none.
 */
export class SharingFloorRegistryUnreadableError extends Error {
  constructor(reason: string) {
    super(
      'SecurityPlugin cannot boot: the sharing floor cannot read this kernel\'s object registry '
        + `(${reason}), `
        + 'so it cannot tell whether the kernel serves an object with a private sharing model. '
        + 'A kernel boots only when that answer can be read.',
    );
    this.name = 'SharingFloorRegistryUnreadableError';
  }
}

/**
 * Run from a `kernel:bootstrapped` handler (see the module header): throws
 * {@link PrivateObjectsWithoutSharingError} when this kernel's engine registers
 * a private object and this kernel has no enforcing `sharing` service, and
 * {@link SharingFloorRegistryUnreadableError} when it cannot read the registry.
 */
export function refusePrivateObjectsWithoutSharing(ctx: PluginContext): void {
  let ql: IObjectQLEngine | undefined;
  try {
    ql = ctx.getService<IObjectQLEngine>('objectql');
  } catch {
    // No engine on this kernel: it serves no object. The security middleware
    // reports its own absence at start().
    return;
  }
  const registry = (ql as { registry?: { getAllObjects?: () => unknown[] } } | undefined)?.registry;
  if (!registry) throw new SharingFloorRegistryUnreadableError('the objectql engine exposes no `registry`');
  if (typeof registry.getAllObjects !== 'function') {
    throw new SharingFloorRegistryUnreadableError('the registry exposes no `getAllObjects()`');
  }
  // A registry that throws propagates its own error: no catch here.
  const schemas: unknown = registry.getAllObjects();
  if (!Array.isArray(schemas)) {
    throw new SharingFloorRegistryUnreadableError('`getAllObjects()` answered something other than a list');
  }
  const privateObjects = [
    ...new Set(
      schemas
        .filter(isSharingScopedPrivateObject)
        .map((schema) => String((schema as { name?: unknown }).name ?? ''))
        .filter((name) => name !== ''),
    ),
  ].sort();
  if (privateObjects.length === 0) return;
  let sharing: unknown;
  try {
    sharing = ctx.getService('sharing');
  } catch {
    sharing = undefined;
  }
  if (isEnforcingSharingService(sharing)) return;
  throw new PrivateObjectsWithoutSharingError(privateObjects);
}
