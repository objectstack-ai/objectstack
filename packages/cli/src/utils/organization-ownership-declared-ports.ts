// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the booted composition DECLARES, for `os migrate organization-ownership`:
 * the plan and `--apply` read the declared sharing rules and webhooks through
 * the same two ports, and the plan says before `--apply` what the settled
 * clones of `organization-ownership-settled-clones.ts` are owed.
 */

import type { CelFilterFieldTypes } from '@objectstack/formula';

import {
  checkpointFromDetails,
  judgeDeclaredSharingRules,
  ORGANIZATION_OWNERSHIP_MIGRATION_ID,
  type ApplySibling,
  type CeremonyCheckpoint,
  type DeclaredSharingRulesPort,
  stepsAnEarlierRunStoppedAt,
  type DeclaredWebhooksPort,
} from './organization-ownership-apply.js';
import { Sql, type OrganizationOwnershipPlan, type PlanReader } from './organization-ownership-plan.js';
import { declarationsOf, findSettledClones } from './organization-ownership-settled-clones.js';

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

/** The declared columns of `object` as the registry serves it, as plugin-sharing's enforcement reads them. */
function declaredFields(kernel: ServiceLookup, object: string): CelFilterFieldTypes | undefined {
  const engine = kernel.getService('objectql') as { registry?: unknown; _registry?: unknown };
  const registry = (engine.registry ?? engine._registry) as { getObject?(name: string): { fields?: CelFilterFieldTypes } | undefined } | undefined;
  return registry?.getObject?.(object)?.fields;
}

/** The items of `type` a disabled package declares, which no listing serves: each by name and package. */
function disabledItems(kernel: ServiceLookup, type: string): Array<{ name: string; packageId: string | null }> {
  const engine = kernel.getService('objectql') as { registry?: unknown; _registry?: unknown };
  const registry = (engine.registry ?? engine._registry) as {
    listItems?(type: string, packageId?: string, options?: { includeDisabledPackages?: boolean }): unknown[] | undefined;
  } | undefined;
  const keyed = (items: unknown[] | undefined): Map<string, { name: string; packageId: string | null }> => new Map(
    (items ?? []).map((item) => {
      const { name, _packageId: packageId } = item as { name?: unknown; _packageId?: unknown };
      const entry = { name: String(name ?? ''), packageId: typeof packageId === 'string' && packageId ? packageId : null };
      return [JSON.stringify([entry.packageId, entry.name]), entry];
    }),
  );
  const served = keyed(registry?.listItems?.(type));
  return [...keyed(registry?.listItems?.(type, undefined, { includeDisabledPackages: true }))].filter(([key]) => !served.has(key)).map(([, item]) => item);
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
      rules: async () => judgeDeclaredSharingRules(await declaredItems(kernel, 'sharing_rule'), (object) => declaredFields(kernel, object)),
      disabled: async () => disabledItems(kernel, 'sharing_rule'),
    },
    declaredWebhooks: {
      // [18.x step 5a] What plugin-webhooks serves: the registry's declared
      // webhooks, else the metadata service's, each parsed by the spec's
      // own schema — an item the plugin cannot parse is not served, so a
      // copy is never settled onto it.
      list: async () => {
        const { WebhookSchema } = await import('@objectstack/spec/automation');
        // [ADR-0150 D4] One per package and name: every holder of a name, never the first one listed.
        const out = new Map<string, Awaited<ReturnType<DeclaredWebhooksPort['list']>>[number]>();
        for (const item of await declaredItems(kernel, 'webhook')) {
          const parsed = WebhookSchema.safeParse(item);
          if (!parsed.success) continue;
          const stamped = (item as { _packageId?: unknown })._packageId;
          const packageId = typeof stamped === 'string' && stamped ? stamped : null;
          const key = JSON.stringify([packageId, parsed.data.name]);
          if (!out.has(key)) out.set(key, { name: parsed.data.name, packageId, active: parsed.data.isActive !== false, object: parsed.data.object ?? null, definition: parsed.data });
        }
        return [...out.values()];
      },
      disabled: async () => disabledItems(kernel, 'webhook'),
    },
  };
}

/** The ceremony's checkpoint, read by SQL: the plan's boot does not register the ledger's object. */
async function recordedCheckpoint(plan: OrganizationOwnershipPlan, reader: PlanReader): Promise<CeremonyCheckpoint | null> {
  const [table] = plan.tables.find((t) => t.object === 'sys_migration' && t.physical === 'present')?.tables ?? [];
  if (!table) return null;
  const sql = new Sql(reader, reader.dialect);
  const q = (name: string): string => sql.q(name, table);
  const [row] = await sql.read(table, `SELECT ${q('details')} AS ${q('details')}, ${q('blocking')} AS ${q('blocking')} FROM ${q(table)} WHERE ${q('id')} = ?`, [ORGANIZATION_OWNERSHIP_MIGRATION_ID]);
  return checkpointFromDetails(row?.details, Number(row?.blocking) > 0);
}

/**
 * The lines the plan carries for settled clones whose declaration has no
 * switch row: `--apply` reads the same ones. The plan's own boot composes no
 * host stack, so it does not hold the application's declarations; `declaring`
 * boots one that does, read-only, and only once a stored row depends on the
 * answer. When that boot or its declarations cannot be read, the line says this
 * part was not checked: the rest of the plan stands.
 */
export async function settledCloneWarnings(opts: {
  plan: OrganizationOwnershipPlan;
  reader: PlanReader;
  siblings: readonly ApplySibling[];
  /** `incomplete`: why that boot holds fewer declarations than the deployment, or `null`. */
  declaring(): Promise<{ kernel: ServiceLookup; incomplete: string | null; shutdown(): Promise<unknown> }>;
}): Promise<string[]> {
  const stoppedAt = new Set(stepsAnEarlierRunStoppedAt(await recordedCheckpoint(opts.plan, opts.reader)));
  const out = new Set<string>();
  let declaring: Awaited<ReturnType<typeof opts.declaring>> | undefined;
  let failure: string | null = null;
  try {
    for (const kind of ['webhook', 'sharing_rule'] as const) {
      const { warnings } = await findSettledClones(kind, {
        plan: opts.plan,
        sqlOf: (database) => {
          const reader = opts.siblings.find((d) => d.name === database)?.executor ?? opts.reader;
          return new Sql(reader, reader.dialect);
        },
        declared: async () => {
          if (failure === null) {
            try {
              declaring ??= await opts.declaring();
              return await declarationsOf(kind, { ...declaredPortsOf(declaring.kernel), declarationsIncomplete: declaring.incomplete });
            } catch (error) {
              failure = error instanceof Error ? error.message : String(error);
            }
          }
          return { items: [], disabled: [], incomplete: failure };
        },
        stoppedAt,
      });
      for (const warning of warnings) out.add(warning);
    }
  } finally {
    await declaring?.shutdown();
  }
  return [...out];
}
