// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// Minting a row id ({@link uid}) and reading the organization a value or a
// `sys_team` row names ({@link organizationNamed}, {@link teamOrganizationOf}).
// A leaf module: it imports
// nothing from `../approval-service.ts`, which imports what it reads from here.

export function uid(prefix: string): string {
  const g: any = globalThis as any;
  if (g.crypto?.randomUUID) return `${prefix}_${g.crypto.randomUUID()}`;
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * [ADR-0131] The organization a value names, or `null` for none — `NULL`,
 * absent or blank. The normalization `grantOrganizationOf`
 * (`@objectstack/core`, `resolve-authz-context.ts`) gives a stored grant row's
 * organization; `null` names no organization and matches none, its own
 * included. Read by {@link ApprovalService.lookupActiveDelegation} on both
 * sides of its comparison: the delegation row's and the request's.
 */
export function organizationNamed(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  return String(value);
}

/** The organization a `sys_team` row names, or `''` when it carries none (or there is no row). */
export function teamOrganizationOf(row: any): string {
  return row?.organization_id ? String(row.organization_id) : '';
}
