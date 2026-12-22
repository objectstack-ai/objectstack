// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The skills Studio's agent form offers (`ref-multi:skill`): the names that
 * resolve for the agent's package, and why each other name does not.
 *
 * The publish door and the hosted run judge an agent's `skills[]` by one rule,
 * `resolveAgentSkillName` in `@objectstack/metadata-core` (ADR-0150 D3 over
 * the agent's package; an own skill switched off still holds its name, and
 * for an agent bound to no package so does the environment's). The
 * picker asks the SAME function, over the skill list `GET /meta/skill` serves
 * (each row's `_packageId` / `_provenance: 'platform'`) and the package list
 * `GET /packages` serves. ⛔ The rule is not restated here: a disagreement
 * with the rule itself is fixed in metadata-core, where both callers get it.
 *
 * That list hides a platform skill behind a same-named package's own stored
 * row, so the picker also reads the platform's own skills, unfolded, as the
 * door does ({@link PLATFORM_SKILLS_PACKAGE}, objectstack#41812), and hands
 * both to the rule. ⛔ Leave that read out and the picker offers a name the
 * door refuses as two holders, and flags a built-in skill the door admits.
 * A server that predates the read answers it with an empty list, and one that
 * cannot answer it leaves the served list alone to judge by: the picker is
 * advice, and the publish door decides.
 *
 * The module is imported lazily, as the other in-browser rule callers in this
 * package do, so the Console's first chunk does not carry it.
 */

import type { AgentSkillUnresolvedReason, PackageClosureRegistry } from '@objectstack/metadata-core';
import type { RegistryItemOption } from './widgets.js';
import type { ListedPackageManifest } from '../studio-design/packages-io.js';

/**
 * The `?package=` value `GET /meta/skill` lists the platform's own skills at
 * (`PLATFORM_SKILLS_ADDRESS`, `protocol-agent-skill-platform-rows.ts` in
 * `@objectstack/metadata-protocol`). No installed package can have this id.
 */
const PLATFORM_SKILLS_PACKAGE = '_platform';

/**
 * The skill list as the page's own client reads it: with no argument the
 * served list, with a package id the list scoped to it.
 */
type ListSkills = (packageId?: string) => Promise<unknown[]>;

/** The platform's own skills, by the read the module doc names; none when the server cannot answer it. */
async function readPlatformSkills(listSkills: ListSkills): Promise<unknown[]> {
  try {
    const rows = await listSkills(PLATFORM_SKILLS_PACKAGE);
    return Array.isArray(rows) ? rows : [];
  } catch (error) {
    console.warn('[agent skill picker] could not read the built-in skills; skills are judged by the served list alone:', error);
    return [];
  }
}

/** Where an offered skill comes from, for the second line under it. */
export type AgentSkillSource =
  | { kind: 'own' }
  | { kind: 'package'; packageId: string; packageName?: string }
  | { kind: 'platform' }
  | { kind: 'environment' };

/** What the picker reads: the offered names, where each comes from, and why every other listed name is refused. */
export interface AgentSkillCatalog {
  readonly options: RegistryItemOption[];
  readonly sources: ReadonlyMap<string, AgentSkillSource>;
  readonly refused: ReadonlyMap<string, AgentSkillUnresolvedReason>;
  /** The display label of every listed name that has one, offered or refused, so a flagged chip names the skill too. */
  readonly labels: ReadonlyMap<string, string>;
}

type RuleModule = Pick<
  typeof import('@objectstack/metadata-core'),
  'agentSkillCallerScope' | 'agentSkillHoldersFromRows' | 'resolveAgentSkillName'
>;

/**
 * Resolve every skill name `skillRows` carries for an agent bound to
 * `packageId` (none: an agent bound to no package, resolved environment-wide).
 * `manifests` is the served package list, kernel packages included.
 */
export function agentSkillCatalogOf(
  rule: RuleModule,
  skillRows: readonly unknown[],
  manifests: ReadonlyMap<string, ListedPackageManifest>,
  packageId: string | undefined,
): AgentSkillCatalog {
  const registry: PackageClosureRegistry = {
    getPackage: (id) => manifests.get(id),
    getAllPackages: () => [...manifests.values()],
  };
  const scope = rule.agentSkillCallerScope(packageId, registry);
  const holdersOf = rule.agentSkillHoldersFromRows(skillRows);
  const names = new Set<string>();
  const labels = new Map<string, string>();
  for (const row of skillRows) {
    const { name, label } = (row ?? {}) as { name?: unknown; label?: unknown };
    if (typeof name !== 'string' || name === '') continue;
    names.add(name);
    if (typeof label === 'string' && label !== '' && label !== name && !labels.has(name)) labels.set(name, label);
  }
  const options: RegistryItemOption[] = [];
  const sources = new Map<string, AgentSkillSource>();
  const refused = new Map<string, AgentSkillUnresolvedReason>();
  for (const name of [...names].sort((a, b) => a.localeCompare(b))) {
    const r = rule.resolveAgentSkillName(name, holdersOf(name), scope);
    if (r.status === 'unresolved') {
      refused.set(name, r.reason);
      continue;
    }
    const label = (r.item as { label?: unknown }).label;
    options.push({ name, ...(typeof label === 'string' && label !== '' ? { label } : {}) });
    if (r.via === 'platform') sources.set(name, { kind: 'platform' });
    else if (r.via === 'environment') sources.set(name, { kind: 'environment' });
    else if (r.via === 'own' || r.via === 'pair' || r.packageId === undefined) sources.set(name, { kind: 'own' });
    else {
      const packageName = manifests.get(r.packageId)?.name;
      sources.set(name, { kind: 'package', packageId: r.packageId, ...(packageName ? { packageName } : {}) });
    }
  }
  return { options, sources, refused, labels };
}

/**
 * Read the skill list and the platform's own skills (both through
 * `listSkills`), the package list and the rule, then
 * {@link agentSkillCatalogOf}. A failed read of the skill list or the package
 * list rejects: the picker shows it.
 */
export async function loadAgentSkillCatalog(
  listSkills: ListSkills,
  packageId: string | undefined,
  deps: {
    fetchManifests?: () => Promise<ReadonlyMap<string, ListedPackageManifest>>;
    loadRule?: () => Promise<RuleModule>;
  } = {},
): Promise<AgentSkillCatalog> {
  const fetchManifests =
    deps.fetchManifests ?? (async () => (await import('../studio-design/packages-io.js')).fetchListedPackageManifests());
  const loadRule = deps.loadRule ?? (() => import('@objectstack/metadata-core'));
  const [rows, platformRows, manifests, rule] = await Promise.all([listSkills(), readPlatformSkills(listSkills), fetchManifests(), loadRule()]);
  return agentSkillCatalogOf(rule, [...(Array.isArray(rows) ? rows : []), ...platformRows], manifests, packageId);
}
