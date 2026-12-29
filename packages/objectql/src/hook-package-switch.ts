// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45495, ADR-0070 D2] A switched-off package's object hooks do not run.
 *
 * The ruling on #28117 gives "disabled" one meaning: "hidden, refused on the
 * data plane, data kept". The amendment of D2 that records it also has the
 * package's record-change flows withheld, for in-process writes too. Neither
 * names hooks: that they stop as the flows do is #45495. The hook binder puts
 * {@link withheldWhilePackageIsOff} around every hook it binds.
 *
 * The switch is read when the hook would run, never when it is bound, so a
 * disable and an enable each hold from the next read or write on, with nothing to
 * re-bind. It is read ahead of everything the hook declares, its `condition`
 * included: a condition that cannot be evaluated refuses the write, and a
 * switched-off hook refuses nothing.
 *
 * It is the PACKAGE's switch. A packaged hook has none of its own (ADR-0126).
 * The write goes on without the hook; nothing is refused here. A hook that no
 * package holds always runs, and so does one a plugin registers in code: that
 * one never passes the binder.
 *
 * [#39769] The engine asks about its hooks ahead of the dispatch too.
 * {@link isWithheldNow} is the dispatch's own answer, for `hasHooksFor` (a bulk
 * write's rows and ceiling, a read planned around `afterFind`, a restore), for
 * the import preview, and for the write door, which opens a transaction for a
 * hook that needs one (`opensAfterAbortUnit`, #47013): a hook counted there and
 * withheld here would refuse something after all. An asker that reads the hook
 * list itself still counts it.
 */

import type { Hook, HookContext } from '@objectstack/spec/data';
import { appAutomationOwnerOf } from '@objectstack/core';
import { handlerOwnerPackageId } from './bare-name-one-holder.js';
import { batchHookRows } from './batch-hooks.js';
import type { HookEntry, HookHandler } from './engine.js';
import type { ObjectQL } from './engine.js';
import { declaredHookCondition, type HookDiagnosticsLogger } from './hook-wrappers.js';
import { canOpenUnitFor } from './hook-write-unit.js';

/** The provenance sentinel of a rehydrated row no package holds. */
const NO_PACKAGE_SENTINEL = 'sys_metadata';

/** What this module asks of the engine's registry; a test double may hold none of it. */
interface PackageSwitchRegistry {
  isPackageDisabled?(packageId?: string, onInstall?: boolean): boolean;
  packageScopedHoldersOf?(type: string, name: string, callerPackageId?: string | null, options?: { includeDisabledPackages?: boolean }): string[];
  getArtifactItem?(type: string, name: string, currentPackageId?: string): unknown;
}

/**
 * The package a runtime-authored hook belongs to: the owner stamped off its
 * row, where it has one (never the body's `_packageId`, a value its author
 * wrote); else the stamp the metadata service's loader put on it. `undefined`
 * for none.
 */
export function authoredHookPackageOf(hook: unknown): string | undefined {
  const owner = appAutomationOwnerOf(hook);
  const packageId = owner === undefined ? (hook as { _packageId?: unknown })._packageId : owner.packageId;
  return typeof packageId === 'string' && packageId !== '' && packageId !== NO_PACKAGE_SENTINEL ? packageId : undefined;
}

/**
 * The package that ships a hook bound under `owner`, a package of an artifact.
 *
 * It is `owner`, but for one shape: the runtime binds a module's hook under the
 * artifact's own package when the function its `handler` names is shared with
 * a hook of that package (`hookBindingGroups` in `@objectstack/runtime`). The
 * registry still holds the hook under the module, so where `owner` ships no
 * hook of the name and exactly one other package does, that one is the answer.
 */
function shippingPackageOf(registry: PackageSwitchRegistry | undefined, name: string, owner: string): string {
  const shippers = (registry?.packageScopedHoldersOf?.('hook', name, null, { includeDisabledPackages: true }) ?? [])
    .filter((id) => (registry?.getArtifactItem?.('hook', name, id) as { _packageId?: unknown } | undefined)?._packageId === id);
  return shippers.length === 1 ? shippers[0]! : owner;
}

/**
 * The package `hook` belongs to, or `undefined` when none holds it.
 * `handlerOwner` is what it is bound under: `app:PACKAGE` for a shipped hook.
 * The saved hooks of every package are bound together under one name that is no
 * package, so a saved hook's package is read off the hook itself. Any other
 * owner is a host's own bind, which names its package bare.
 */
function packageOfHook(registry: PackageSwitchRegistry | undefined, hook: Hook, handlerOwner: string | undefined): string | undefined {
  const named = handlerOwner === undefined ? undefined : handlerOwnerPackageId(handlerOwner);
  if (named !== undefined && named !== handlerOwner) return shippingPackageOf(registry, hook.name, named);
  return authoredHookPackageOf(hook) ?? named;
}

/** Per handler that can be withheld: is it withheld now? */
const withheld = new WeakMap<HookHandler, () => boolean>();

/**
 * Would the dispatch withhold this registration's handler if it ran now? Never
 * for one that did not pass {@link withheldWhilePackageIsOff}.
 *
 * It holds for the moment it is asked. A switch that flips between the question
 * and the dispatch of the same read or write drops no hook that was to run:
 * switched OFF, the dispatch withholds the hook itself, and the asker did more
 * than it needed; switched ON, the operation began while the package was off, and
 * a hook it made no room for starts with the next one ({@link isWholeBulkWrite},
 * {@link lacksItsWriteUnit}). ⛔ After the
 * dispatch it does not say what ran: a step that checks on the hooks asks on both
 * sides, as an `increment` does (`engine-update.ts`).
 */
export function isWithheldNow(entry: Pick<HookEntry, 'handler'>): boolean {
  return withheld.get(entry.handler)?.() === true;
}

/**
 * Is this the one context of a whole bulk write, with no record named? A bulk
 * update or delete that was told no `after*` hook would run kept no rows to run
 * one for, and dispatches this. A package switched on in between would have its
 * hook run once for all the records, and learn of none.
 */
function isWholeBulkWrite(context: HookContext): boolean {
  // The event first: the context of a `batch: true` insert hook throws where `dispatch` is read.
  return (context.event === 'afterUpdate' || context.event === 'afterDelete')
    && context.dispatch?.mode === 'per-row' && context.previous === undefined && (context.input as { id?: unknown }).id === undefined;
}

/**
 * Does a metadata hook on `event` need the write it runs in to have a
 * transaction? Every `before*` hook does: it may write before a later refusal
 * (#34412). An `after*` hook does when it can abort: blocking with `onError`
 * `abort`, or with a `condition`, which aborts when it cannot be evaluated,
 * whatever `onError` and `async` say (#22782, #22856). The write door asks this
 * to open one (`opensAfterAbortUnit`), and {@link lacksItsWriteUnit} at the dispatch.
 */
export function needsWriteUnit(entry: Pick<HookEntry, 'meta'>, event: string): boolean {
  const { meta } = entry;
  if (!meta) return false;
  if (event === 'beforeInsert' || event === 'beforeUpdate' || event === 'beforeDelete') return true;
  if (event !== 'afterInsert' && event !== 'afterUpdate' && event !== 'afterDelete') return false;
  return (!meta.async && (meta.onError ?? 'abort') === 'abort') || declaredHookCondition(meta) !== undefined;
}

/**
 * [#47013] Was this hook's package switched on after its write had begun without
 * a transaction? The door had not counted the hook, so where the hook needs a
 * transaction ({@link needsWriteUnit}) and the engine could have opened one, none
 * being open says so. Run now, a refusal by the hook would leave the record and
 * the hook's own writes stored. It starts with the next write instead.
 *
 * A write that has a transaction for another reason runs the hook in that one.
 * Only the engine's own dispatches are asked about: a caller of `triggerHooks`
 * went through no door, and its context names no `dispatch`.
 */
export function lacksItsWriteUnit(
  host: Parameters<typeof canOpenUnitFor>[0] & { isClosedUnitHandle: ObjectQL['isClosedUnitHandle']; readonly txStore: ObjectQL['txStore'] },
  entry: HookEntry,
  event: string,
  context: HookContext,
): boolean {
  if (!withheld.has(entry.handler) || !needsWriteUnit(entry, event)) return false;
  // The batch question first: the context of a `batch: true` hook throws where `dispatch` is read.
  if (batchHookRows(context) === undefined && context.dispatch === undefined) return false;
  const named = context.transaction;
  if ((named !== undefined && !host.isClosedUnitHandle(named)) || host.txStore.getStore()?.transaction !== undefined) return false;
  return canOpenUnitFor(host, context.object);
}

/** `run`, the bound handler of `hook`, but for the time its package is switched off. */
export function withheldWhilePackageIsOff(
  engine: unknown,
  hook: Hook,
  handlerOwner: string | undefined,
  run: HookHandler,
  logger: HookDiagnosticsLogger,
): HookHandler {
  const registryOf = () => (engine as { registry?: PackageSwitchRegistry } | null | undefined)?.registry;
  const packageId = packageOfHook(registryOf(), hook, handlerOwner);
  if (packageId === undefined) return run;
  // `onInstall`: where a boot has not registered the package's row yet, the
  // recorded switch it will register it with is the answer.
  const isOff = () => registryOf()?.isPackageDisabled?.(packageId, true) === true;
  const handler: HookHandler = async (context) => {
    if (isOff() || isWholeBulkWrite(context)) {
      logger.debug('Skipping hook of a disabled package', { hook: hook.name, packageId, object: context.object, event: context.event });
      return;
    }
    await run(context);
  };
  withheld.set(handler, isOff);
  return handler;
}
