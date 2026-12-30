// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The boot's recipient check for a DECLARED sharing rule: every grant the rule
 * made whose recipient the rule does not reach now is withdrawn.
 *
 * A stored rule is reconciled whole on every boot. A declared rule's records are
 * reconciled once per version (`declared-rule-backfill.ts`), because that reads
 * every record the rule matches. Its recipients are not part of its version, so
 * they are checked on every boot, and only they are: no record of the rule's
 * object is read, and no grant is created.
 *
 * ## Cost
 *
 * One grouped read answers who holds the rule's grants, per organization (its
 * rows are the distinct holders, not the grants). The holders are then judged
 * across every organization at once, a page of them at a time
 * ({@link DeclaredRuleRecipientCheckPort.reachAcross}): the reads grow with
 * holders, never with organizations. A `queue` recipient is the exception. An
 * organization may author its own queue, or its own members of a declared one,
 * so each organization that has holders costs one expansion there. A withdrawal
 * follows per 200 holders to withdraw from: a read of the ids it takes, and a
 * delete, or several where they hold many grants (`delete-in-parts.ts`). A
 * `field` rule's recipients are named on each record and follow that record's
 * own writes, and a `user` rule's
 * recipient is part of its version, so neither's holders are judged. Both kinds
 * name people, so a row of theirs that names a business unit (ADR-0170) is no
 * grant of the rule: one grouped read asks for such rows, and they are removed.
 * A rule for a business unit is asked about here only where its rows name people
 * (`unit-row-storage.ts`): a row that names the unit is then a holder the rule
 * does not reach, and goes. Where its rows name the unit, who is in it decides
 * nothing, and the rule is not checked (`unit-rule-rows.ts`).
 *
 * A boot checks many rules, so it asks who holds their grants once for all of
 * them ({@link readHoldersOfDeclaredRules}) and hands each rule its own rows
 * ({@link DeclaredRuleRecipientCheckPort.held}). A rule nobody holds then costs
 * no read of its own. Who a rule reaches is still read when that rule is
 * judged, after the holders were: a person given the position in between keeps
 * the grants.
 *
 * ## Failures
 *
 * A recipient that could not be read withdraws nothing from the holders judged
 * by that read: a page of holders, or an organization of a `queue` rule (the
 * graph services refuse rather than answer "nobody"). The others are still
 * checked, and the first error is rethrown.
 */

import type { SharingRuleRow } from '@objectstack/spec/contracts';
import { UNIT_WORDS } from './unit-rule-pass.js';

/** Recipients named by one `$in`, for portability across drivers. */
const DELETE_CHUNK = 200;

/** Holders judged by one {@link DeclaredRuleRecipientCheckPort.reachAcross} call, for the same reason. */
export const REACH_PAGE = 500;

/** Rules named by one grouped read of {@link readHoldersOfDeclaredRules}, for the same reason. */
const RULES_PAGE = 200;


/** One holder of a rule's grants: the recipient, and the organization the grants are stamped with. */
export interface DeclaredRuleHolder {
  organization_id?: unknown;
  recipient_id?: unknown;
}

/** Does the rule reach `user` in `organization`? */
export type RecipientReach = (organization: string, user: string) => boolean;

export interface DeclaredRuleRecipientCheckPort {
  /** Elevated grouped read of `sys_record_share`: the caller supplies the system context. */
  aggregate(query: Record<string, unknown>): Promise<unknown>;
  /**
   * This rule's rows of {@link readHoldersOfDeclaredRules}, when the caller read
   * several rules' holders at once. Absent, the rule's holders are read here.
   */
  held?: readonly DeclaredRuleHolder[];
  /** The rule's recipients, expanded inside the projection's organization. */
  expandRecipient(rule: SharingRuleRow): Promise<string[]>;
  /**
   * Which of `users` the rule reaches, for every organization at once, or
   * `null` when its recipient has to be expanded per organization.
   */
  reachAcross(rule: SharingRuleRow, users: readonly string[]): Promise<RecipientReach | null>;
  /** The `sys_record_share` predicate of the grants one projection owns. */
  grantScope(rule: SharingRuleRow): Record<string, unknown>;
  deploymentWide(rule: SharingRuleRow): boolean;
  /** Elevated set-based delete on `sys_record_share`. */
  deleteGrants(where: Record<string, unknown>): Promise<void>;
  shouldStop?: () => boolean;
}

/** A `field` or `user` rule whose rows name people: its holders are not judged, only its rows that name a unit are asked for. */
function onlyUnitRowsAreAsked(rule: SharingRuleRow): boolean {
  return rule.recipient_type === 'field' || rule.recipient_type === 'user';
}

/** The recipients among `rows`, each once: what grouping by recipient alone answers. */
function distinctRecipients(rows: readonly DeclaredRuleHolder[]): unknown[] {
  return [...new Set(rows.map((row) => row.recipient_id))];
}

/**
 * The holders {@link withdrawRetiredRecipientsOfDeclaredRule} asks about, for
 * many rules in one grouped read per kind of question (and per
 * {@link RULES_PAGE} rules). Every rule of `rules` has an entry; one nobody
 * holds has an empty one.
 */
export async function readHoldersOfDeclaredRules(
  aggregate: DeclaredRuleRecipientCheckPort['aggregate'],
  rules: readonly SharingRuleRow[],
): Promise<Map<string, DeclaredRuleHolder[]>> {
  const held = new Map<string, DeclaredRuleHolder[]>(rules.map((rule) => [String(rule.id), []]));
  const ask = async (ids: readonly string[], narrowed: Record<string, unknown>): Promise<void> => {
    for (let i = 0; i < ids.length; i += RULES_PAGE) {
      const rows = await aggregate({
        where: { source: 'rule', source_id: { $in: ids.slice(i, i + RULES_PAGE) }, ...narrowed },
        groupBy: ['source_id', 'organization_id', 'recipient_id'],
        aggregations: [{ function: 'count', field: 'recipient_id', alias: 'grants' }],
      });
      for (const row of Array.isArray(rows) ? rows as Array<DeclaredRuleHolder & { source_id?: unknown }> : []) {
        held.get(String(row.source_id))?.push(row);
      }
    }
  };
  const idsOf = (unitRowsOnly: boolean): string[] =>
    [...new Set(rules.filter((rule) => onlyUnitRowsAreAsked(rule) === unitRowsOnly).map((rule) => String(rule.id)))];
  await Promise.all([
    ask(idsOf(false), {}),
    ask(idsOf(true), { recipient_type: { $in: [...UNIT_WORDS] } }),
  ]);
  return held;
}

/**
 * Which of the rules `names` hold any grant, in one grouped read per
 * {@link RULES_PAGE} rules. `null` when the database answers a name that was not
 * asked for, or when two of the names differ only by case or trailing spaces: a
 * column that folds those answers one group for two rules.
 */
export async function readRulesHoldingGrants(
  aggregate: DeclaredRuleRecipientCheckPort['aggregate'],
  names: readonly string[],
): Promise<ReadonlySet<string> | null> {
  const asked = new Set(names);
  if (new Set([...asked].map((name) => name.trimEnd().toLowerCase())).size < asked.size) return null;
  const holding = new Set<string>();
  for (let i = 0; i < names.length; i += RULES_PAGE) {
    const rows = await aggregate({
      where: { source: 'rule', source_id: { $in: names.slice(i, i + RULES_PAGE) } },
      groupBy: ['source_id'],
      aggregations: [{ function: 'count', field: 'id', alias: 'grants' }],
    });
    if (!Array.isArray(rows)) return null;
    for (const row of rows as Array<{ source_id?: unknown }>) {
      const name = String(row.source_id);
      if (!asked.has(name)) return null;
      holding.add(name);
    }
  }
  return holding;
}

/**
 * Check one declared rule, given as its projections (one per organization it
 * is served in, or the one deployment-wide projection). Answers how many
 * recipients lost the rule's grants.
 */
export async function withdrawRetiredRecipientsOfDeclaredRule(
  port: DeclaredRuleRecipientCheckPort,
  projections: readonly SharingRuleRow[],
): Promise<number> {
  const first = projections[0];
  if (!first) return 0;
  if (onlyUnitRowsAreAsked(first)) {
    const units = { source: 'rule', source_id: first.id, recipient_type: { $in: [...UNIT_WORDS] } };
    const held = port.held ? distinctRecipients(port.held) : await port.aggregate({
      where: units,
      groupBy: ['recipient_id'],
      aggregations: [{ function: 'count', field: 'recipient_id', alias: 'grants' }],
    });
    if (!Array.isArray(held) || held.length === 0) return 0;
    await port.deleteGrants(units);
    return held.length;
  }

  const groups = port.held ?? await port.aggregate({
    where: { source: 'rule', source_id: first.id },
    groupBy: ['organization_id', 'recipient_id'],
    aggregations: [{ function: 'count', field: 'recipient_id', alias: 'grants' }],
  });
  /** The holders of the rule's grants, by the organization the grants are stamped with. */
  const holders = new Map<string, Set<string>>();
  const everyHolder = new Set<string>();
  for (const row of Array.isArray(groups) ? groups as Array<Record<string, unknown>> : []) {
    if (row.recipient_id == null || row.recipient_id === '') continue;
    const recipient = String(row.recipient_id);
    const organization = String(row.organization_id ?? '');
    let set = holders.get(organization);
    if (!set) holders.set(organization, (set = new Set()));
    set.add(recipient);
    everyHolder.add(recipient);
  }

  let retired = 0;
  const failures: unknown[] = [];
  /** Withdraw from `stale`, {@link DELETE_CHUNK} holders a delete, whatever projections they hold through. */
  const withdraw = async (stale: ReadonlyArray<{ projection: SharingRuleRow; recipient: string }>): Promise<void> => {
    for (let i = 0; i < stale.length; i += DELETE_CHUNK) {
      const chunk = stale.slice(i, i + DELETE_CHUNK);
      const byProjection = new Map<SharingRuleRow, string[]>();
      for (const { projection, recipient } of chunk) {
        const recipients = byProjection.get(projection);
        if (recipients) recipients.push(recipient);
        else byProjection.set(projection, [recipient]);
      }
      const scopes = [...byProjection].map(([projection, recipients]) => {
        const { source, source_id, ...own } = port.grantScope(projection);
        return { rule: { source, source_id }, own: { ...own, recipient_id: { $in: recipients } } };
      });
      // The rule once, outside the alternatives: repeated in each, a database
      // may walk all of the rule's grants once per organization.
      await port.deleteGrants(
        scopes.length === 1 ? { ...scopes[0].rule, ...scopes[0].own } : { ...scopes[0].rule, $or: scopes.map((s) => s.own) },
      );
      retired += chunk.length;
    }
  };
  /** Judge and withdraw organization by organization, each through its own expansion. */
  const perOrganization = async (): Promise<void> => {
    for (const projection of projections) {
      if (port.shouldStop?.()) break;
      const held = port.deploymentWide(projection) ? everyHolder : holders.get(String(projection.organization_id));
      if (!held || held.size === 0) continue;
      try {
        const reached = new Set(projection.active ? await port.expandRecipient(projection) : []);
        await withdraw([...held].filter((recipient) => !reached.has(recipient)).map((recipient) => ({ projection, recipient })));
      } catch (err) {
        failures.push(err);
      }
    }
  };
  /** Judge every organization's holders a page of users at a time; `false` when the kind cannot be. */
  const acrossOrganizations = async (): Promise<boolean> => {
    const users = [...everyHolder];
    for (let i = 0; i < users.length; i += REACH_PAGE) {
      if (port.shouldStop?.()) break;
      const page = users.slice(i, i + REACH_PAGE);
      const asked = new Set(page);
      let answer: RecipientReach | null;
      try {
        answer = await port.reachAcross(first, page);
      } catch (err) {
        failures.push(err);
        continue;
      }
      if (!answer) return false;
      const reaches = answer;
      const stale = projections.flatMap((projection) => {
        const organization = String(projection.organization_id);
        return [...holders.get(organization) ?? []]
          .filter((user) => asked.has(user) && !reaches(organization, user))
          .map((recipient) => ({ projection, recipient }));
      });
      try {
        await withdraw(stale);
      } catch (err) {
        failures.push(err);
      }
    }
    return true;
  };

  const oneByOne = projections.length === 1 || !first.active;
  if (oneByOne || !(await acrossOrganizations())) await perOrganization();
  if (failures.length > 0) throw failures[0];
  return retired;
}

/**
 * Does somebody the declared rule reaches hold fewer of its grants than another holder in that
 * organization, or none? A rule gives everybody it reaches the same records, so it owes that
 * person grants; or nobody is owed any there, because it matches no record, which only its pass
 * can tell. Reads who holds the grants and who is reached, and no record of the rule.
 *
 * ⛔ It does not see an organization where everybody it reaches holds the same few: those who
 * became members before this was asked, and were given only the records saved since.
 */
export async function declaredRuleOwesRecipients(
  port: Pick<DeclaredRuleRecipientCheckPort, 'aggregate' | 'expandRecipient' | 'deploymentWide'>,
  projections: readonly SharingRuleRow[],
): Promise<boolean> {
  const served = projections.filter((projection) => projection.active);
  if (served.length === 0) return false;
  const rows = await port.aggregate({
    where: { source: 'rule', source_id: served[0]!.id },
    groupBy: ['organization_id', 'recipient_id'],
    aggregations: [{ function: 'count', field: 'recipient_id', alias: 'grants' }],
  });
  if (!Array.isArray(rows)) return true;
  for (const projection of served) {
    const held = new Map<string, number>();
    for (const row of rows as Array<DeclaredRuleHolder & { grants?: unknown }>) {
      if (!port.deploymentWide(projection) && String(row.organization_id ?? '') !== String(projection.organization_id)) continue;
      const recipient = String(row.recipient_id);
      held.set(recipient, (held.get(recipient) ?? 0) + Number(row.grants));
    }
    let most = 1;
    for (const grants of held.values()) most = Math.max(most, grants);
    if ((await port.expandRecipient(projection)).some((recipient) => (held.get(recipient) ?? 0) < most)) return true;
  }
  return false;
}
