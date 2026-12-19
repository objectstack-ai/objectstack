// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * # Which skill each name in a customer agent's `skills[]` means (ADR-0150 D3, ADR-0164 D1)
 *
 * The one judgement every door that admits or runs a customer agent asks of
 * the names its `skills[]` lists, so they cannot disagree:
 *
 *  - the publish door and the build (`customerAgentBoundViolations`,
 *    `@objectstack/lint`): an agent whose skill would not resolve is refused
 *    where it is written, naming the skill and the reason;
 *  - Studio's skill picker (`ref-multi:skill`, `@object-ui/app-shell`): it
 *    offers the names that resolve for the agent's package over the served
 *    skill list. That list hides a platform skill behind a same-named
 *    package's stored row, which the door reads unfolded, so the picker can
 *    differ from the door in that one case (objectstack#41812);
 *  - the run (the hosted runtime's run door, its draft gate and its background
 *    executor): a name that does not resolve fails the run, nothing written.
 *
 * Before this module the publish door refused only a name no skill carried,
 * and the run resolved by D3: an agent the door admitted could fail every run
 * (a skill held only by an undeclared package, by two packages in reach, or a
 * platform skill beside a package's). One rule now, here.
 *
 * ## The rule
 *
 * The caller is the agent's own package `P` (its record's binding). Its
 * **group** is `P`, the base app `P` customizes when `P` is a customization
 * pair, and every customization pair of that base ({@link agentSkillCallerScope}:
 * `pairsOf`, the one pair lookup, ADR-0146 D3). Each name resolves to:
 *
 *  1. **`P`'s own skill**;
 *  2. else **the one skill a member of its group holds** (an agent in
 *     `X.custom` names `X`'s shipped skill, an agent in `X` its pair's), and
 *     two group members holding it is ambiguous;
 *  3. else **the unique holder in the group's resolution closure**
 *     (`packageResolutionClosure` of each member, the group itself left out),
 *     a platform skill of the name counted beside it — the one rule,
 *     `resolvePackageScopedHolders` (D3 steps 2 and 3), ⛔ never a copy of it.
 *
 * An agent bound to no package resolves environment-wide (D3's caller with no
 * package). A name that reaches no skill is **unresolved**, with a reason:
 *
 * | reason | when |
 * |:--|:--|
 * | `not-found` | nothing active holds it |
 * | `inactive` | the agent's own package (step 1) or its one group holder (step 2) holds it switched off; for an agent bound to no package, the environment does |
 * | `outside-closure` | only packages outside the group's closure hold it |
 * | `ambiguous-in-closure` | two group members, or two holders in reach, or one beside a platform skill of the name |
 * | `wrong-surface` | it resolved to a skill of another surface than the agent's |
 * | `unreadable` | the host could not read who holds it, or the package list |
 *
 * ## An inactive own skill still holds the name (maintainer ruling A)
 *
 * The maintainer ruled (option A, recorded on objectstack-ai/cloud#5879 under
 * the cloud#5023 decision record, question 12): an agent's own package — or
 * its one group holder — that holds a skill switched off still holds the
 * name. The name is `inactive`, the run fails and writes nothing, and the
 * publish door refuses it: switching a skill off never hands the name to a
 * dependency's or the platform's skill of the same name, silently. Option B
 * (the name falls through to the next step) is not done. An agent bound to no
 * package has the environment as its home, so the environment's own skill
 * switched off holds the name for it the same way (decided on the contract
 * review of objectstack#41779). Every other inactive item (a dependency's,
 * the platform's, the environment's for an agent in a package) holds nothing.
 *
 * ## Pure
 *
 * The holders and the closure come from the caller: a host reads its registry
 * and store, the publish door its catalog, Studio the served lists. Nothing
 * here reads a registry ({@link agentSkillHoldersFromRows} buckets rows a
 * caller already holds).
 */

import { SkillSchema } from '@objectstack/spec/ai';
import { customizationBasePackageId, stripReadDecorations } from '@objectstack/spec/kernel';
import { installedManifestsOf, pairsOf } from './customization-pair-lookup.js';
import { packageResolutionClosure, type PackageClosureRegistry } from './package-closure.js';
import { resolvePackageScopedHolders, RUNTIME_COMPATIBILITY_PACKAGE_ID } from './package-scoped-resolution.js';

/** One holder's skill of a name, and whether it is switched on. */
export interface AgentSkillHolding<T> {
  readonly item: T;
  readonly active: boolean;
}

/**
 * Who holds one skill name. `platform` is the platform's own skill (code the
 * runtime registers, owned by no package); `environment` an item authored in
 * the environment and bound to no package. Each holder holds a name once.
 */
export interface AgentSkillHolders<T> {
  /** Every package holding the name, active or not, in the store's order. */
  readonly packages: ReadonlyMap<string, AgentSkillHolding<T>>;
  readonly platform?: AgentSkillHolding<T>;
  readonly environment?: AgentSkillHolding<T>;
  /** An item of the name whose package binding the host could not read. */
  readonly unreadableBinding?: boolean;
}

/** Why a name resolved to no skill (see the module's table). */
export type AgentSkillUnresolvedReason =
  | 'not-found'
  | 'inactive'
  | 'outside-closure'
  | 'ambiguous-in-closure'
  | 'wrong-surface'
  | 'unreadable';

/** How a resolved name was reached. */
export type AgentSkillResolutionStep = 'own' | 'pair' | 'closure' | 'platform' | 'environment';

/** What one name resolves to. */
export type AgentSkillNameResolution<T> =
  | {
      readonly status: 'resolved';
      readonly name: string;
      readonly item: T;
      /** The holding package for `own`, `pair` and `closure`; absent for the platform and the environment. */
      readonly packageId?: string;
      readonly via: AgentSkillResolutionStep;
    }
  | {
      readonly status: 'unresolved';
      readonly name: string;
      readonly reason: AgentSkillUnresolvedReason;
      /** The holders the rule saw: package ids, `platform` or `environment`. */
      readonly candidates: readonly string[];
    };

/**
 * The agent's package as a caller: its group (itself, the base it customizes,
 * that base's pairs) and the packages its group may reach (`reach`, the group
 * left out). `reach` is `'unreadable'` when the host could not read its
 * packages, and is asked only when a name needs step 3.
 */
export interface AgentSkillCallerScope {
  /** The agent's package; `undefined` for an agent bound to no package. */
  readonly callerPackageId: string | undefined;
  readonly group: ReadonlySet<string>;
  reach(): ReadonlySet<string> | 'unreadable';
}

/** The value `_packageId` carries for a row rehydrated from `sys_metadata`: no package. */
const OVERLAY_PROVENANCE_SENTINEL = 'sys_metadata';

/**
 * A package id, or `undefined` for none: absent, empty, the overlay sentinel,
 * or the runtime compatibility id. It reads both a caller and a holder.
 * `resolvePackageScopedHolders` reads the two "no package" spellings on the
 * caller side only; on the holder side this reading matches `packHolderOf`
 * (`@objectstack/mcp`) and `packageIdOfItem` (`@objectstack/service-knowledge`):
 * a row stamped with the runtime compatibility id holds its name as the
 * environment's, bound to no package.
 */
export function agentSkillPackageOf(id: unknown): string | undefined {
  return typeof id === 'string' && id !== '' && id.toLowerCase() !== OVERLAY_PROVENANCE_SENTINEL && id !== RUNTIME_COMPATIBILITY_PACKAGE_ID
    ? id
    : undefined;
}

/**
 * The {@link AgentSkillCallerScope} of an agent bound to `callerPackageId`,
 * over a package registry (the host's, or Studio's served package list): the
 * group through `pairsOf` (ADR-0146 D3) and the reach through
 * `packageResolutionClosure` (ADR-0150 D3 step 2). A registry that throws
 * while it is read makes `reach` `'unreadable'`.
 */
export function agentSkillCallerScope(
  callerPackageId: string | null | undefined,
  registry: PackageClosureRegistry,
): AgentSkillCallerScope {
  const caller = agentSkillPackageOf(callerPackageId);
  if (caller === undefined) return { callerPackageId: undefined, group: new Set(), reach: () => new Set() };
  const base = customizationBasePackageId(caller) ?? caller;
  let group: Set<string>;
  try {
    group = new Set([caller, base, ...pairsOf(base, installedManifestsOf(registry))]);
  } catch {
    group = new Set([caller, base]);
  }
  // A registry that cannot produce a package cannot say what a package declares:
  // its closure would read as the package alone, refusing every dependency's
  // skill as outside it. That is a read the host could not make, not an answer.
  let reach: ReadonlySet<string> | 'unreadable' | undefined = typeof registry?.getPackage === 'function' ? undefined : 'unreadable';
  return {
    callerPackageId: caller,
    group,
    reach: () => {
      if (reach !== undefined) return reach;
      try {
        const out = new Set<string>();
        for (const id of group) for (const r of packageResolutionClosure(registry, id)) out.add(r);
        for (const id of group) out.delete(id);
        reach = out;
      } catch {
        reach = 'unreadable';
      }
      return reach;
    },
  };
}

/** A skill's surface; an absent one is the schema default `ask`. */
function surfaceOf(item: unknown): string {
  const surface = (item as { surface?: unknown } | null | undefined)?.surface;
  return typeof surface === 'string' && surface !== '' ? surface : 'ask';
}

/**
 * Resolve one name of a customer agent's `skills[]` by the module's rule.
 * `agentSurface` is the agent's own (default `ask`); a skill binds to it when
 * its surface is the same or `both`. `skillSurfaceOf` reads an item's surface
 * (default: its `surface` key, `ask` when absent).
 */
export function resolveAgentSkillName<T>(
  name: string,
  holders: AgentSkillHolders<T>,
  scope: AgentSkillCallerScope,
  options: { agentSurface?: string; skillSurfaceOf?: (item: T) => string } = {},
): AgentSkillNameResolution<T> {
  const agentSurface = options.agentSurface ?? 'ask';
  const surface = options.skillSurfaceOf ?? surfaceOf;
  const unresolved = (reason: AgentSkillUnresolvedReason, candidates: readonly string[] = []): AgentSkillNameResolution<T> =>
    ({ status: 'unresolved', name, reason, candidates });
  const resolved = (item: T, via: AgentSkillResolutionStep, packageId?: string): AgentSkillNameResolution<T> => {
    const s = surface(item);
    if (s !== 'both' && s !== agentSurface) {
      return unresolved('wrong-surface', [packageId ?? (via === 'environment' ? 'environment' : 'platform')]);
    }
    return { status: 'resolved', name, item, via, ...(packageId !== undefined ? { packageId } : {}) };
  };

  const caller = scope.callerPackageId;
  if (caller !== undefined) {
    // Step 1 — the agent's own package. Switched off, it still holds the name (ruling A).
    const own = holders.packages.get(caller);
    if (own !== undefined) return own.active ? resolved(own.item, 'own', caller) : unresolved('inactive', [caller]);
    // Step 2 — the one member of its group that holds it.
    const paired = [...holders.packages.keys()].filter((id) => scope.group.has(id));
    if (paired.length > 1) return unresolved('ambiguous-in-closure', paired);
    if (paired.length === 1) {
      const held = holders.packages.get(paired[0])!;
      return held.active ? resolved(held.item, 'pair', paired[0]) : unresolved('inactive', paired);
    }
  }
  else if (holders.environment !== undefined && !holders.environment.active) {
    // An agent bound to no package: the environment is its home, so its own
    // skill switched off holds the name as ruling A's own package does.
    return unresolved('inactive', ['environment']);
  }
  if (holders.unreadableBinding) return unresolved('unreadable');

  // Step 3 — the one rule over the ACTIVE holders outside the group.
  const active = [...holders.packages].filter(([id, h]) => h.active && !scope.group.has(id)).map(([id]) => id);
  const platform = holders.platform?.active ? holders.platform.item : undefined;
  const environment = holders.environment?.active ? holders.environment.item : undefined;
  let reach: ReadonlySet<string> = new Set();
  if (caller !== undefined && active.length > 0) {
    const read = scope.reach();
    if (read === 'unreadable') return unresolved('unreadable');
    reach = read;
  }
  const resolution = resolvePackageScopedHolders<{ item: T; packageId?: string; via: AgentSkillResolutionStep }>(
    { type: 'skill', name, callerPackageId: caller ?? null },
    {
      packageHolders: active,
      packageItem: (id) => ({ item: holders.packages.get(id)!.item, packageId: id, via: 'closure' }),
      environmentItem: () => (environment !== undefined ? { item: environment, via: 'environment' } : undefined),
      platformItem: () => (platform !== undefined ? { item: platform, via: 'platform' } : undefined),
    },
    () => reach,
  );
  if (resolution.status === 'not-found') return unresolved('not-found');
  if (resolution.status === 'refused') {
    return unresolved(
      resolution.reason === 'outside-closure' ? 'outside-closure' : 'ambiguous-in-closure',
      resolution.candidates.map((c) => (c.kind === 'package' ? c.packageId : c.kind)),
    );
  }
  return resolved(resolution.item.item, resolution.item.via, resolution.item.packageId);
}

/** Every name of `names`, each once, resolved by {@link resolveAgentSkillName}. */
export function resolveAgentSkillNames<T>(
  names: readonly string[],
  holdersOf: (name: string) => AgentSkillHolders<T>,
  scope: AgentSkillCallerScope,
  options: { agentSurface?: string; skillSurfaceOf?: (item: T) => string } = {},
): AgentSkillNameResolution<T>[] {
  return [...new Set(names)].map((name) => resolveAgentSkillName(name, holdersOf(name), scope, options));
}

/** The provenance the platform's own items carry (`_provenance: 'platform'`). */
const PLATFORM_PROVENANCE = 'platform';

/**
 * The holders of every skill name in `rows`, as the run reads them: a row's
 * `_packageId` (or the stored `package_id`) is its package; a package-less row
 * stamped `_provenance: 'platform'` is the platform's; any other package-less
 * row is the environment's. `active: false` switches a row off.
 *
 * - A row the skill schema does not parse holds nothing: the run drops it
 *   before it reads a holder.
 * - A holder holds a name once, and an active row of it wins over a
 *   switched-off one (one package's off-then-on rows read as on, as the run
 *   reads them); otherwise its first row wins.
 * - A row carrying both a package and the platform's stamp is the platform's
 *   skill served in that package's slot: the served list folds a package-less
 *   platform row into the slot of a package that ships the name. It holds the
 *   name for both, as the run reads the package's slot from the list and the
 *   platform's skill from its own catalog.
 */
export function agentSkillHoldersFromRows(rows: readonly unknown[]): (name: string) => AgentSkillHolders<Record<string, unknown>> {
  type Holding = AgentSkillHolding<Record<string, unknown>>;
  const byName = new Map<string, { packages: Map<string, Holding>; platform?: Holding; environment?: Holding }>();
  const better = (held: Holding | undefined, next: Holding): Holding => (held === undefined || (!held.active && next.active) ? next : held);
  for (const row of rows) {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) continue;
    const r = row as Record<string, unknown>;
    const name = typeof r.name === 'string' && r.name !== '' ? r.name : undefined;
    if (name === undefined) continue;
    // A served row carries read decorations (`_diagnostics` on every REST list row) and a stored
    // row its `package_id` column, read below as its package; neither is the skill's body.
    const { package_id: _column, ...body } = stripReadDecorations(r) as Record<string, unknown>;
    if (!SkillSchema.safeParse(body).success) continue;
    let h = byName.get(name);
    if (!h) byName.set(name, (h = { packages: new Map() }));
    const holding = { item: r, active: r.active !== false };
    const packageId = agentSkillPackageOf(r._packageId) ?? agentSkillPackageOf(r.package_id);
    if (packageId !== undefined) h.packages.set(packageId, better(h.packages.get(packageId), holding));
    if (r._provenance === PLATFORM_PROVENANCE) h.platform = better(h.platform, holding);
    else if (packageId === undefined) h.environment = better(h.environment, holding);
  }
  const none: AgentSkillHolders<Record<string, unknown>> = { packages: new Map() };
  return (name) => byName.get(name) ?? none;
}

/**
 * One sentence for an unresolved name, for an author: what the agent names,
 * why it does not resolve, and the holders the rule saw.
 */
export function agentSkillUnresolvedSentence(u: Extract<AgentSkillNameResolution<unknown>, { status: 'unresolved' }>): string {
  const holders = u.candidates.map((c) => (c === 'platform' ? 'the platform' : c === 'environment' ? 'this environment' : `"${c}"`)).join(', ');
  switch (u.reason) {
    case 'not-found':
      return `skill "${u.name}" does not exist here, so the agent would run without it`;
    case 'inactive':
      return u.candidates.length === 1 && u.candidates[0] === 'environment'
        ? `skill "${u.name}" is switched off in this environment, the home of an agent bound to no package, so its runs fail; no other skill of that name takes its place`
        : `skill "${u.name}" is switched off in ${holders}, the agent's own package, so its runs fail; no other skill of that name takes its place`;
    case 'outside-closure':
      return `skill "${u.name}" is held only by ${holders}, outside the dependencies the agent's package declares, so its runs fail`;
    case 'ambiguous-in-closure':
      return `skill "${u.name}" is held by more than one holder the agent's package reaches (${holders}), so its runs fail`;
    case 'wrong-surface':
      return `skill "${u.name}" resolves to a skill of another surface${holders ? ` (in ${holders})` : ''}; a customer agent takes \`ask\`-surface skills only`;
    case 'unreadable':
      return `skill "${u.name}" could not be checked: who holds it could not be read`;
  }
}

/** The one thing an author can do about an unresolved name. */
export function agentSkillUnresolvedHint(reason: AgentSkillUnresolvedReason): string {
  switch (reason) {
    case 'not-found':
      return 'Name a skill this environment holds, or publish the skill first.';
    case 'inactive':
      return 'Switch the skill on, or remove it from the agent.';
    case 'outside-closure':
      return "Declare a dependency on the package that ships the skill in the agent's package manifest, or name a skill of the agent's own package.";
    case 'ambiguous-in-closure':
      return 'Keep one skill of that name in reach of the agent\'s package, or name another skill.';
    case 'wrong-surface':
      return "Name an `ask`-surface skill, or set the skill's `surface` to 'ask' or 'both'.";
    case 'unreadable':
      return 'Publish again; if it persists, the server could not read its skills or packages.';
  }
}
