// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The organization a row lives in, named when it is not the reader's own
 * (ruling 7626577500, letter A on objectstack#34409: "each row names its
 * organization when it is not the active one"; console half objectstack#34302).
 *
 * The rows a reader is served outside their current organization are the
 * platform administrators' requests the slot's reach crosses for
 * (`platform-slot-reach.ts`). The reader is usually not a member of that
 * organization, so the console cannot read its name itself: the
 * `sys_organization` row scope is the reader's own organization. The door that
 * served the row names it, with the one system read the display already uses
 * for submitter names, and only the name.
 *
 * @module
 */

import type { ApprovalRequestRow } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { ApprovalEngine } from './options.js';

/** The reader's current organization, as the approvals door narrows by it. */
function readerOrganization(context: ExecutionContext): string | null {
  return (context as any)?.organizationId ?? context?.tenantId ?? null;
}

/**
 * Set `organization_name` on every row whose `organization_id` is not the
 * reader's current organization. A reader with no current organization is
 * narrowed by none, so nothing is named. A failed read names nothing: the row
 * is still served, as an unresolved submitter name is.
 */
export async function nameOtherOrganizations(
  engine: ApprovalEngine,
  systemContext: ExecutionContext,
  rows: ApprovalRequestRow[],
  context: ExecutionContext,
): Promise<void> {
  const own = readerOrganization(context);
  if (!own) return;
  const crossed = rows.filter((r) => r.organization_id && r.organization_id !== own);
  if (!crossed.length) return;
  const ids = [...new Set(crossed.map((r) => String(r.organization_id)))];
  let found: unknown;
  try {
    found = await engine.find('sys_organization', {
      where: { id: ids.length === 1 ? ids[0] : { $in: ids } },
      fields: ['id', 'name'], limit: ids.length, context: systemContext,
    });
  } catch {
    return;
  }
  const names = new Map<string, string>();
  for (const o of (Array.isArray(found) ? found : []) as Array<{ id?: unknown; name?: unknown }>) {
    if (o?.id != null && typeof o.name === 'string' && o.name.trim()) names.set(String(o.id), o.name);
  }
  for (const r of crossed) {
    const name = names.get(String(r.organization_id));
    if (name) r.organization_name = name;
  }
}
