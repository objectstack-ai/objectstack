// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0131 D2] One reconcile pass for a DECLARED sharing rule served under a
 * wall, across every organization at once.
 *
 * ## Why it exists
 *
 * Under a wall a declared rule is served once per organization
 * ({@link SharingRuleService} projects it into one rule row per organization),
 * and the whole-rule reconcile used to run once per projection: one criteria
 * sweep inside the organization and one read of its grants, at least two
 * queries per organization whatever the organization held. The boot backfill
 * ran that reconcile for every rule before `kernel:listening`, so a kernel
 * holding many organizations paid a cost that grew with the organization count
 * on every boot, with nothing to grant. The backfill now runs once per rule
 * version, in the background (`declared-rule-backfill.ts`), and this pass is
 * what it runs; `evaluateRule` and the activation reconcile run it too.
 *
 * ## What it does instead
 *
 * One keyset-paged sweep of the rule's object with the rule's criteria, and one
 * keyset-paged read of the rule's grants. Each matched row is attributed to the
 * organization its tenant column holds — the column the driver scopes a tenant
 * read by ({@link resolveTenantFieldName}, the one tenancy-scope predicate) —
 * and kept only when the rule is served in that organization. That is exactly
 * the union of the per-organization sweeps (each one is `tenant column =
 * organization`, ADR-0131 D8), computed in one statement per page instead of
 * one per organization. The diff, the grant write and its organization stamp
 * stay per organization: every grant is written through the organization's own
 * projection, under its own organization context, as before.
 *
 * The query count grows with pages of ROWS, never with organizations. Pages are
 * read until a short page, so nothing is capped: the per-organization sweep it
 * replaces read at most 5,000 matched records per organization and diffed
 * against that truncated set.
 *
 * ## One organization's failure stays in that organization
 *
 * The per-projection loop stopped at the first projection that threw, so every
 * organization after it in the walk was left unreconciled — on every boot, at
 * the same place, behind a backfill line that still said `done`. Here a
 * failure (a recipient expansion, a grant or a revoke that throws) ends that
 * organization's work only; every other organization is reconciled, the
 * failures are reported in one line, and the first error is then rethrown so
 * the caller still sees the pass as failed.
 *
 * Returns `null` when the pass does not apply — a deployment-wide projection,
 * an object with no tenant column, or an engine that cannot describe the
 * object — and the caller keeps the per-projection pass for those.
 */

import type { SharingRuleRow } from '@objectstack/spec/contracts';
import { resolveTenantFieldName } from '@objectstack/objectql';

/** Rows per page of the sweep and of the grant read. A page size, never a cap. */
export const DECLARED_RULE_RECONCILE_PAGE = 1000;

/** What one attempted grant came to (the service's own outcome vocabulary). */
export type DeclaredRuleGrantOutcome = 'granted' | 'refused' | 'internal';

/** The service seams the pass runs through; each is the per-projection pass's own. */
export interface DeclaredRuleReconcilePort {
  /** An elevated read with no tenant: the caller supplies the system context. */
  find(object: string, options: Record<string, unknown>): Promise<unknown>;
  getSchema?(object: string): unknown;
  /** The ADR-0049 match-all backstop: an inert rule matches nothing. */
  isInert(rule: SharingRuleRow): boolean;
  /** A `field` rule's recipients, read off one matched row. */
  recipientsOnRow(rule: SharingRuleRow, row: Record<string, unknown>): string[];
  /** Any other kind's recipients, expanded inside the projection's organization. */
  expandRecipient(rule: SharingRuleRow): Promise<string[]>;
  grant(rule: SharingRuleRow, recordId: string, recipientId: string): Promise<DeclaredRuleGrantOutcome>;
  revoke(grantId: string): Promise<void>;
  warn(message: string, meta: Record<string, unknown>): void;
  /** Asked between pages and between organizations; `true` ends the pass with {@link DeclaredRuleReconcileStopped}. */
  shouldStop?(): boolean;
}

/** The pass was asked to stop (the kernel is shutting down) before it finished. */
export class DeclaredRuleReconcileStopped extends Error {
  constructor() {
    super('[sharing-rule] declared rule reconcile stopped before it finished: the kernel is shutting down');
    this.name = 'DeclaredRuleReconcileStopped';
  }
}

function stopIfAsked(port: DeclaredRuleReconcilePort): void {
  if (port.shouldStop?.()) throw new DeclaredRuleReconcileStopped();
}

export interface DeclaredRuleReconcileResult {
  matchedRecords: number;
  expandedUsers: number;
  grantsCreated: number;
  grantsUpdated: number;
  grantsRevoked: number;
  grantsRefused: number;
  /** Recipients skipped as internal on a public object (the service's note). */
  skipped: number;
}

interface GrantRow {
  id: string;
  access_level?: unknown;
}

interface OrganizationWork {
  grants: Array<{ recordId: string; recipientId: string; update: boolean }>;
  revokes: string[];
}

/** How many failed organizations the failure line names. */
const FAILED_ORGANIZATIONS_NAMED = 10;

/**
 * Read `object` page by page, keyset on `id`, until a short page. A full page
 * whose last row carries no id cannot be continued and is refused: answering
 * the rows read so far would be a silent cap.
 */
async function* keysetPages(
  port: DeclaredRuleReconcilePort,
  object: string,
  filter: Record<string, unknown>,
  fields: string[],
): AsyncGenerator<Record<string, unknown>[]> {
  let after: unknown;
  for (;;) {
    stopIfAsked(port);
    const page = await port.find(object, {
      filter: after === undefined ? filter : { $and: [filter, { id: { $gt: after } }] },
      fields,
      orderBy: [{ field: 'id', order: 'asc' }],
      limit: DECLARED_RULE_RECONCILE_PAGE,
    });
    const rows = (Array.isArray(page) ? page : []) as Record<string, unknown>[];
    yield rows;
    if (rows.length < DECLARED_RULE_RECONCILE_PAGE) return;
    after = rows[rows.length - 1]?.id;
    if (after === undefined || after === null || after === '') {
      throw new Error(
        `[sharing-rule] a full page of '${object}' ended on a row with no id, so the keyset read cannot continue ` +
          'and its remaining rows cannot be reconciled',
      );
    }
  }
}

function organizationOf(row: Record<string, unknown>, column: string): string | undefined {
  const value = row[column];
  return typeof value === 'string' && value !== '' ? value : undefined;
}

export async function reconcileDeclaredRuleAcrossOrganizations(
  port: DeclaredRuleReconcilePort,
  projections: readonly SharingRuleRow[],
): Promise<DeclaredRuleReconcileResult | null> {
  const first = projections[0];
  if (!first) return null;
  const byOrganization = new Map<string, SharingRuleRow>();
  for (const projection of projections) {
    const organization = projection.organization_id;
    if (typeof organization !== 'string' || organization === '') return null;
    byOrganization.set(organization, projection);
  }
  if (typeof port.getSchema !== 'function') return null;
  const schema = port.getSchema(first.object_name);
  const tenantColumn = schema ? resolveTenantFieldName(schema) : null;
  if (!tenantColumn) return null;

  const failed = new Map<string, unknown>();
  const result: DeclaredRuleReconcileResult = {
    matchedRecords: 0, expandedUsers: 0, grantsCreated: 0, grantsUpdated: 0, grantsRevoked: 0, grantsRefused: 0, skipped: 0,
  };

  // Desired grants, keyed `organization::record::recipient`.
  const desired = new Map<string, { organization: string; recordId: string; recipientId: string }>();
  const users = new Set<string>();
  if (first.active && !port.isInert(first)) {
    const fieldRule = first.recipient_type === 'field';
    const fields = fieldRule ? ['id', tenantColumn, first.recipient_id] : ['id', tenantColumn];
    const ruleWide = new Map<string, string[]>();
    const matched: Array<{ organization: string; row: Record<string, unknown> }> = [];
    try {
      for await (const rows of keysetPages(port, first.object_name, (first.criteria ?? {}) as Record<string, unknown>, fields)) {
        for (const row of rows) {
          const organization = organizationOf(row, tenantColumn);
          if (organization === undefined || !byOrganization.has(organization)) continue;
          if (row.id == null || String(row.id) === '') continue;
          matched.push({ organization, row });
        }
      }
    } catch (err: any) {
      if (err instanceof DeclaredRuleReconcileStopped) throw err;
      // The per-projection sweep's own answer to a failed criteria read, kept:
      // the rule matches nothing, so its grants are revoked (fail closed).
      port.warn('[sharing-rule] criteria query failed', { rule: first.name, error: err?.message });
      matched.length = 0;
    }
    for (const { organization, row } of matched) {
      if (failed.has(organization)) continue;
      const projection = byOrganization.get(organization)!;
      let recipients: string[];
      if (fieldRule) {
        recipients = port.recipientsOnRow(projection, row);
      } else {
        let expanded = ruleWide.get(organization);
        if (!expanded) {
          try {
            expanded = await port.expandRecipient(projection);
          } catch (err) {
            failed.set(organization, err);
            continue;
          }
          ruleWide.set(organization, expanded);
        }
        recipients = expanded;
      }
      result.matchedRecords += 1;
      const recordId = String(row.id);
      for (const recipientId of recipients) {
        desired.set(`${organization}::${recordId}::${recipientId}`, { organization, recordId, recipientId });
        users.add(fieldRule ? recipientId : `${organization}::${recipientId}`);
      }
    }
  }
  result.expandedUsers = users.size;

  // The rule's grants in the organizations it is served in. A grant stamped
  // with any other organization is no projection's — the orphaned-grant sweep
  // judges those, as it did beside the per-projection pass.
  const existing = new Map<string, GrantRow & { organization: string }>();
  for await (const rows of keysetPages(
    port,
    'sys_record_share',
    { source: 'rule', source_id: first.id },
    ['id', 'record_id', 'recipient_id', 'access_level', 'organization_id'],
  )) {
    for (const row of rows) {
      const organization = organizationOf(row, 'organization_id');
      if (organization === undefined || !byOrganization.has(organization) || failed.has(organization)) continue;
      existing.set(`${organization}::${String(row.record_id)}::${String(row.recipient_id)}`, {
        id: String(row.id), access_level: row.access_level, organization,
      });
    }
  }

  const work = new Map<string, OrganizationWork>();
  const workOf = (organization: string): OrganizationWork => {
    let w = work.get(organization);
    if (!w) work.set(organization, (w = { grants: [], revokes: [] }));
    return w;
  };
  for (const [key, want] of desired) {
    if (failed.has(want.organization)) continue;
    const current = existing.get(key);
    if (current) {
      existing.delete(key);
      if (current.access_level !== first.access_level) {
        workOf(want.organization).grants.push({ recordId: want.recordId, recipientId: want.recipientId, update: true });
      }
    } else {
      workOf(want.organization).grants.push({ recordId: want.recordId, recipientId: want.recipientId, update: false });
    }
  }
  for (const stale of existing.values()) workOf(stale.organization).revokes.push(stale.id);

  for (const [organization, w] of work) {
    stopIfAsked(port);
    const projection = byOrganization.get(organization)!;
    try {
      for (const g of w.grants) {
        const outcome = await port.grant(projection, g.recordId, g.recipientId);
        if (outcome === 'granted') {
          if (g.update) result.grantsUpdated += 1;
          else result.grantsCreated += 1;
        } else if (outcome === 'refused') result.grantsRefused += 1;
        else result.skipped += 1;
      }
      for (const id of w.revokes) {
        await port.revoke(id);
        result.grantsRevoked += 1;
      }
    } catch (err) {
      failed.set(organization, err);
    }
  }

  if (failed.size > 0) {
    const named = [...failed.entries()].slice(0, FAILED_ORGANIZATIONS_NAMED);
    port.warn(
      '[sharing-rule] declared rule not reconciled in some organizations — every other organization was; the ' +
        'failed ones keep the grants they had until a later pass succeeds there',
      {
        rule: first.name,
        failedOrganizations: failed.size,
        organizations: projections.length,
        failures: named.map(([organization, err]) => ({ organization, error: (err as any)?.message ?? String(err) })),
      },
    );
    throw named[0][1];
  }
  return result;
}
