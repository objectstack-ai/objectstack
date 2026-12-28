// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** What the booted composition DECLARES, for `os migrate organization-ownership`. */

import { judgeDeclaredSharingRules, type DeclaredSharingRulesPort, type DeclaredWebhooksPort } from './organization-ownership-apply.js';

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
