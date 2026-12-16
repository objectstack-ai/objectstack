// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `oidcProviders` entries a plugin adds after `AuthPlugin` has built its
 * manager: the body of `AuthManager.addOidcProvider`, and the merge
 * `applyConfigPatch` runs so a later whole-list patch keeps them.
 *
 * ## Why the manager is the seam
 *
 * `AuthPlugin.init` fires `auth:configure` and then builds the manager. A
 * plugin that hooks `auth:configure` in its own `init` is only heard when it
 * registers before `AuthPlugin`, and the kernel keeps registration order
 * between plugins with no edge between them (ADR-0116 has no "before"
 * primitive). A plugin that declares `dependencies: ['com.objectstack.auth']`
 * is ordered after `AuthPlugin` by the kernel, so the manager is registered
 * as the `auth` service when its `init` runs; it adds its entry there:
 *
 * ```ts
 * async init(ctx) {
 *   ctx.getService<AuthManager>('auth').addOidcProvider(entry);
 * }
 * ```
 *
 * ## Two lists, one served
 *
 * The manager keeps the deployment's own list (the operator list: the
 * plugin's `oidcProviders` option, what `auth:configure` handlers added, and
 * every later `applyConfigPatch({ oidcProviders })`) apart from the entries
 * plugins contributed. What it serves, in `config.oidcProviders` where every
 * reader already looks, is the operator list followed by the contributions in
 * the order they were added ({@link effectiveOidcProviders}). A patch that
 * replaces `oidcProviders` replaces the operator list only, so contributions
 * survive it.
 *
 * **An id clash is the operator's.** When the operator list holds an entry
 * with a contribution's `providerId`, the operator's entry is served and the
 * contribution is not: the deployment decides how its people sign in. The
 * contribution is kept, reported once at `warn`, and answered as
 * `{ served: false }` by the add; it is served again if a later patch drops
 * the operator's entry. Two contributions of one id are refused at the second
 * add: there is no owner to let win.
 *
 * ## The same checks as the boot path
 *
 * The entry is judged alone first, by the two checks the constructor runs
 * (`assertOidcProviderEntries`, `assertIdentityLinkConfig`), so a contribution
 * the operator's entry hides is still refused when it is invalid; the add
 * then goes through `applyConfigPatch`, which runs both on the merged list
 * and drops a built or in-flight auth instance so the next request is served
 * with the entry. A refused add leaves nothing behind.
 */

import { assertIdentityLinkConfig } from './identity-link.js';
import { assertOidcProviderEntries, type OidcProviderEntry } from './oidc-provider-entries.js';

/** What {@link addOidcProvider} answers. */
export interface OidcProviderContribution {
  /** The contributed entry's `providerId`. */
  providerId: string;
  /**
   * Whether the entry is served. `false` when the deployment's own
   * `oidcProviders` holds an entry of the same id, which is served instead.
   */
  served: boolean;
}

/** The manager's two lists (see the module docblock). */
export interface OidcContributionState {
  /** The deployment's own list: the constructor's, then every `oidcProviders` patch. */
  operator: OidcProviderEntry[] | undefined;
  /** The entries plugins added, in add order. */
  readonly contributed: OidcProviderEntry[];
  /** The contributed ids the last settle found hidden by an operator entry, so each is reported once. */
  reportedHidden: ReadonlySet<string>;
}

/** The state of a manager built with `operator` as its `oidcProviders`. */
export function newOidcContributionState(operator: OidcProviderEntry[] | undefined): OidcContributionState {
  return { operator, contributed: [], reportedHidden: new Set() };
}

const idOf = (entry: unknown): unknown => (entry as { providerId?: unknown } | null | undefined)?.providerId;

/**
 * The list the manager serves: the operator list, then each contribution whose
 * id the operator list does not hold. With no contribution it is the operator
 * list itself, the same array.
 */
export function effectiveOidcProviders(
  operator: OidcProviderEntry[] | undefined,
  contributed: readonly OidcProviderEntry[],
): { entries: OidcProviderEntry[] | undefined; hidden: string[] } {
  if (contributed.length === 0) return { entries: operator, hidden: [] };
  const operatorIds = new Set((operator ?? []).map(idOf));
  const served = contributed.filter((entry) => !operatorIds.has(entry.providerId));
  const hidden = contributed.filter((entry) => operatorIds.has(entry.providerId)).map((entry) => entry.providerId);
  return { entries: [...(operator ?? []), ...served], hidden };
}

/** The contributions the manager serves now (see {@link effectiveOidcProviders}). */
export function servedOidcContributions(state: OidcContributionState): OidcProviderEntry[] {
  const operatorIds = new Set((state.operator ?? []).map(idOf));
  return state.contributed.filter((entry) => !operatorIds.has(entry.providerId));
}

/**
 * Record a patch's `oidcProviders` as the operator list once the patch has
 * been applied, and report each contribution it newly hides, once.
 */
export function settleOidcContributions(
  state: OidcContributionState,
  operator: OidcProviderEntry[] | undefined,
  warn: (message: string) => void,
): void {
  state.operator = operator;
  const { hidden } = effectiveOidcProviders(operator, state.contributed);
  for (const id of hidden) {
    if (state.reportedHidden.has(id)) continue;
    warn(
      `[auth] The oidcProviders entry "${id}" a plugin added is not served: the deployment's own oidcProviders ` +
        'entry of that id is served instead. Remove one of the two, or give the plugin\'s entry another providerId.',
    );
  }
  state.reportedHidden = new Set(hidden);
}

/** The manager members {@link addOidcProvider} reads. */
export interface OidcContributionHost {
  readonly oidcContributions: OidcContributionState;
  applyConfigPatch(patch: { oidcProviders: OidcProviderEntry[] | undefined }): void;
}

/** The body of `AuthManager.addOidcProvider` (see the module docblock). */
export function addOidcProvider(this: OidcContributionHost, entry: OidcProviderEntry): OidcProviderContribution {
  const providerId = idOf(entry);
  if (typeof providerId !== 'string' || providerId === '') {
    throw new Error('[auth] addOidcProvider: the entry has no providerId. Give it the id its sign-in button and callback use.');
  }
  const state = this.oidcContributions;
  if (state.contributed.some((held) => held.providerId === providerId)) {
    throw new Error(
      `[auth] addOidcProvider: a plugin already added the oidcProviders entry "${providerId}". Two plugins cannot ` +
        'both own one provider id: give one of them another providerId.',
    );
  }
  // Judged alone first, so an entry the operator's own entry hides is refused
  // all the same when it is invalid; then on the merged list, by the patch.
  assertOidcProviderEntries([entry]);
  assertIdentityLinkConfig({ oidcProviders: [entry] });
  state.contributed.push(entry);
  try {
    this.applyConfigPatch({ oidcProviders: state.operator });
  } catch (error) {
    state.contributed.pop();
    throw error;
  }
  return { providerId, served: !(state.operator ?? []).some((held) => idOf(held) === providerId) };
}
