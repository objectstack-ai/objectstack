// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the booted composition DECLARES, for `os migrate organization-ownership`:
 * the plan and `--apply` read the declared sharing rules and webhooks through
 * the same two ports, and the plan says before `--apply` what the settled
 * clones of `organization-ownership-settled-clones.ts` are owed.
 */

import {
  checkpointFromDetails,
  judgeDeclaredSharingRules,
  ORGANIZATION_OWNERSHIP_MIGRATION_ID,
  type ApplySibling,
  type CeremonyCheckpoint,
  type DeclaredSharingRulesPort,
  type DeclaredWebhooksPort,
} from './organization-ownership-apply.js';
import { Sql, type OrganizationOwnershipPlan, type PlanReader } from './organization-ownership-plan.js';
import { declaredItemsOf, findSettledClones, rulesFirstPassOf } from './organization-ownership-settled-clones.js';

type ServiceLookup = { getService(name: string): unknown };

/** The registry's items of `type`, else the metadata service's. */
async function declaredItems(kernel: ServiceLookup, type: string): Promise<unknown[]> {
  const engine = kernel.getService('objectql') as { registry?: unknown; _registry?: unknown };
  const registry = (engine.registry ?? engine._registry) as { listItems?(type: string): unknown[] | undefined } | undefined;
  const items = registry?.listItems?.(type) ?? [];
  if (items.length > 0) return items;
  const metadata = kernel.getService('metadata') as { list?(type: string): unknown } | undefined;
  const listed = await metadata?.list?.(type);
  return Array.isArray(listed) ? listed : [];
}

export function declaredPortsOf(kernel: ServiceLookup): {
  declaredSharingRules: DeclaredSharingRulesPort;
  declaredWebhooks: DeclaredWebhooksPort;
} {
  return {
    declaredSharingRules: {
      // [ADR-0131 C3 stage 9] What plugin-sharing's enforcement reads: the
      // registry's declared rules, else the metadata service's — each
      // judged by the plugin's own translation, so a name it refuses to
      // serve is never one a mirror's grants are renamed onto.
      rules: async () => judgeDeclaredSharingRules(await declaredItems(kernel, 'sharing_rule')),
    },
    declaredWebhooks: {
      // [18.x step 5a] What plugin-webhooks serves: the registry's declared
      // webhooks, else the metadata service's, each parsed by the spec's
      // own schema — an item the plugin cannot parse is not served, so a
      // copy is never settled onto it.
      list: async () => {
        const { WebhookSchema } = await import('@objectstack/spec/automation');
        const out = new Map<string, string | null>();
        for (const item of await declaredItems(kernel, 'webhook')) {
          const parsed = WebhookSchema.safeParse(item);
          if (!parsed.success || out.has(parsed.data.name)) continue;
          const packageId = (item as { _packageId?: unknown })._packageId;
          out.set(parsed.data.name, typeof packageId === 'string' && packageId ? packageId : null);
        }
        return [...out].map(([name, packageId]) => ({ name, packageId }));
      },
    },
  };
}

/** The ceremony's checkpoint, read by SQL: the plan's boot does not register the ledger's object. */
async function recordedCheckpoint(plan: OrganizationOwnershipPlan, reader: PlanReader): Promise<CeremonyCheckpoint | null> {
  const [table] = plan.tables.find((t) => t.object === 'sys_migration' && t.physical === 'present')?.tables ?? [];
  if (!table) return null;
  const sql = new Sql(reader, reader.dialect);
  const q = (name: string): string => sql.q(name, table);
  const [row] = await sql.read(table, `SELECT ${q('details')} AS ${q('details')} FROM ${q(table)} WHERE ${q('id')} = ?`, [ORGANIZATION_OWNERSHIP_MIGRATION_ID]);
  return checkpointFromDetails(row?.details);
}

/**
 * The lines the plan carries for settled clones whose declaration has no
 * switch row: `--apply` reads the same ones. The plan's own boot composes no
 * host stack, so it does not hold the application's declarations; `declaring`
 * boots one that does, read-only, and only once a stored row carries a clone's
 * name. When that boot or its declarations cannot be read, the line says this
 * part was not checked: the rest of the plan stands.
 */
export async function settledCloneWarnings(opts: {
  plan: OrganizationOwnershipPlan;
  reader: PlanReader;
  siblings: readonly ApplySibling[];
  /** `incomplete`: why that boot holds fewer declarations than the deployment, or `null`. */
  declaring(): Promise<{ kernel: ServiceLookup; incomplete: string | null; shutdown(): Promise<unknown> }>;
}): Promise<string[]> {
  const firstPass = rulesFirstPassOf(await recordedCheckpoint(opts.plan, opts.reader));
  const out: string[] = [];
  let declaring: Awaited<ReturnType<typeof opts.declaring>> | undefined;
  let failed = false;
  let incomplete: string | null = null;
  try {
    for (const kind of ['webhook', 'sharing_rule'] as const) {
      const { warnings } = await findSettledClones(kind, {
        plan: opts.plan,
        sqlOf: (database) => {
          const reader = opts.siblings.find((d) => d.name === database)?.executor ?? opts.reader;
          return new Sql(reader, reader.dialect);
        },
        declared: async () => {
          if (failed) return null;
          try {
            declaring ??= await opts.declaring();
            incomplete = declaring.incomplete;
            return await declaredItemsOf(kind, declaredPortsOf(declaring.kernel));
          } catch (error) {
            failed = true;
            incomplete = error instanceof Error ? error.message : String(error);
            return null;
          }
        },
        firstPass,
      });
      out.push(...warnings);
    }
  } finally {
    await declaring?.shutdown();
  }
  if (incomplete !== null) {
    out.push(
      'NOT CHECKED in full: whether a stored webhook or sharing rule named as the upgrade names a settled copy (NAME_custom) stands ' +
        `beside a declared one that has no switch row. What this deployment declares could not all be read: ${incomplete}. The rest of ` +
        'this plan is complete. Resolve that and plan again to have this part answered before --apply, which checks it again ' +
        'before its first write.',
    );
  }
  return out;
}
