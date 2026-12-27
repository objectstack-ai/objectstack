// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#29986 codemod] The "Action system and packaged-action activation" section
 * of `ObjectQL`: the bodies of `registerAction`, `executeAction`,
 * `listRegisteredActions`, `removeActionsByPackage`,
 * `setActionActivationStore`, `hydrateActionActivations`, `isActionEnabled`,
 * `listDisabledActions`, `getDisabledActions`, `describeDisabledAction`,
 * `setActionActive` moved out of `engine.ts` whole (split
 * by #30012).
 *
 * A MOVE, not a redesign. {@link ActionsFacet} is a stateless facet of `ObjectQL`
 * (ruling 6624345766): each static method of it is the body of the `ObjectQL`
 * method of the same name exactly as it stood: not re-indented, not
 * formatted, not edited. The method stays on the class as a one-call stub with
 * its signature, so the published surface, an instance spy and a subclass
 * override are what they were. A public or protected method keeps its
 * docblock on the class, the contract; a private method's docblock moved here
 * with its body. The state stays on `ObjectQL`.
 *
 * The bodies reach the class through {@link ActionsHost}: exactly the
 * `ObjectQL` members they read, private ones included. Every stub hands its
 * body, by a `.call`, the same host: `actionsHost` in `engine-facet-hosts.ts`,
 * built once per engine by the class's static block. Methods go as closures
 * that call them on the engine at call time, so a subclass override or an
 * instance spy is still the one reached; fields and accessors go as GETTERS,
 * read when the body reads them, as they were on the class, and a field a body
 * assigns goes with a SETTER that assigns it on the engine.
 *
 * The module imports `engine.ts` for types only, so the two modules form no
 * evaluation cycle. `index.ts` re-exports nothing from this module.
 */

import type { ActionActivationRow, ActionActivationStore, ActionActivationWriteOptions } from './action-activation.js';
import type { ObjectQL } from './engine.js';
import { isCodeArtifactBody } from '@objectstack/metadata-core';
import { isObjectLessActionKey, standaloneActionOwnerKey } from './action-governance.js';
import { actionHandlerCoordinate, ENVIRONMENT_ACTION_COORDINATE, HOST_ACTION_COORDINATE, isSharedHandlerCoordinate } from './action-handler-coordinate.js';

/** The owner label the engine plugin's authored-action resync registers environment-authored handlers under. */
const ENVIRONMENT_ACTION_OWNER = 'metadata-service';

/** How a refusal names host code, a handler registered with no owner. */
const HOST_CODE_OWNER = '(host code, no owner)';

/**
 * One registered action handler. [#30065] `override` marks a declared action
 * override's handler ({@link ActionsFacet.registerActionOverride}); `beneath`
 * is the handler it was bound over, or the declared base's registered for the
 * key after it, kept so removing the override restores it. [#30542] `base` is
 * the package the override declares (`overrides.package`): only a handler of
 * the action that package ships slots beneath it.
 */
export interface ActionHandlerEntry {
  handler: (ctx: any) => Promise<any> | any;
  package?: string;
  override?: true;
  base?: string;
  beneath?: ActionHandlerEntry;
}

/**
 * [ADR-0150 D2/D5, #31673] A call naming package P reached no handler of P's
 * own under the key, and two or more shared handlers (host code, plugins) hold it: the refusal
 * names every owner and picks none. `RESOURCE_CONFLICT` / 409, the standard
 * catalog's member for an ambiguity the environment's state causes (the
 * declaration door's own answer); no code minted. ⛔ Unexported, like the
 * registry's refusals: a consumer compares `code`, never `instanceof`.
 */
class ActionHandlerAmbiguityError extends Error {
  readonly code = 'RESOURCE_CONFLICT';
  readonly status = 409;
  readonly httpStatus = 409;
  /** Every owner holding a shared handler under the key, in slot order. */
  readonly owners: readonly string[];

  constructor(key: string, packageId: string, owners: readonly string[]) {
    super(
      `Action handler '${key}' is ambiguous for package '${packageId}': it registers none of its own, and `
      + `${owners.length} shared handlers are registered (${owners.map((o) => `'${o}'`).join(', ')}). Refusing rather than `
      + 'running one of them. Register the handler from the package that declares the action, or from one owner.',
    );
    this.name = 'ActionHandlerAmbiguityError';
    this.owners = owners;
  }
}

/**
 * [ADR-0150 D5, #31697; epic ruling record 6729825528, letter A] A call that
 * names no package reached a key the engine will not pick an owner for — two
 * packages' handlers under one key, or, on the OBJECT-LESS key only, a
 * package's beside host code or a plugin (the G2 obligation, record
 * 6742974046): the refusal names every owner and runs none of them. A
 * package-qualified call (`executeAction`'s `packageId`) reaches each.
 * `RESOURCE_CONFLICT` / 409, the code {@link ActionHandlerAmbiguityError}
 * answers; no code minted. ⛔ Unexported: a consumer compares `code`.
 */
class UnqualifiedActionHandlerAmbiguityError extends Error {
  readonly code = 'RESOURCE_CONFLICT';
  readonly status = 409;
  readonly httpStatus = 409;
  /** Every owner holding a handler under the key, one per package coordinate, in registration order. */
  readonly owners: readonly string[];

  constructor(key: string, owners: readonly string[]) {
    super(
      `Action handler '${key}' is ambiguous for a call that names no package: ${owners.length} owners register one `
      + `(${owners.map((o) => `'${o}'`).join(', ')}). Refusing rather than running one of them. Call it by its `
      + 'package-qualified address, or rename one of the two actions.',
    );
    this.name = 'ActionHandlerAmbiguityError';
    this.owners = owners;
  }
}

/**
 * What a call that names no package does at one handler key
 * ({@link ActionsFacet.unqualifiedDispatch}): runs `entry`, or is refused
 * naming every owner and runs nothing.
 */
export type UnqualifiedDispatch =
  | { refused: false; entry: ActionHandlerEntry | undefined }
  | { refused: true; owners: readonly string[] };

/**
 * [ADR-0150 D4, #31673] What a call of `ObjectQL#executeAction` says about
 * who is calling.
 */
export interface ExecuteActionOptions {
  /**
   * The package coordinate whose handler the call means — the holder of the
   * declaration the caller resolved (`resolveActionByPackage`), `''` for the
   * environment's own. Omitted: a call that names no package.
   */
  packageId?: string;
}

/**
 * The `ObjectQL` members the bodies of {@link ActionsFacet} read — every one of
 * them, and no other. Each is typed AS the class member (an indexed access on
 * the class), so a change to a member's signature on the class is a change
 * here too. `readonly` members are the getters; the others are fields a body
 * assigns.
 */
export interface ActionsHost {
  readonly actionActivation: ObjectQL['actionActivation'];
  readonly actions: ObjectQL['actions'];
  readonly packageActions: ObjectQL['packageActions'];
  readonly logger: ObjectQL['logger'];
  readonly registry: ObjectQL['registry'];
}

/**
 * The manifest scopes of a kernel package: the platform's own (`system`) and
 * the control plane's (`cloud`). The same list as `@objectstack/metadata-protocol`'s
 * `READ_ONLY_PACKAGE_SCOPES` and `@objectstack/metadata-core`'s
 * `KERNEL_PACKAGE_SCOPES`, held equal to the first by a pin in
 * `action-activation.test.ts`; spelled here because this module is inside the
 * `./core` closure, which must not import metadata-protocol (ADR-0076 D2,
 * `core-boundary.ratchet.test.ts`), and metadata-core does not export it.
 */
export const ACTION_KERNEL_PACKAGE_SCOPES: readonly string[] = ['system', 'cloud'];

/** [#30065] `entry`'s stack without the handlers `drop` names: an override's removal leaves the handler beneath it bound. */
function withoutHandlers(entry: ActionHandlerEntry | undefined, drop: (entry: ActionHandlerEntry) => boolean): ActionHandlerEntry | undefined {
  if (entry === undefined) return undefined;
  if (drop(entry)) return withoutHandlers(entry.beneath, drop);
  const beneath = withoutHandlers(entry.beneath, drop);
  if (beneath === entry.beneath) return entry;
  const { beneath: _dropped, ...rest } = entry;
  return beneath === undefined ? rest : { ...rest, beneath };
}

/** Is `manifest` a kernel package's — scope `system` or `cloud`? */
export function isKernelPackageScope(manifest: unknown): boolean {
  const scope = (manifest as { scope?: unknown } | null | undefined)?.scope;
  return typeof scope === 'string' && ACTION_KERNEL_PACKAGE_SCOPES.includes(scope);
}

/** The bodies of the "Action system and packaged-action activation" section of `ObjectQL`: a stateless facet, called by the class's stubs. */
export class ActionsFacet {
  /**
   * The body of `ObjectQL#registerAction`; the method's docblock there is its
   * contract, together with this: [ADR-0150 D4, #41815] the optional
   * `coordinate` is the handler's package coordinate, for a registration whose
   * owner label does not imply it: the slot a call naming that package
   * reaches. Omitted: the coordinate the label implies
   * ({@link actionHandlerCoordinate}). The engine plugin's authored-action
   * resync passes a package-stamped row's package and keeps its
   * `metadata-service` label, so its teardown, the bare dispatch's owner count
   * ({@link codeOwnerOf}) and the runtime's plane gate read the entry as
   * before. (`engine.ts` is a facade under a line ceiling, so the contract's
   * addition lives here.)
   */
  static registerAction(this: Pick<ActionsHost, 'actions' | 'packageActions' | 'logger' | 'registry'>, objectName: string, actionName: string, handler: (ctx: any) => Promise<any> | any, packageName?: string, coordinate?: string): void {
    const key = `${objectName}:${actionName}`;
    // [ADR-0150 D4, #31673] The package's own slot first: a registration
    // replaces only its own package's handler under the key there, so two
    // packages' handlers for one object and name coexist, and a call that
    // names its package reaches its own (`executeAction`'s `packageId`).
    // [#41815] An explicit `coordinate` names the slot when the owner label
    // does not imply it: a package-stamped environment-authored body, bound
    // under the resync's label at its package's coordinate.
    const slot = ActionsFacet.packageSlot.call(this, coordinate ?? actionHandlerCoordinate(packageName));
    ActionsFacet.placeHandler.call(this, slot, key, objectName, actionName, handler, packageName);
    const replaced = this.actions.get(key);
    // [#30065, ADR-0146 D9 `action`] The declared base's handler arriving
    // under a key the override holds — a marketplace base's, bound by its
    // `kernel:ready` rehydrate after the authored-action resync bound the
    // override, or a bundle's handlers re-bound — slots beneath the override,
    // which stays the one that runs, and is the one a removal of the override
    // binds again. [#30542] Only the declared base's: any other registration
    // replaces it and is warned below, like every other collision.
    if (replaced?.override === true && replaced.package !== packageName
        && ActionsFacet.arrivesAsDeclaredBase.call(this, replaced, objectName, actionName, packageName)) {
      this.actions.set(key, { ...replaced, beneath: { handler, package: packageName } });
      this.logger.debug('Registered action beneath an override', { objectName, actionName, package: packageName, override: replaced.package });
      return;
    }
    // The UNQUALIFIED slot keeps the last registration under `OBJECT:NAME`,
    // and a replacement of another owner's handler is warned naming both
    // (#24472). [ADR-0150 D5, #31697; ruling record 6729825528, letter A] A
    // call that names no package no longer runs that last registration while
    // two packages hold the key (or, on the object-less key, a package beside
    // host code or a plugin): it is refused naming both (`executeAction`,
    // {@link unqualifiedHandler}), and a package-qualified call reaches each.
    if (replaced !== undefined && replaced.package !== packageName) {
      const by = (name: string | undefined) => (name ? `by package '${name}'` : 'with no package');
      this.logger.warn(
        `Action handler '${key}' registered ${by(packageName)} is a second owner beside the one registered `
        + `${by(replaced.package)}: a call that names no package is refused naming both when two packages hold the key `
        + `(or, for an object-less action, a package beside host code or a plugin), and runs the last registration `
        + `otherwise; a package-qualified call reaches its own. Two owners share one handler key only when both `
        + `declare action '${actionName}' on object '${objectName}' — rename one of them.`,
        { objectName, actionName, package: packageName, replacedPackage: replaced.package },
      );
    }
    // [#41815] At an explicit coordinate the unqualified slot holds the very
    // entry the package slot holds, so `coordinateOfUnqualified` names that
    // coordinate rather than the one the owner label implies.
    const placed = slot.get(key);
    this.actions.set(key, coordinate !== undefined && placed?.handler === handler && placed.override !== true
      ? placed
      : { handler, package: packageName });
    this.logger.debug('Registered action', { objectName, actionName, package: packageName });
  }

  /**
   * [ADR-0150 D4, #31673] The handlers of one package coordinate
   * ({@link actionHandlerCoordinate}), keyed `OBJECT:NAME` — created on first use.
   */
  static packageSlot(this: Pick<ActionsHost, 'packageActions'>, coordinate: string): Map<string, ActionHandlerEntry> {
    let slot = this.packageActions.get(coordinate);
    if (slot === undefined) this.packageActions.set(coordinate, (slot = new Map<string, ActionHandlerEntry>()));
    return slot;
  }

  /**
   * [ADR-0150 D4, #31673] Place a registration in one package coordinate's
   * slot, by the rule the unqualified slot applies inside one key: a
   * registration replaces the handler there, except the declared base's
   * handler arriving under an override, which slots beneath it (#30065,
   * #30542). Silent: the coordinate is one package, so a replacement there is
   * that package re-binding, and the unqualified slot warns the cross-owner
   * case.
   */
  static placeHandler(this: Pick<ActionsHost, 'registry'>, slot: Map<string, ActionHandlerEntry>, key: string, objectName: string, actionName: string, handler: (ctx: any) => Promise<any> | any, packageName?: string): void {
    const replaced = slot.get(key);
    if (replaced?.override === true && replaced.package !== packageName
        && ActionsFacet.arrivesAsDeclaredBase.call(this, replaced, objectName, actionName, packageName)) {
      slot.set(key, { ...replaced, beneath: { handler, package: packageName } });
      return;
    }
    slot.set(key, { handler, package: packageName });
  }

  /**
   * [#30542] Whether a registration under a key a declared override holds is
   * the declared base's own handler: the registry's code artifact of the
   * action (`getArtifactItem`, which a package's items are registered in
   * before its handlers are bound) belongs to the package the override
   * declares, on this object (that package's own, one per object, where it
   * ships the name on several) — the judgement the authored-action resync
   * binds the override by once that artifact is registered. A registration
   * with no package is no package's. An override bound with no declared base
   * keeps taking any package's handler beneath it.
   */
  static arrivesAsDeclaredBase(this: Pick<ActionsHost, 'registry'>, override: ActionHandlerEntry, objectName: string, actionName: string, packageName: string | undefined): boolean {
    if (packageName === undefined) return false;
    if (override.base === undefined) return true;
    const base = override.base;
    const isBases = (item: any): boolean => item?._packageId === base && standaloneActionOwnerKey(item) === objectName;
    return isBases(this.registry?.getArtifactItem?.('action', actionName))
      || (this.registry?.getPackageOwnActions?.(actionName, base) ?? []).some((own: unknown) => isCodeArtifactBody(own) && isBases(own));
  }

  /** The body of `ObjectQL#registerActionOverride`; the method's docblock there is its contract. */
  static registerActionOverride(this: Pick<ActionsHost, 'actions' | 'packageActions' | 'logger'>, objectName: string, actionName: string, handler: (ctx: any) => Promise<any> | any, packageName: string, base?: string): void {
    const key = `${objectName}:${actionName}`;
    const bind = (slot: Map<string, ActionHandlerEntry>): ActionHandlerEntry | undefined => {
      const current = slot.get(key);
      // Re-binding the same package's override replaces it in place, over the
      // same handler beneath.
      const beneath = current?.package === packageName ? current.beneath : current;
      slot.set(key, {
        handler, package: packageName, override: true,
        ...(base !== undefined ? { base } : {}),
        ...(beneath !== undefined ? { beneath } : {}),
      });
      return beneath;
    };
    // [ADR-0150 D4, #31673] A declared override customizes its base's item
    // (ADR-0146 D9), so in the package-keyed slots it binds at the BASE's
    // coordinate, over the base's handler; one that declares no base binds
    // over the coordinate whose handler the unqualified slot runs now, else
    // the environment's.
    const coordinate = base ?? ActionsFacet.coordinateOfUnqualified.call(this, key);
    bind(ActionsFacet.packageSlot.call(this, coordinate));
    const beneath = bind(this.actions);
    this.logger.debug('Registered action override', { objectName, actionName, package: packageName, beneath: beneath?.package });
  }

  /**
   * The package coordinate of the handler the unqualified slot holds under
   * `key` — the package slot holding that very entry — else the
   * environment's.
   */
  static coordinateOfUnqualified(this: Pick<ActionsHost, 'actions' | 'packageActions'>, key: string): string {
    const entry = this.actions.get(key);
    if (entry !== undefined) {
      for (const [coordinate, slot] of this.packageActions) {
        if (slot.get(key) === entry) return coordinate;
      }
      return actionHandlerCoordinate(entry.package);
    }
    return ENVIRONMENT_ACTION_COORDINATE;
  }

  /** The body of `ObjectQL#executeAction`; the method's docblock there is its contract. */
  static async executeAction(this: Pick<ActionsHost, 'actions' | 'packageActions' | 'registry'>, objectName: string, actionName: string, ctx: any, options?: ExecuteActionOptions): Promise<any> {
    const key = `${objectName}:${actionName}`;
    // [ADR-0150 D5, #31697; ruling record 6729825528, letter A] A call that
    // names no package runs the unqualified slot's handler, except in the two
    // declared cases ({@link unqualifiedHandler}), which are refused naming
    // each owner, never a pick by registration order.
    const entry = options?.packageId === undefined
      ? ActionsFacet.unqualifiedHandler.call(this, key)
      : ActionsFacet.packageScopedHandler.call(this, key, options.packageId);
    if (!entry) {
      throw new Error(`Action '${actionName}' on object '${objectName}' not found`);
    }
    return entry.handler(ctx);
  }

  /**
   * [ADR-0150 D5, #31697] The handler a call that names no package runs under
   * `key`: the unqualified slot's, unless the key is one of the two cases the
   * card declares (epic ruling record 6762267053, item 1), which are refused
   * naming every owner ({@link UnqualifiedActionHandlerAmbiguityError}, 409
   * `RESOURCE_CONFLICT`):
   *
   *  - two or more PACKAGES hold a handler under the key, on any object
   *    (ruling record 6729825528, letter A);
   *  - on the OBJECT-LESS key, a package beside host code or a plugin
   *    (the G2 obligation, record 6742974046).
   *
   * ⛔ Host code or a plugin beside ONE package on an object-bound key is not
   * refused here: a plugin may implement the handler of an action a package
   * declares (the #30542 pins), so it keeps today's answer, the last
   * registration. Refusing it is the maintainer's to rule (an open item on
   * #31527). Two non-package owners with no package are not refused either.
   *
   * The owners are read per package coordinate's slot
   * ({@link codeOwnerOf}): the handler's own owner, or — under an
   * environment-authored handler — the code owner beneath it. ⛔ The
   * environment's resync ({@link ENVIRONMENT_ACTION_OWNER}) is never an
   * owner: a row it binds customizes the holder whose key it sits on (a
   * declared override, ADR-0146 D9) or is re-judged by the next resync once a
   * package ships the name (#30542), as an environment row over a held name is
   * that holder's overlay (ADR-0150 D4).
   *
   * [contract review G4] A DISABLED package is no owner here, as it holds
   * nothing at the declaration doors (`isPackageDisabled`): its handler stays
   * in its slot (disabling flips the package row only), but it is not counted,
   * and when the unqualified slot holds its handler while an enabled owner
   * remains, that owner's handler runs. With no enabled owner left the
   * unqualified slot answers as before, and the doors' own disabled-package
   * gates judge the call.
   */
  static unqualifiedHandler(this: Pick<ActionsHost, 'actions' | 'packageActions' | 'registry'>, key: string): ActionHandlerEntry | undefined {
    const answer = ActionsFacet.unqualifiedDispatch.call(this, key);
    if (answer.refused) throw new UnqualifiedActionHandlerAmbiguityError(key, answer.owners);
    return answer.entry;
  }

  /**
   * The engine's one answer to "what does a call that names no package do at
   * `key`": run `entry` (`undefined`: nothing is held there, the caller's "not
   * found"), or be refused naming `owners` — the rule {@link unqualifiedHandler}
   * documents. Dispatch ({@link unqualifiedHandler}, which throws the refusal)
   * and the unqualified {@link listRegisteredActions} (which reports it as
   * `refused`) both read it here, so a reader gating such a call reads the
   * very answer the dispatch acts on and cannot count holders its own way.
   */
  static unqualifiedDispatch(this: Pick<ActionsHost, 'actions' | 'packageActions' | 'registry'>, key: string): UnqualifiedDispatch {
    const packages: string[] = [];
    const shared: string[] = [];
    const live: Array<{ coordinate: string; isShared: boolean }> = [];
    const disabledCoordinates = new Set<string>();
    for (const [coordinate, slot] of this.packageActions) {
      const owner = ActionsFacet.codeOwnerOf(slot.get(key));
      if (owner === undefined) continue;
      const label = owner === HOST_CODE_OWNER ? undefined : owner;
      const isShared = coordinate === HOST_ACTION_COORDINATE || isSharedHandlerCoordinate(coordinate, label);
      if (!isShared && this.registry?.isPackageDisabled?.(coordinate) === true) {
        disabledCoordinates.add(coordinate);
        continue;
      }
      (isShared ? shared : packages).push(owner);
      live.push({ coordinate, isShared });
    }
    const objectLess = isObjectLessActionKey(key.slice(0, key.lastIndexOf(':')));
    if (packages.length > 1 || (objectLess && packages.length > 0 && shared.length > 0)) {
      return { refused: true, owners: [...packages, ...shared] };
    }
    const entry = this.actions.get(key);
    if (entry !== undefined && disabledCoordinates.has(ActionsFacet.coordinateOfUnqualified.call(this, key))) {
      const enabled = packages.length === 1 ? live.find((at) => !at.isShared) : shared.length === 1 ? live[0] : undefined;
      if (enabled !== undefined) return { refused: false, entry: this.packageActions.get(enabled.coordinate)?.get(key) ?? entry };
    }
    return { refused: false, entry };
  }

  /**
   * [#31697] The code owner of a handler stack: the first entry, top down
   * through the handlers an override was bound over (`beneath`), that the
   * environment's resync did not register — its owner label, `(host code, no
   * owner)` for none — or `undefined` when every entry is the environment's.
   */
  static codeOwnerOf(entry: ActionHandlerEntry | undefined): string | undefined {
    for (let at = entry; at !== undefined; at = at.beneath) {
      if (at.package !== ENVIRONMENT_ACTION_OWNER) return at.package || HOST_CODE_OWNER;
    }
    return undefined;
  }

  /**
   * [ADR-0150 D4, #31673] The handler a call naming package `packageId` runs
   * under `key`: that package's own; else, when exactly ONE shared handler is
   * held under the key, that one. Shared means host code (registered with no
   * owner, the documented way a package's target-bound actions are bound) or
   * a plugin ({@link isSharedHandlerCoordinate}); never a package's
   * (`app:<id>`) and never the environment's slot (the authored-action
   * resync's `metadata-service`), whose handlers belong to another holder's
   * declarations (review 6729714225 item 2, 6729902179 F1). Two or more shared
   * handlers are refused naming every owner ({@link ActionHandlerAmbiguityError},
   * 409 `RESOURCE_CONFLICT`), never reported as absence (review item 1); none
   * is `undefined` (the caller's "not found"). ⛔ Never another holder's
   * handler, and never a pick between candidates.
   */
  static packageScopedHandler(this: Pick<ActionsHost, 'packageActions'>, key: string, packageId: string): ActionHandlerEntry | undefined {
    return ActionsFacet.packageScopedReach.call(this, key, packageId)?.entry;
  }

  /** {@link packageScopedHandler}, with the coordinate whose slot holds the entry. */
  static packageScopedReach(this: Pick<ActionsHost, 'packageActions'>, key: string, packageId: string): { entry: ActionHandlerEntry; coordinate: string } | undefined {
    const own = this.packageActions.get(packageId)?.get(key);
    if (own !== undefined) return { entry: own, coordinate: packageId };
    const shared: Array<{ entry: ActionHandlerEntry; coordinate: string }> = [];
    for (const [coordinate, slot] of this.packageActions) {
      const entry = slot.get(key);
      if (entry !== undefined && ActionsFacet.isSharedEntry(coordinate, entry)) shared.push({ entry, coordinate });
    }
    if (shared.length > 1) {
      throw new ActionHandlerAmbiguityError(key, packageId, shared.map(({ entry }) => entry.package ?? '(host code, no owner)'));
    }
    return shared[0];
  }

  /**
   * [ADR-0150 D4, #41815] Whether a call naming another package may fall back
   * to the entry at `coordinate` ({@link isSharedHandlerCoordinate}). A plain
   * environment-authored body — the resync's label, no declared override — is
   * never shared, wherever it is placed: bound at its package's coordinate it
   * is that package's, as in the environment's slot it is the environment's,
   * so a package-stamped body is reached by its own package's call and by no
   * other package's. Every other entry is judged by its label, as before.
   */
  static isSharedEntry(coordinate: string, entry: ActionHandlerEntry): boolean {
    if (entry.package === ENVIRONMENT_ACTION_OWNER && entry.override !== true) return false;
    return isSharedHandlerCoordinate(coordinate, entry.package);
  }

  /**
   * The body of `ObjectQL#listRegisteredActions`; the method's docblock there
   * is its contract, together with this: a key where a call that names no
   * package is refused naming its owners (the rule `executeAction` applies) is
   * listed with `refused: true`: that call runs nothing there. Dispatch and
   * this listing read one answer ({@link unqualifiedDispatch}).
   */
  static listRegisteredActions(this: Pick<ActionsHost, 'actions' | 'packageActions' | 'registry'>, options?: ExecuteActionOptions): Array<{ objectName: string; actionName: string; package?: string; coordinate?: string; refused?: true }> {
    const out: Array<{ objectName: string; actionName: string; package?: string; coordinate?: string; refused?: true }> = [];
    const entries: Iterable<[string, ActionHandlerEntry, string?, boolean?]> = options?.packageId === undefined
      ? ActionsFacet.unqualifiedEntries.call(this)
      : ActionsFacet.packageScopedEntries.call(this, options.packageId);
    for (const [key, entry, coordinate, refused] of entries) {
      const sep = key.indexOf(':');
      if (sep < 0) continue;
      out.push({
        objectName: key.slice(0, sep),
        actionName: key.slice(sep + 1),
        ...(entry.package ? { package: entry.package } : {}),
        ...(coordinate !== undefined ? { coordinate } : {}),
        ...(refused === true ? { refused: true as const } : {}),
      });
    }
    return out;
  }

  /**
   * Every key the unqualified slot holds, with the entry a call that names no
   * package runs for it — {@link unqualifiedHandler}'s answer, the one
   * resolution that dispatch reads, so a reader gating such a call judges the
   * handler it runs (a disabled package's handler held there while an enabled
   * owner remains is reported as that owner's). A key whose dispatch is
   * refused as ambiguous keeps the entry the slot holds, marked refused
   * ({@link unqualifiedDispatch}'s own answer): the dispatch stops at that key
   * and runs nothing.
   */
  static unqualifiedEntries(this: Pick<ActionsHost, 'actions' | 'packageActions' | 'registry'>): Array<[string, ActionHandlerEntry, undefined, boolean]> {
    const out: Array<[string, ActionHandlerEntry, undefined, boolean]> = [];
    for (const [key, held] of this.actions) {
      const answer = ActionsFacet.unqualifiedDispatch.call(this, key);
      out.push(answer.refused ? [key, held, undefined, true] : [key, answer.entry ?? held, undefined, false]);
    }
    return out;
  }

  /**
   * [#31673, review 6729902179 F2] Every key a call naming `packageId`
   * dispatches, with the entry {@link packageScopedHandler} runs for it. A key
   * whose dispatch is refused as ambiguous is left out: no handler runs there.
   */
  static packageScopedEntries(this: Pick<ActionsHost, 'packageActions'>, packageId: string): Array<[string, ActionHandlerEntry, string]> {
    const keys = new Set<string>();
    for (const slot of this.packageActions.values()) for (const key of slot.keys()) keys.add(key);
    const out: Array<[string, ActionHandlerEntry, string]> = [];
    for (const key of keys) {
      let reach: { entry: ActionHandlerEntry; coordinate: string } | undefined;
      try {
        reach = ActionsFacet.packageScopedReach.call(this, key, packageId);
      } catch {
        continue;
      }
      if (reach !== undefined) out.push([key, reach.entry, reach.coordinate]);
    }
    return out;
  }

  /** The body of `ObjectQL#removeActionsByPackage`; the method's docblock there is its contract. */
  static removeActionsByPackage(this: Pick<ActionsHost, 'actions' | 'packageActions'>, packageName: string): void {
    const prune = (slot: Map<string, ActionHandlerEntry>): void => {
      for (const [key, entry] of Array.from(slot.entries())) {
        const kept = withoutHandlers(entry, (each) => each.package === packageName);
        if (kept === undefined) slot.delete(key);
        else if (kept !== entry) slot.set(key, kept);
      }
    };
    const held = new Set(this.actions.keys());
    prune(this.actions);
    // [ADR-0150 D4, #31673] …and from every package coordinate's slot.
    for (const [coordinate, slot] of Array.from(this.packageActions.entries())) {
      prune(slot);
      if (slot.size === 0) this.packageActions.delete(coordinate);
    }
    // A key the removal emptied in the unqualified slot while another owner's
    // handler stays in its own coordinate's slot takes that handler back —
    // the very entry that slot holds, so `coordinateOfUnqualified` still
    // finds it — the last coordinate holding the key, in the order the
    // slots were created (not the last registration of this key). Left
    // empty, a call that names no package answered "not found" for an action
    // a remaining owner still holds; it now runs one remaining holder's
    // handler. While two or more packages still hold the key the bare call
    // is refused naming them ({@link unqualifiedHandler}) whichever entry
    // this restores.
    for (const key of held) {
      if (this.actions.has(key)) continue;
      let remaining: ActionHandlerEntry | undefined;
      for (const slot of this.packageActions.values()) remaining = slot.get(key) ?? remaining;
      if (remaining !== undefined) this.actions.set(key, remaining);
    }
  }

  /**
   * [ADR-0150 D4] Unbind the environment's own handlers whose key `heldByPackage`
   * says a package ships, and nothing else there: the package's handler and a
   * customization of it stay as they are. For the engine plugin, which knows
   * every package of the boot at `kernel:bootstrapped`. A key emptied in the
   * unqualified slot takes back the handler of host code, a plugin or a package
   * that holds it in its own coordinate's slot, as {@link removeActionsByPackage}
   * restores one, and never one the authored-action resync bound: a stored row
   * does not run in the place of a package's action that has no handler.
   */
  static removeEnvironmentActions(this: Pick<ActionsHost, 'actions' | 'packageActions'>, heldByPackage: (objectName: string, actionName: string) => boolean): void {
    const slot = this.packageActions.get(ENVIRONMENT_ACTION_COORDINATE);
    for (const [key, own] of Array.from(slot ?? [])) {
      const at = key.indexOf(':');
      if (own.override === true || !heldByPackage(key.slice(0, at), key.slice(at + 1))) continue;
      slot!.delete(key);
      let left = withoutHandlers(this.actions.get(key), (each) => each.handler === own.handler);
      if (left === undefined) {
        for (const each of this.packageActions.values()) {
          const held = each.get(key);
          if (held !== undefined && held.package !== ENVIRONMENT_ACTION_OWNER) left = held;
        }
      }
      if (left === undefined) this.actions.delete(key);
      else this.actions.set(key, left);
    }
    if (slot?.size === 0) this.packageActions.delete(ENVIRONMENT_ACTION_COORDINATE);
  }

  /** The body of `ObjectQL#setActionActivationStore`; the method's docblock there is its contract. */
  static setActionActivationStore(this: Pick<ActionsHost, 'actionActivation'>, store: ActionActivationStore): void {
    this.actionActivation.attach(store);
  }

  /** The body of `ObjectQL#hydrateActionActivations`; the method's docblock there is its contract. */
  static async hydrateActionActivations(this: Pick<ActionsHost, 'actionActivation'>): Promise<string[]> {
    return this.actionActivation.hydrate();
  }

  /** The body of `ObjectQL#isActionEnabled`; the method's docblock there is its contract. */
  static isActionEnabled(this: Pick<ActionsHost, 'actionActivation'>, actionName: string): boolean {
    return this.actionActivation.isEnabled(actionName);
  }

  /** The body of `ObjectQL#listDisabledActions`; the method's docblock there is its contract. */
  static listDisabledActions(this: Pick<ActionsHost, 'actionActivation'>): string[] {
    return this.actionActivation.disabledNames();
  }

  /** The body of `ObjectQL#getDisabledActions`; the method's docblock there is its contract. */
  static getDisabledActions(this: Pick<ActionsHost, 'actionActivation'>): string[] | undefined {
    return this.actionActivation.durable ? this.actionActivation.disabledNames() : undefined;
  }

  /** The body of `ObjectQL#describeDisabledAction`; the method's docblock there is its contract. */
  static describeDisabledAction(this: Pick<ActionsHost, 'actionActivation' | 'logger' | 'registry'>, actionName: string): string {
    this.logger.info(
      `ACTION_DISABLED: packaged action '${actionName}' refused — it is switched off in the activation ledger ` +
        '(sys_metadata_activation, ADR-0126 §8 item 2).',
      { action: actionName, refusal: 'ACTION_DISABLED' },
    );
    // [objectstack#34724, ruling 6944409840] A platform (kernel-package)
    // action has no switch in Studio, so its sentence names the activation
    // door; the package is the one the ledger row names, judged by the
    // registry's installed manifest.
    const packageId = this.actionActivation.disabledPackageOf(actionName);
    const platform = packageId !== undefined && isKernelPackageScope(this.registry.getPackage(packageId)?.manifest);
    return this.actionActivation.describeDisabled(actionName, platform);
  }

  /** The body of `ObjectQL#setActionActive`; the method's docblock there is its contract. */
  static async setActionActive(this: Pick<ActionsHost, 'actionActivation'>, row: ActionActivationRow, options?: ActionActivationWriteOptions): Promise<void> {
    await this.actionActivation.setActive(row, options);
  }
}
