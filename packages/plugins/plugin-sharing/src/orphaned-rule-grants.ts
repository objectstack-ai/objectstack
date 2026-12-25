// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which `source: 'rule'` grants name a rule that is served nowhere, for the
 * boot's sweep (`SharingRuleService.sweepOrphanedRuleGrants`).
 *
 * ## What is read
 *
 * A grant is judged by its `source_id` and, for a rule served in named
 * organizations only, by its `organization_id`. Both have few different values
 * however many grants there are, so the database is asked for the different
 * values, and only the grants of the values nobody serves are read:
 *
 * - one grouped read of `source_id` over every rule grant, which the
 *   `(source, source_id)` index answers alone;
 * - one grouped read of `organization_id` per rule that is served in named
 *   organizations only and holds grants;
 * - the orphans themselves, in keyset pages.
 *
 * So the rows that reach this process follow the number of rules and of
 * orphans, never the number of grants.
 *
 * ## When every grant is read instead
 *
 * A grouped read groups by the DATABASE's equality, and the rules are matched by
 * JavaScript's. On a table whose text columns fold case or trailing spaces (a
 * MySQL table created before the exact text collation), one group can hold a
 * served rule's grants and an orphan spelled almost like it, under either name.
 * {@link groupsAreExact} asks the database whether it folds; where it does, or
 * the answer is not clear, every rule grant is read, page by page. An engine with
 * no `aggregate` is read that way too. Either way each row is judged once more
 * by its own values, so a served rule's grant is never answered as an orphan.
 *
 * ## All or nothing
 *
 * Nothing is written here, and a read that fails rejects the whole answer.
 */

import { keysetPages, type KeysetReadPort } from './declared-rule-reconcile.js';

/** The reads the search makes, every one in the system context. */
export interface OrphanedRuleGrantPort extends KeysetReadPort {
  /** A grouped read of `sys_record_share`. Absent on an engine that has none. */
  aggregate?(query: Record<string, unknown>): Promise<unknown>;
}

/** Where the rules that exist are served. */
export interface ServedRules {
  /** The `source_id`s whose grants are live in every organization. */
  everywhere: ReadonlySet<string>;
  /** Of the other `source_id`s, the organizations each is live in. */
  inOrganizations: ReadonlyMap<string, ReadonlySet<string>>;
}

export interface OrphanedRuleGrant {
  id: string;
  /** `null` on a grant that names no rule. */
  sourceId: string | null;
}

const RULE_GRANTS = { source: 'rule' };

/** Values named by one `$in`, for portability across drivers. */
const NAMES_PER_READ = 200;

/** Every rule grant no served rule claims. */
export async function findOrphanedRuleGrants(port: OrphanedRuleGrantPort, served: ServedRules): Promise<OrphanedRuleGrant[]> {
  const orphans: OrphanedRuleGrant[] = [];
  for (const scope of (await orphanedScopes(port, served)) ?? [{}]) {
    const pages = keysetPages(port, 'sys_record_share', { ...RULE_GRANTS, ...scope }, ['id', 'source_id', 'organization_id']);
    for await (const page of pages) {
      for (const grant of page) {
        if (isServed(served, grant.source_id, grant.organization_id)) continue;
        orphans.push({ id: String(grant.id), sourceId: grant.source_id == null ? null : String(grant.source_id) });
      }
    }
  }
  return orphans;
}

/**
 * A grant with no `source_id` names no rule that could ever re-grant it, so it
 * is as orphaned as one whose rule is gone.
 */
function isServed(served: ServedRules, sourceId: unknown, organizationId: unknown): boolean {
  if (sourceId == null) return false;
  return served.everywhere.has(String(sourceId))
    || served.inOrganizations.get(String(sourceId))?.has(String(organizationId)) === true;
}

/** The filters that together hold every orphan, or `null` when grouped reads cannot tell them. */
async function orphanedScopes(port: OrphanedRuleGrantPort, served: ServedRules): Promise<Record<string, unknown>[] | null> {
  if (!port.aggregate) return null;
  const sourceIds = await distinct(port, {}, 'source_id');
  if (!(await groupsAreExact(port, sourceIds))) return null;
  const gone: (string | null)[] = [];
  const scopes: Record<string, unknown>[] = [];
  for (const sourceId of sourceIds) {
    if (sourceId !== null && served.everywhere.has(sourceId)) continue;
    if (sourceId === null || !served.inOrganizations.has(sourceId)) {
      gone.push(sourceId);
      continue;
    }
    const organizations = await distinct(port, { source_id: sourceId }, 'organization_id');
    const unserved = organizations.filter((organizationId) => !isServed(served, sourceId, organizationId));
    scopes.push(...holding('organization_id', unserved).map((scope) => ({ source_id: sourceId, ...scope })));
  }
  return [...holding('source_id', gone), ...scopes];
}

/** The filters that match the rows whose `field` holds one of `values`. */
function holding(field: string, values: readonly (string | null)[]): Record<string, unknown>[] {
  const named = values.filter((value): value is string => value !== null);
  const filters: Record<string, unknown>[] = named.length < values.length ? [{ [field]: null }] : [];
  for (let i = 0; i < named.length; i += NAMES_PER_READ) filters.push({ [field]: { $in: named.slice(i, i + NAMES_PER_READ) } });
  return filters;
}

/** The different values of `field` over the rule grants `scope` matches, `null` among them. */
async function distinct(port: OrphanedRuleGrantPort, scope: Record<string, unknown>, field: string): Promise<(string | null)[]> {
  const groups = await port.aggregate!({ where: { ...RULE_GRANTS, ...scope }, groupBy: [field] });
  if (!Array.isArray(groups)) {
    throw new Error(
      `[sharing-rule] the grouped read of sys_record_share by '${field}' answered ${typeof groups}, not its groups, ` +
        'so the orphaned rule grants cannot be told from the live ones',
    );
  }
  return groups.map((group) => (group[field] == null ? null : String(group[field])));
}

/**
 * Whether this database keeps values apart that differ only by case or by a
 * trailing space. Asked by reading one stored `source_id` under spellings that
 * are not it: an exact database finds no grant (one index lookup), one that
 * folds finds the stored value's own. The columns of one table share a
 * collation, so the answer holds for `organization_id` too.
 *
 * A grant really stored under such a spelling answers "not exact" as well,
 * which costs time and nothing else.
 */
async function groupsAreExact(port: OrphanedRuleGrantPort, sourceIds: readonly (string | null)[]): Promise<boolean> {
  const stored = sourceIds.filter((id): id is string => id !== null);
  if (stored.length === 0) return true;
  const asked = stored.find((id) => id.toUpperCase() !== id.toLowerCase()) ?? stored[0];
  const respelled = [asked.toUpperCase(), asked.toLowerCase(), `${asked} `].filter((spelling) => spelling !== asked);
  return (await distinct(port, { source_id: { $in: respelled } }, 'source_id')).length === 0;
}
