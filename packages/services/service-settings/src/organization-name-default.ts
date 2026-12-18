// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { SystemObjectName } from '@objectstack/spec/system';
import type { OrganizationReach } from '@objectstack/core';
import type { SettingsEngine } from './settings-service.types.js';
import {
  companySettingsManifest,
  COMPANY_ORGANIZATION_NAME_DEFAULT_KEYS,
} from './manifests/company.manifest.js';

/**
 * Whether `namespace.key` takes the caller organization's own name as its
 * default while nothing is stored (objectstack#41378) — Company's legal name,
 * declared beside its manifest (`COMPANY_ORGANIZATION_NAME_DEFAULT_KEYS`).
 */
export function takesOrganizationNameDefault(namespace: string, key: string): boolean {
  return namespace === companySettingsManifest.namespace && COMPANY_ORGANIZATION_NAME_DEFAULT_KEYS.has(key);
}

/**
 * The name of the organization `reach` owns, read from `sys_organization` under
 * the system context `context`; `undefined` when the reach names no
 * organization, no engine is bound, or the record has no name. Throws when the
 * read could not run — the caller decides what that degrades to.
 */
export async function organizationNameOf(
  engine: SettingsEngine | undefined,
  reach: OrganizationReach,
  context: Record<string, unknown>,
): Promise<string | undefined> {
  if (!engine || reach.kind !== 'own') return undefined;
  const [row] = await engine.find(SystemObjectName.ORGANIZATION, {
    where: { id: reach.organizationId },
    limit: 1,
    context,
  });
  const name = (row as { name?: unknown } | undefined)?.name;
  return typeof name === 'string' && name.trim() !== '' ? name : undefined;
}
